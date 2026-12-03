import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from library_manager import load_libraries, get_library_tech_dir
from settings_manager import load_settings
from indexeur_visages import init_face_tables
from indexeur_ocr import init_ocr_tables
from indexeur_semantique_gps import upgrade_db_for_clip_and_gps
from indexeur_similaires import upgrade_db_for_video_similarity
from media_frames import IMAGE_EXTS, VIDEO_EXTS
import fusion_takeout_complet as fusion

DEFAULT_DB = Path("progression_takeout.db")
DEFAULT_DEST = Path("./Photos_Triees")
RAW_EXTS = {'.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2'}
ANIM_EXTS = {'.gif', '.apng'}
PHOTO_EXTS = IMAGE_EXTS - RAW_EXTS - ANIM_EXTS


def classify_media_path(path_str: str | Path | None) -> tuple[str, str]:
    """Retourne (file_ext, media_kind) normalisés pour un chemin média."""
    ext = Path(str(path_str or "")).suffix.lower() if path_str else ""
    if not ext:
        return "", "other"
    if ext in VIDEO_EXTS:
        return ext, "video"
    if ext in RAW_EXTS:
        return ext, "raw"
    if ext in ANIM_EXTS:
        return ext, "anim_image"
    if ext in PHOTO_EXTS:
        return ext, "photo"
    return ext, "other"


def _build_ext_and_kind_case_sql(expr: str) -> tuple[str, str]:
    ordered_exts = sorted(IMAGE_EXTS | VIDEO_EXTS, key=len, reverse=True)
    ext_whens = " ".join(f"WHEN LOWER({expr}) LIKE '%{e}' THEN '{e}'" for e in ordered_exts)
    kind_whens = []
    for e in ordered_exts:
        if e in VIDEO_EXTS:
            k = "video"
        elif e in RAW_EXTS:
            k = "raw"
        elif e in ANIM_EXTS:
            k = "anim_image"
        else:
            k = "photo"
        kind_whens.append(f"WHEN LOWER({expr}) LIKE '%{e}' THEN '{k}'")
    ext_case = f"CASE WHEN {expr} IS NULL THEN '' {ext_whens} ELSE '' END"
    kind_case = f"CASE WHEN {expr} IS NULL THEN 'other' {' '.join(kind_whens)} ELSE 'other' END"
    return ext_case, kind_case


def _ensure_media_kind_columns(conn: sqlite3.Connection) -> None:
    cols = {r[1] for r in conn.execute("PRAGMA table_info(processed_files)").fetchall()}
    if "file_ext" not in cols:
        conn.execute("ALTER TABLE processed_files ADD COLUMN file_ext TEXT DEFAULT ''")
    if "media_kind" not in cols:
        conn.execute("ALTER TABLE processed_files ADD COLUMN media_kind TEXT DEFAULT ''")
    if "file_name" not in cols:
        conn.execute("ALTER TABLE processed_files ADD COLUMN file_name TEXT DEFAULT ''")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_kind ON processed_files(is_duplicate, is_trashed, media_kind)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_kind_ts ON processed_files(is_duplicate, is_trashed, media_kind, timestamp DESC)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_ext ON processed_files(is_duplicate, is_trashed, file_ext)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_filename ON processed_files(is_duplicate, is_trashed, file_name)")

    missing_fn = conn.execute(
        "SELECT rowid, dest_path FROM processed_files WHERE dest_path IS NOT NULL AND (file_name IS NULL OR file_name = '')"
    ).fetchall()
    if missing_fn:
        conn.executemany(
            "UPDATE processed_files SET file_name = ? WHERE rowid = ?",
            [(Path(r[1]).name.lower(), r[0]) for r in missing_fn],
        )

    ext_case, kind_case = _build_ext_and_kind_case_sql("dest_path")
    conn.execute(f"""
        UPDATE processed_files
        SET file_ext = {ext_case},
            media_kind = {kind_case}
        WHERE dest_path IS NOT NULL
          AND (media_kind IS NULL OR media_kind = '' OR file_ext IS NULL)
    """)

    new_ext_case, new_kind_case = _build_ext_and_kind_case_sql("NEW.dest_path")
    conn.execute(f"""
        CREATE TRIGGER IF NOT EXISTS trg_pf_kind_insert
        AFTER INSERT ON processed_files
        WHEN NEW.dest_path IS NOT NULL AND (NEW.media_kind IS NULL OR NEW.media_kind = '' OR NEW.file_ext IS NULL)
        BEGIN
            UPDATE processed_files
            SET file_ext = {new_ext_case},
                media_kind = {new_kind_case}
            WHERE rowid = NEW.rowid;
        END
    """)
    conn.execute(f"""
        CREATE TRIGGER IF NOT EXISTS trg_pf_kind_update
        AFTER UPDATE OF dest_path ON processed_files
        BEGIN
            UPDATE processed_files
            SET file_ext = {new_ext_case},
                media_kind = {new_kind_case}
            WHERE rowid = NEW.rowid;
        END
    """)

MISSING_META_SQL_CONDITION = """
    is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
    AND (
        status IN ('no_metadata', 'mtime_fallback')
        OR timestamp IS NULL OR timestamp <= 0
    )
"""

EMPTY_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">'
    '<rect width="200" height="200" fill="#0f172a"/>'
    '<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#475569" font-family="sans-serif" font-size="13">Média absent</text>'
    '</svg>'
)

_INITIALIZED_DBS: set[str] = set()
_INIT_DB_LOCK = threading.Lock()


def get_active_db_and_dest() -> tuple[Path, Path]:
    cfg = load_libraries()
    active = cfg.get("active_library")
    if active and active in cfg.get("libraries", {}):
        lib = cfg["libraries"][active]
        return Path(lib["db_path"]), Path(lib["dest_dir"])
    return DEFAULT_DB, DEFAULT_DEST


def ensure_full_library_schema(init_conn: sqlite3.Connection) -> None:
    """Initialise l'ensemble des tables et index d'une bibliothèque Phototo."""
    init_conn.execute("PRAGMA journal_mode=WAL;")
    init_face_tables(init_conn)
    init_ocr_tables(init_conn)
    upgrade_db_for_clip_and_gps(init_conn)
    upgrade_db_for_video_similarity(init_conn)
    init_conn.execute("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)")
    init_conn.execute("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('trash_retention_days', '30')")
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS albums (
            album_id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            full_path TEXT NOT NULL UNIQUE,
            parent_id INTEGER,
            cover_path TEXT,
            source_dir TEXT DEFAULT NULL,
            sort_order INTEGER DEFAULT 0,
            auto_person_ids TEXT DEFAULT '[]',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(parent_id) REFERENCES albums(album_id) ON DELETE CASCADE
        )
    """)
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS album_items (
            album_id INTEGER NOT NULL,
            source_path TEXT NOT NULL,
            sort_index INTEGER DEFAULT 0,
            added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (album_id, source_path),
            FOREIGN KEY(album_id) REFERENCES albums(album_id) ON DELETE CASCADE
        )
    """)
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS smart_categories (
            category_id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            prompt TEXT NOT NULL,
            prompt_en TEXT,
            source TEXT DEFAULT 'MANUAL',
            parent_id INTEGER DEFAULT NULL,
            sort_order INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    """)
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS media_categories (
            source_path TEXT NOT NULL,
            category_id INTEGER NOT NULL,
            assigned_by TEXT DEFAULT 'MANUAL',
            score REAL DEFAULT 1.0,
            PRIMARY KEY (source_path, category_id),
            FOREIGN KEY (category_id) REFERENCES smart_categories(category_id) ON DELETE CASCADE
        )
    """)
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS geocode_cache (
            lat_key REAL NOT NULL,
            lon_key REAL NOT NULL,
            city TEXT,
            region TEXT DEFAULT '',
            country TEXT,
            display_label TEXT,
            source TEXT DEFAULT 'nominatim',
            updated_at INTEGER DEFAULT (strftime('%s','now')),
            PRIMARY KEY (lat_key, lon_key)
        )
    """)
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS custom_groups (
            group_id INTEGER PRIMARY KEY AUTOINCREMENT,
            scope TEXT NOT NULL,
            name TEXT NOT NULL,
            color TEXT DEFAULT '',
            sort_order INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(scope, name)
        )
    """)
    cg_cols = {r[1] for r in init_conn.execute("PRAGMA table_info(custom_groups)").fetchall()}
    if "sort_order" not in cg_cols:
        init_conn.execute("ALTER TABLE custom_groups ADD COLUMN sort_order INTEGER DEFAULT 0")
    init_conn.execute("""
        CREATE TABLE IF NOT EXISTS custom_group_items (
            group_id INTEGER NOT NULL,
            item_key TEXT NOT NULL,
            added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (group_id, item_key),
            FOREIGN KEY (group_id) REFERENCES custom_groups(group_id) ON DELETE CASCADE
        )
    """)
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_cg_scope ON custom_groups(scope)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_mc_cat ON media_categories(category_id)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_cgi_item ON custom_group_items(item_key)")
    _ensure_activity_history_table(init_conn)
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_act_status ON activity_history(status, action_type)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_gallery ON processed_files(is_duplicate, is_trashed, timestamp DESC)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_album ON processed_files(album_name)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_fav ON processed_files(is_favorite)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_blake3 ON processed_files(blake3_hash)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_vhash ON processed_files(video_hash)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_dest ON processed_files(dest_path)")
    cols = {r[1] for r in init_conn.execute("PRAGMA table_info(processed_files)").fetchall()}
    for col_name, col_def in (
        ("modified_at", "INTEGER"),
        ("is_animated", "INTEGER DEFAULT NULL"),
        ("faces_model", "TEXT DEFAULT NULL"),
        ("clip_model", "TEXT DEFAULT NULL"),
        ("visual_suggestions_json", "TEXT DEFAULT NULL"),
        ("blur_score", "REAL DEFAULT NULL"),
        ("exposure_score", "REAL DEFAULT NULL"),
        ("suggested_rotation", "INTEGER DEFAULT NULL"),
        ("rotation_reason", "TEXT DEFAULT NULL"),
        ("master_path", "TEXT DEFAULT NULL"),
        ("dup_type", "TEXT DEFAULT NULL"),
    ):
        if col_name not in cols:
            init_conn.execute(f"ALTER TABLE processed_files ADD COLUMN {col_name} {col_def}")
    sc_cols = {r[1] for r in init_conn.execute("PRAGMA table_info(smart_categories)").fetchall()}
    if "prompt_en" not in sc_cols:
        init_conn.execute("ALTER TABLE smart_categories ADD COLUMN prompt_en TEXT")
    if "parent_id" not in sc_cols:
        init_conn.execute("ALTER TABLE smart_categories ADD COLUMN parent_id INTEGER DEFAULT NULL")
    if "sort_order" not in sc_cols:
        init_conn.execute("ALTER TABLE smart_categories ADD COLUMN sort_order INTEGER DEFAULT 0")
    geo_cols = {r[1] for r in init_conn.execute("PRAGMA table_info(geocode_cache)").fetchall()}
    if "region" not in geo_cols:
        init_conn.execute("ALTER TABLE geocode_cache ADD COLUMN region TEXT DEFAULT ''")
    if "source" not in geo_cols:
        init_conn.execute("ALTER TABLE geocode_cache ADD COLUMN source TEXT DEFAULT 'nominatim'")
    alb_cols = {r[1] for r in init_conn.execute("PRAGMA table_info(albums)").fetchall()}
    if "source_dir" not in alb_cols:
        init_conn.execute("ALTER TABLE albums ADD COLUMN source_dir TEXT DEFAULT NULL")
    if "sort_order" not in alb_cols:
        init_conn.execute("ALTER TABLE albums ADD COLUMN sort_order INTEGER DEFAULT 0")
    if "auto_person_ids" not in alb_cols:
        init_conn.execute("ALTER TABLE albums ADD COLUMN auto_person_ids TEXT DEFAULT '[]'")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_modified ON processed_files(is_duplicate, is_trashed, modified_at DESC)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_animated ON processed_files(is_duplicate, is_trashed, is_animated)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_scans ON processed_files(faces_scanned, ocr_scanned, clip_scanned)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_blur ON processed_files(blur_score)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_rot ON processed_files(suggested_rotation)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_trashed ON processed_files(is_trashed, trashed_at DESC)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_b3_trashed ON processed_files(is_trashed, blake3_hash)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_sim_phash ON processed_files(is_duplicate, is_trashed, phash)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_missing_meta ON processed_files(is_duplicate, is_trashed, status, timestamp)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_albums_active ON processed_files(is_duplicate, is_trashed, album_name)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_orig_dest ON processed_files(original_dest_path)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_dup_of ON processed_files(duplicate_of)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_master_path ON processed_files(master_path)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_pf_size ON processed_files(is_duplicate, is_trashed, file_size)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_albums_cover ON albums(cover_path)")
    init_conn.execute("CREATE INDEX IF NOT EXISTS idx_faces_thumb ON faces(thumb_path)")
    _ensure_media_kind_columns(init_conn)
    ensure_corrupted_files_table(init_conn)
    init_conn.commit()


def get_db() -> sqlite3.Connection:
    db_p, _ = get_active_db_and_dest()
    db_key = os.path.normcase(os.path.abspath(str(db_p)))

    with _INIT_DB_LOCK:
        if db_key not in _INITIALIZED_DBS:
            init_conn = fusion.init_db(db_p)
            try:
                ensure_full_library_schema(init_conn)
                _INITIALIZED_DBS.add(db_key)
            finally:
                init_conn.close()

    conn = sqlite3.connect(db_p, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    try:
        from settings_manager import get_adaptive_tuning
        tuning = get_adaptive_tuning()
        cache_kb = int(tuning.get("sqlite_cache_kb", 65536))
        mmap_b = int(tuning.get("sqlite_mmap_bytes", 134217728))
    except Exception:
        cache_kb = 65536
        mmap_b = 0
    conn.execute(f"PRAGMA cache_size=-{cache_kb};")
    if mmap_b > 0:
        conn.execute(f"PRAGMA mmap_size={mmap_b};")
    conn.execute("PRAGMA temp_store=MEMORY;")
    conn.execute("PRAGMA busy_timeout=30000;")
    return conn


def ensure_corrupted_files_table(conn: sqlite3.Connection) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS corrupted_files (
            path TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            reason TEXT DEFAULT '',
            media_kind TEXT DEFAULT 'photo',
            ignored INTEGER DEFAULT 0,
            detected_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)


def record_corrupted_file(path_str: str, reason: str = "", media_kind: str = "photo", conn: sqlite3.Connection | None = None) -> None:
    """Enregistre durablement un média corrompu/illisible en SQLite sans écraser un statut ignoré."""
    clean_p = str(path_str or "").strip()
    if not clean_p:
        return
    name = Path(clean_p).name or clean_p
    own_conn = conn is None
    try:
        db_conn = get_db() if own_conn else conn
        ensure_corrupted_files_table(db_conn)
        db_conn.execute(
            """
            INSERT INTO corrupted_files (path, name, reason, media_kind, ignored)
            VALUES (?, ?, ?, ?, 0)
            ON CONFLICT(path) DO UPDATE SET
                name = excluded.name,
                reason = COALESCE(NULLIF(excluded.reason, ''), corrupted_files.reason),
                media_kind = excluded.media_kind
            WHERE COALESCE(corrupted_files.ignored, 0) = 0
            """,
            (clean_p, name, str(reason or "Média illisible ou corrompu")[:260], str(media_kind or "photo")),
        )
        if own_conn:
            db_conn.commit()
    except Exception:
        pass
    finally:
        if own_conn:
            try:
                db_conn.close()
            except Exception:
                pass


def clear_corrupted_file(path_str: str, conn: sqlite3.Connection | None = None) -> None:
    """Supprime une fausse alerte de corruption lorsque le média se lit désormais correctement."""
    clean_p = str(path_str or "").strip()
    if not clean_p:
        return
    own_conn = conn is None
    try:
        db_conn = get_db() if own_conn else conn
        ensure_corrupted_files_table(db_conn)
        db_conn.execute("DELETE FROM corrupted_files WHERE path = ?", (clean_p,))
        if own_conn:
            db_conn.commit()
    except Exception:
        pass
    finally:
        if own_conn:
            try:
                db_conn.close()
            except Exception:
                pass


@contextmanager
def db_session():
    """Ouvre une connexion SQLite active et garantit sa fermeture."""
    conn = get_db()
    try:
        yield conn
    finally:
        conn.close()


def _get_allowed_library_roots() -> list[Path]:
    _, dest_dir = get_active_db_and_dest()
    roots: list[Path] = []
    if dest_dir and str(dest_dir).strip():
        roots.append(dest_dir)
        for sub in ("corbeille", "favoris", "studio", "quarantaine", "data/thumbnails"):
            roots.append(get_library_tech_dir(dest_dir, sub))
    try:
        cfg = load_libraries()
        active = cfg.get("active_library")
        lib = (cfg.get("libraries") or {}).get(active) if active else None
        if lib:
            for sp in lib.get("source_paths") or []:
                if sp and str(sp).strip():
                    roots.append(Path(str(sp).strip()))
            if lib.get("source_type") == "STANDARD_FOLDER":
                for sf in load_settings().get("scanned_folders") or []:
                    if sf and str(sf).strip():
                        roots.append(Path(str(sf).strip()))
    except Exception:
        pass
    out: list[Path] = []
    for r in roots:
        try:
            res_r = r.resolve()
            if res_r not in out:
                out.append(res_r)
        except OSError:
            pass
    return out


def is_path_in_library(target: Path, conn: sqlite3.Connection | None = None) -> bool:
    """Vérifie si un fichier appartient aux dossiers ou enregistrements de la bibliothèque active."""
    try:
        resolved = target.resolve()
    except OSError:
        return False

    for root in _get_allowed_library_roots():
        try:
            if resolved.is_relative_to(root):
                return True
        except Exception:
            pass

    target_strs = {str(target), str(resolved), str(resolved).replace("\\", "/")}
    own_conn = False
    c = conn
    try:
        if c is None:
            db_p, _ = get_active_db_and_dest()
            if not db_p.exists():
                return False
            c = get_db()
            own_conn = True
        for col in ("source_path", "dest_path", "original_dest_path"):
            for ts in target_strs:
                if c.execute(f"SELECT 1 FROM processed_files WHERE {col} = ? LIMIT 1", (ts,)).fetchone():
                    return True
        for ts in target_strs:
            if c.execute("SELECT 1 FROM faces WHERE thumb_path = ? LIMIT 1", (ts,)).fetchone():
                return True
            if c.execute("SELECT 1 FROM albums WHERE cover_path = ? LIMIT 1", (ts,)).fetchone():
                return True
    except Exception:
        return False
    finally:
        if own_conn and c is not None:
            c.close()
    return False


def resolve_actual_path(path_str: str, restrict_to_library: bool = False) -> Path | None:
    if not path_str or not path_str.strip():
        return None
    p = Path(path_str)
    _, dest_dir = get_active_db_and_dest()

    candidate: Path | None = None
    try:
        if p.exists() and p.is_file():
            if not restrict_to_library or is_path_in_library(p):
                candidate = p
    except OSError:
        candidate = None

    # 1. Résolution relative dans dest_dir (gère les bibliothèques déplacées même si l'ancien chemin existe ailleurs)
    if candidate is None:
        clean_parts = [
            part for part in p.parts
            if part and part not in {".", ".."} and part != p.anchor and part != p.drive and not part.endswith((":", ":\\", ":/"))
        ]
        try:
            dest_resolved = dest_dir.resolve()
        except OSError:
            dest_resolved = dest_dir
        for tail_n in (4, 3, 2):
            if len(clean_parts) >= tail_n:
                rel_cand = dest_resolved.joinpath(*clean_parts[-tail_n:])
                try:
                    rel_res = rel_cand.resolve()
                    if rel_res.is_relative_to(dest_resolved) and rel_res.exists() and rel_res.is_file():
                        candidate = rel_res
                        break
                except OSError:
                    pass

    # 2. Repli dossiers techniques (corbeille / quarantaine) en dernier recours
    if candidate is None:
        for cand in (
            get_library_tech_dir(dest_dir, "quarantaine/doublons") / p.name,
            get_library_tech_dir(dest_dir, "corbeille") / p.name,
            get_library_tech_dir(dest_dir, "quarantaine/inclassables") / p.name,
        ):
            try:
                if cand.exists() and cand.is_file():
                    candidate = cand
                    break
            except OSError:
                pass

    if candidate is None:
        return None
    if restrict_to_library and not is_path_in_library(candidate):
        return None
    return candidate


def invalidate_library_query_caches() -> None:
    """Invalide tous les caches mémoire (stats, similaires, matrice CLIP, suggestions, synchro albums)."""
    for mod_name, fn_name in (
        ("stats_service", "invalidate_detailed_stats_cache"),
        ("indexeur_similaires", "invalidate_similar_cache"),
        ("indexeur_semantique_gps", "invalidate_search_matrix_cache"),
        ("suggestions_engine", "invalidate_suggestions_cache"),
        ("gallery_router", "invalidate_albums_sync_cache"),
        ("gallery_router", "invalidate_categories_list_cache"),
    ):
        try:
            mod = __import__(mod_name)
            fn = getattr(mod, fn_name, None)
            if callable(fn):
                fn()
        except Exception:
            pass


def _ensure_activity_history_table(conn: sqlite3.Connection):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS activity_history (
            activity_id INTEGER PRIMARY KEY AUTOINCREMENT,
            library_name TEXT DEFAULT '',
            action_type TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL,
            detail TEXT DEFAULT '',
            reason TEXT DEFAULT '',
            started_at TEXT NOT NULL,
            finished_at TEXT NOT NULL,
            duration_sec REAL DEFAULT 0,
            total_items INTEGER DEFAULT 0,
            success_count INTEGER DEFAULT 0,
            failed_count INTEGER DEFAULT 0,
            failed_files_json TEXT DEFAULT '[]',
            files_json TEXT DEFAULT '[]',
            params_json TEXT DEFAULT ''
        )
    """)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(activity_history)").fetchall()}
    if "files_json" not in cols:
        conn.execute("ALTER TABLE activity_history ADD COLUMN files_json TEXT DEFAULT '[]'")
    if "params_json" not in cols:
        conn.execute("ALTER TABLE activity_history ADD COLUMN params_json TEXT DEFAULT ''")


def build_file_entry(path_str: str, info: str = "") -> dict:
    clean_p = str(path_str or "").replace("\\", "/")
    return {
        "path": clean_p,
        "name": Path(clean_p).name if clean_p else "Fichier",
        "info": str(info or "")[:200],
    }


def record_activity_entry(
    db_path: Path,
    *,
    library_name: str,
    action_type: str,
    title: str,
    status: str,
    detail: str = "",
    reason: str = "",
    started_at: str | None = None,
    finished_at: str | None = None,
    duration_sec: float = 0.0,
    total_items: int = 0,
    success_count: int = 0,
    failed_files: list[dict] | None = None,
    files: list[dict] | None = None,
    params_json: str = "",
) -> int:
    """Persist a completed or failed action entry in the library SQLite database."""
    now_iso = datetime.now().isoformat(timespec="seconds")
    failed_list = list(failed_files or [])
    files_list = list(files or [])
    capped_failed = failed_list[:500]
    capped_files = files_list[:500]
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30.0)
    try:
        conn.execute("PRAGMA busy_timeout=30000;")
        _ensure_activity_history_table(conn)
        cur = conn.execute(
            """
            INSERT INTO activity_history (
                library_name, action_type, title, status, detail, reason,
                started_at, finished_at, duration_sec, total_items,
                success_count, failed_count, failed_files_json, files_json, params_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(library_name or ""),
                str(action_type or "TASK"),
                str(title or "Activité"),
                str(status or "success"),
                str(detail or ""),
                str(reason or ""),
                started_at or now_iso,
                finished_at or now_iso,
                round(max(0.0, float(duration_sec or 0.0)), 2),
                int(total_items or 0),
                int(success_count or 0),
                len(failed_list),
                json.dumps(capped_failed, ensure_ascii=False),
                json.dumps(capped_files, ensure_ascii=False),
                str(params_json or ""),
            ),
        )
        conn.commit()
        return int(cur.lastrowid or 0)
    finally:
        conn.close()


def log_library_action(
    action_type: str,
    title: str,
    detail: str = "",
    *,
    status: str = "success",
    reason: str = "",
    duration_sec: float = 0.0,
    total_items: int = 0,
    success_count: int = 0,
    files: list[dict] | None = None,
    failed_files: list[dict] | None = None,
) -> None:
    """Safely record a user or maintenance action on the active library without breaking callers."""
    try:
        db_p, _ = get_active_db_and_dest()
        if not db_p.exists():
            return
        cfg = load_libraries()
        lib_name = str(cfg.get("active_library") or "")
        record_activity_entry(
            db_p,
            library_name=lib_name,
            action_type=action_type,
            title=title,
            status=status,
            detail=detail,
            reason=reason,
            duration_sec=duration_sec,
            total_items=total_items or len(files or []),
            success_count=success_count or len(files or []),
            failed_files=failed_files,
            files=files,
        )
    except Exception:
        pass


def _read_activity_entries_from_conn(conn: sqlite3.Connection, limit: int = 100) -> list[dict]:
    _ensure_activity_history_table(conn)
    rows = conn.execute(
        """
        SELECT activity_id, library_name, action_type, title, status, detail, reason,
               started_at, finished_at, duration_sec, total_items,
               success_count, failed_count, failed_files_json, files_json
        FROM activity_history
        ORDER BY activity_id DESC
        LIMIT ?
        """,
        (int(limit),),
    ).fetchall()
    out = []
    for r in rows:
        try:
            f_list = json.loads(r["failed_files_json"] or "[]")
        except Exception:
            f_list = []
        try:
            ok_list = json.loads(r["files_json"] or "[]")
        except Exception:
            ok_list = []
        out.append({
            "activity_id": r["activity_id"],
            "library_name": r["library_name"] or "",
            "action_type": r["action_type"],
            "title": r["title"],
            "status": r["status"],
            "detail": r["detail"] or "",
            "reason": r["reason"] or "",
            "started_at": r["started_at"],
            "finished_at": r["finished_at"],
            "duration_sec": float(r["duration_sec"] or 0.0),
            "total_items": int(r["total_items"] or 0),
            "success_count": int(r["success_count"] or 0),
            "failed_count": int(r["failed_count"] or 0),
            "failed_files": f_list if isinstance(f_list, list) else [],
            "files": ok_list if isinstance(ok_list, list) else [],
        })
    return out


def list_activity_entries(limit: int = 100) -> list[dict]:
    """Return recorded activities for the active library, newest first."""
    db_p, _ = get_active_db_and_dest()
    if not db_p.exists():
        return []
    with db_session() as conn:
        return _read_activity_entries_from_conn(conn, limit=limit)


def delete_activity_entry(activity_id: int) -> list[dict]:
    db_p, _ = get_active_db_and_dest()
    if db_p.exists():
        with db_session() as conn:
            _ensure_activity_history_table(conn)
            conn.execute("DELETE FROM activity_history WHERE activity_id = ?", (int(activity_id),))
            conn.commit()
            return _read_activity_entries_from_conn(conn)
    return []


def get_activity_entry(activity_id: int) -> dict | None:
    db_p, _ = get_active_db_and_dest()
    if not db_p.exists():
        return None
    with db_session() as conn:
        _ensure_activity_history_table(conn)
        r = conn.execute(
            """
            SELECT activity_id, library_name, action_type, title, status, detail, reason,
                   started_at, finished_at, duration_sec, total_items,
                   success_count, failed_count, failed_files_json, files_json, params_json
            FROM activity_history WHERE activity_id = ?
            """,
            (int(activity_id),),
        ).fetchone()
        if not r:
            return None
        return {
            "activity_id": r["activity_id"],
            "library_name": r["library_name"] or "",
            "action_type": r["action_type"],
            "title": r["title"],
            "status": r["status"],
            "detail": r["detail"] or "",
            "reason": r["reason"] or "",
            "started_at": r["started_at"],
            "finished_at": r["finished_at"],
            "duration_sec": float(r["duration_sec"] or 0.0),
            "total_items": int(r["total_items"] or 0),
            "success_count": int(r["success_count"] or 0),
            "failed_count": int(r["failed_count"] or 0),
            "params_json": r["params_json"] or "",
        }


def clear_activity_entries() -> list[dict]:
    db_p, _ = get_active_db_and_dest()
    if db_p.exists():
        with db_session() as conn:
            _ensure_activity_history_table(conn)
            conn.execute("DELETE FROM activity_history")
            conn.commit()
    return []


def cancel_paused_activity_entry(activity_id: int) -> list[dict]:
    """Mark a persisted paused activity as explicitly stopped so it is no longer offered as active-paused on restart."""
    db_p, _ = get_active_db_and_dest()
    if db_p.exists():
        with db_session() as conn:
            _ensure_activity_history_table(conn)
            conn.execute(
                """
                UPDATE activity_history
                SET reason = 'Tâche arrêtée par l''utilisateur',
                    detail = CASE
                        WHEN instr(detail, '·') > 0 THEN 'Tâche arrêtée par l''utilisateur ' || substr(detail, instr(detail, '·'))
                        ELSE 'Tâche arrêtée par l''utilisateur'
                    END
                WHERE activity_id = ? AND status = 'paused'
                """,
                (int(activity_id),),
            )
            conn.commit()
            return _read_activity_entries_from_conn(conn)
    return []


def abandon_activity_entry(activity_id: int) -> list[dict]:
    """Mark a stopped, paused, or failed activity as abandoned so it is no longer offered to resume/retry."""
    db_p, _ = get_active_db_and_dest()
    if db_p.exists():
        with db_session() as conn:
            _ensure_activity_history_table(conn)
            conn.execute(
                """
                UPDATE activity_history
                SET status = 'abandoned',
                    reason = CASE
                        WHEN COALESCE(TRIM(reason), '') = '' THEN 'Tâche abandonnée par l''utilisateur'
                        ELSE reason
                    END
                WHERE activity_id = ? AND status IN ('paused', 'error', 'partial')
                """,
                (int(activity_id),),
            )
            conn.commit()
            return _read_activity_entries_from_conn(conn)
    return []
