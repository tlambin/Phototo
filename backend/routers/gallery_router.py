import os
import json
import uuid
import threading
import time
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import quote

os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "quiet")
os.environ.setdefault("OPENCV_LOG_LEVEL", "SILENT")
import cv2
import imagehash
from fastapi import APIRouter, HTTPException, UploadFile, File
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from database import MISSING_META_SQL_CONDITION, RAW_EXTS, get_active_db_and_dest, get_db, resolve_actual_path, log_library_action, build_file_entry
import deduplicateur as dedup
import indexeur_similaires as sim_ai
from library_manager import load_libraries, get_library_tech_dir
from media_frames import VIDEO_EXTS, IMAGE_EXTS, detect_is_animated, probe_media_dimensions
from settings_manager import load_settings
import suggestions_engine as sug_ai
import suggestions_service as sug_svc

router = APIRouter()


class ToggleFavoritePayload(BaseModel):
    source_path: str


class TrashActionPayload(BaseModel):
    source_paths: list[str]
    action: str


class TrashPolicyPayload(BaseModel):
    retention_days: int


class GalleryBatchActionPayload(BaseModel):
    source_paths: list[str]
    action: str
    album_name: str | None = None


class GalleryBatchDownloadPayload(BaseModel):
    source_paths: list[str]


class AutoResolveDuplicatesPayload(BaseModel):
    mode: str = "KEEP_ONE"          # "KEEP_BOTH" | "KEEP_ONE"
    priority: str = "BEST_QUALITY"  # "BEST_QUALITY" | "NEWEST" | "OLDEST" | "LARGEST"
    priorities: list[str] | None = None
    exact_only: bool = False
    update_albums: bool = True
    move_to_trash: bool = True


class CreateAlbumPayload(BaseModel):
    name: str
    parent_id: int | None = None
    source_dir: str | None = None


class RenameAlbumPayload(BaseModel):
    album_id: int
    new_name: str


class MoveAlbumPayload(BaseModel):
    album_id: int
    target_parent_id: int | None = None


class DeleteAlbumPayload(BaseModel):
    album_id: int
    delete_subalbums: bool = True


class SetAlbumCoverPayload(BaseModel):
    album_id: int
    cover_path: str


class ReorderAlbumsPayload(BaseModel):
    ordered_album_ids: list[int]


class ReorderAlbumItemsPayload(BaseModel):
    album_name: str
    ordered_source_paths: list[str]


class AlbumAutoPersonsPayload(BaseModel):
    person_ids: list[int]


class AlbumSyncMembershipPayload(BaseModel):
    album_name: str
    selected_paths: list[str]


class AlbumDownloadPayload(BaseModel):
    album_name: str
    include_subalbums: bool = True


def _sanitize_album_segment(name: str) -> str:
    clean = name.replace("/", "-").replace("\\", "-").replace(",", " ").strip()
    if not clean or clean in (".", ".."):
        return ""
    return clean


def _resolve_album_dir_safe(dest_dir: Path, rel_album_path: str) -> Path:
    """Résout un dossier d'album en interdisant toute sortie hors de <dest_dir>/Albums."""
    raw = str(rel_album_path or "").strip()
    if not raw or Path(raw).is_absolute():
        raise HTTPException(400, "Nom d'album invalide.")
    parts = [p.strip() for p in raw.replace("\\", "/").split("/") if p.strip()]
    if not parts or any(p in (".", "..") for p in parts):
        raise HTTPException(400, "Chemin d'album invalide.")
    albums_root = (dest_dir / "Albums").resolve()
    target = (albums_root / "/".join(parts)).resolve()
    if target != albums_root and not target.is_relative_to(albums_root):
        raise HTTPException(400, "Chemin d'album hors bibliothèque.")
    return dest_dir / "Albums" / "/".join(parts)


def _escape_like_val(val: str) -> str:
    return str(val or "").replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _ensure_album_path(cur: sqlite3.Cursor, full_path: str, dest_dir: Path | None = None) -> int | None:
    segments = [_sanitize_album_segment(s) for s in full_path.replace("\\", "/").split("/") if _sanitize_album_segment(s)]
    if not segments:
        return None
    parent_id = None
    acc_parts = []
    last_id = None
    for seg in segments:
        acc_parts.append(seg)
        curr_full = "/".join(acc_parts)
        cur.execute("SELECT album_id FROM albums WHERE full_path = ?", (curr_full,))
        row = cur.fetchone()
        if row:
            last_id = row["album_id"]
        else:
            cur.execute(
                "INSERT INTO albums (name, full_path, parent_id) VALUES (?, ?, ?)",
                (seg, curr_full, parent_id)
            )
            last_id = cur.lastrowid
        parent_id = last_id
    if dest_dir is not None:
        _resolve_album_dir_safe(dest_dir, "/".join(acc_parts)).mkdir(parents=True, exist_ok=True)
    return last_id


_ALBUMS_SYNC_CACHE_LOCK = threading.Lock()
_CATEGORIES_LIST_CACHE_LOCK = threading.Lock()
_TRASH_PURGE_LOCK = threading.Lock()
_UNPROBABLE_DIM_LOCK = threading.Lock()
_ALBUMS_SYNC_CACHE: dict[str, tuple] = {}
_CATEGORIES_LIST_CACHE: dict[str, tuple[float, dict]] = {}
_TRASH_PURGE_LAST_TS: dict[str, float] = {}
_UNPROBABLE_DIM_PATHS: set[str] = set()


def invalidate_albums_sync_cache() -> None:
    """Vide le cache de synchronisation des albums sous verrou."""
    with _ALBUMS_SYNC_CACHE_LOCK:
        _ALBUMS_SYNC_CACHE.clear()


def invalidate_categories_list_cache() -> None:
    """Vide le cache de la liste des catégories sous verrou."""
    with _CATEGORIES_LIST_CACHE_LOCK:
        _CATEGORIES_LIST_CACHE.clear()


def _sync_albums_from_files(conn: sqlite3.Connection):
    db_file = ""
    for row_db in conn.execute("PRAGMA database_list").fetchall():
        if row_db[1] == "main":
            db_file = str(row_db[2] or "")
            break
    cache_key = os.path.normcase(os.path.abspath(db_file)) if db_file else ":memory:"
    sig = None
    if db_file and db_file != ":memory:":
        try:
            row_sig = conn.execute(
                "SELECT COUNT(*), COALESCE(MAX(rowid), 0), COALESCE(SUM(LENGTH(COALESCE(album_name, ''))), 0) FROM processed_files"
            ).fetchone()
            alb_cnt = int(conn.execute("SELECT COUNT(*) FROM albums").fetchone()[0] or 0)
            sig = (int(row_sig[0] or 0), int(row_sig[1] or 0), int(row_sig[2] or 0), alb_cnt)
        except Exception:
            sig = None
        if sig is not None:
            with _ALBUMS_SYNC_CACHE_LOCK:
                if _ALBUMS_SYNC_CACHE.get(cache_key) == sig:
                    return

    cur = conn.cursor()
    cur.execute("""
        SELECT DISTINCT album_name, is_trashed FROM processed_files
        WHERE is_duplicate = 0 AND album_name IS NOT NULL AND album_name != ''
          AND (is_trashed = 0 OR (',' || REPLACE(album_name, ', ', ',') || ',') LIKE '%,Google Photos/Corbeille,%')
    """)
    inserted = False
    for r in cur.fetchall():
        is_tr = bool(r["is_trashed"])
        for tok in r["album_name"].split(","):
            tok = tok.strip()
            if not tok:
                continue
            if is_tr and tok != "Google Photos/Corbeille":
                continue
            cur.execute("SELECT 1 FROM albums WHERE full_path = ?", (tok,))
            if not cur.fetchone():
                _ensure_album_path(cur, tok)
                inserted = True
    if inserted:
        conn.commit()
    if sig is not None:
        with _ALBUMS_SYNC_CACHE_LOCK:
            new_alb_cnt = int(conn.execute("SELECT COUNT(*) FROM albums").fetchone()[0] or 0)
            _ALBUMS_SYNC_CACHE[cache_key] = (sig[0], sig[1], sig[2], new_alb_cnt)


def _safe_link_media(src_p: Path | None, target_dir: Path) -> None:
    """Crée un lien matériel dans target_dir sans écraser ni confondre un homonyme d'inode différent."""
    if not src_p or not src_p.exists():
        return
    try:
        src_st = os.stat(src_p)
    except OSError:
        return
    target_dir.mkdir(parents=True, exist_ok=True)
    cand = target_dir / src_p.name
    for idx in range(51):
        test_p = cand if idx == 0 else (target_dir / f"{src_p.stem}_{idx}{src_p.suffix}")
        if test_p.exists():
            try:
                lst = os.stat(test_p)
                if lst.st_ino == src_st.st_ino and lst.st_dev == src_st.st_dev:
                    return
            except OSError:
                pass
            continue
        try:
            os.link(src_p, test_p)
        except OSError:
            try:
                shutil.copy2(src_p, test_p)
            except Exception:
                pass
        return


def _unlink_matching_hardlink(target_dir: Path, ref_p: Path | None) -> None:
    """Supprime le lien matériel correspondant à ref_p dans target_dir (vérifie l'inode si possible)."""
    if not ref_p or not target_dir.is_dir():
        return
    ref_st = None
    if ref_p.exists():
        try:
            ref_st = os.stat(ref_p)
        except OSError:
            ref_st = None
    for idx in range(51):
        cand = (target_dir / ref_p.name) if idx == 0 else (target_dir / f"{ref_p.stem}_{idx}{ref_p.suffix}")
        if not cand.exists() or cand == ref_p:
            continue
        if ref_st is not None:
            try:
                cst = os.stat(cand)
                if cst.st_ino != ref_st.st_ino or cst.st_dev != ref_st.st_dev:
                    continue
            except OSError:
                continue
        cand.unlink(missing_ok=True)
        if idx == 0 or ref_st is not None:
            return


def _cleanup_media_hardlinks(active_dest: Path, media_p: Path | None, album_name: str | None) -> None:
    if not media_p:
        return
    _unlink_matching_hardlink(active_dest / "Favoris", media_p)
    _unlink_matching_hardlink(active_dest / "Phototo" / "favoris", media_p)
    for alb in (album_name or "").split(","):
        clean_alb = alb.strip()
        if not clean_alb:
            continue
        try:
            _unlink_matching_hardlink(_resolve_album_dir_safe(active_dest, clean_alb), media_p)
        except HTTPException:
            pass


def _probe_video_duration_and_save(video_path: Path, conn: sqlite3.Connection | None = None) -> float | None:
    try:
        cap = cv2.VideoCapture(str(video_path))
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
        frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
        cap.release()
        if fps > 0 and frame_count > 0:
            dur = round(float(frame_count / fps), 1)
            if conn is not None:
                conn.execute("UPDATE processed_files SET duration_sec = ? WHERE dest_path = ?", (dur, str(video_path)))
            return dur
    except Exception:
        pass
    return None


def _media_type_sql(media_type: str) -> str:
    if media_type == "VIDEOS":
        return "pf.media_kind = 'video'"
    if media_type == "ANIMATED":
        return "(COALESCE(pf.is_animated, 0) = 1 OR pf.media_kind = 'anim_image')"
    if media_type == "RAW":
        return "pf.media_kind = 'raw'"
    if media_type == "SCREENSHOTS":
        return "(LOWER(pf.dest_path) LIKE '%screenshot%' OR LOWER(pf.dest_path) LIKE '%capture%' OR LOWER(pf.dest_path) LIKE '%ecran%')"
    if media_type == "PHOTOS":
        return "pf.media_kind = 'photo'"
    return ""


_ANIM_BACKFILL_LOCK = threading.Lock()
_ANIM_BACKFILL_RUNNING: set[str] = set()


def _bg_finish_animated_flags(db_file: str) -> None:
    try:
        conn_bg = sqlite3.connect(db_file, timeout=30.0)
        conn_bg.row_factory = sqlite3.Row
        try:
            _ensure_animated_flags(conn_bg, max_probe=50000, allow_bg=False)
        finally:
            conn_bg.close()
    except Exception:
        pass
    finally:
        with _ANIM_BACKFILL_LOCK:
            _ANIM_BACKFILL_RUNNING.discard(db_file)


def _ensure_animated_flags(conn, max_probe: int = 48, allow_bg: bool = True) -> None:
    cur = conn.cursor()
    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()}
    if "is_animated" not in cols:
        cur.execute("ALTER TABLE processed_files ADD COLUMN is_animated INTEGER DEFAULT NULL")
        conn.commit()
    pending = cur.execute("""
        SELECT source_path, dest_path FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL AND is_animated IS NULL
        LIMIT ?
    """, (int(max_probe) + 1,)).fetchall()
    if not pending:
        return
    has_more = len(pending) > max_probe
    batch = pending[:max_probe]
    mov_rows = cur.execute("""
        SELECT dest_path FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND file_ext = '.mov'
    """).fetchall()
    sibling_mov_stems = {(str(Path(r["dest_path"]).parent).lower(), Path(r["dest_path"]).stem.lower()) for r in mov_rows}
    updates = []
    for r in batch:
        flag = detect_is_animated(r["dest_path"], sibling_mov_stems=sibling_mov_stems)
        updates.append((flag, r["source_path"]))
    if updates:
        cur.executemany("UPDATE processed_files SET is_animated = ? WHERE source_path = ?", updates)
        conn.commit()
    if has_more and allow_bg:
        db_file = ""
        for row_db in conn.execute("PRAGMA database_list").fetchall():
            if row_db[1] == "main":
                db_file = str(row_db[2] or "")
                break
        if db_file and db_file != ":memory:":
            with _ANIM_BACKFILL_LOCK:
                if db_file not in _ANIM_BACKFILL_RUNNING:
                    _ANIM_BACKFILL_RUNNING.add(db_file)
                    threading.Thread(target=_bg_finish_animated_flags, args=(db_file,), daemon=True).start()


def _build_gallery_where(
    year: str = "", month: str = "", album: str = "",
    favorites_only: bool = False, no_faces_only: bool = False,
    media_type: str = "", ext_filter: str = "", require_timestamp: bool = False,
    date_from: str = "", date_to: str = "", periods: str = ""
) -> tuple[str, list]:
    include_google_trash_album = (album.strip() == "Google Photos/Corbeille")
    where_clauses = ["pf.is_duplicate = 0", "pf.dest_path IS NOT NULL"]
    if not include_google_trash_album:
        where_clauses.append("pf.is_trashed = 0")
    params = []

    if require_timestamp:
        where_clauses.append("pf.timestamp > 0")

    ym_clauses = []
    ym_params = []
    years_list = [y.strip() for y in str(year or "").split(",") if y.strip()]
    if years_list:
        ph = ",".join(["?"] * len(years_list))
        ym_clauses.append(f"strftime('%Y', datetime(pf.timestamp, 'unixepoch', 'localtime')) IN ({ph})")
        ym_params.extend(years_list)

    months_list = []
    for m in str(month or "").split(","):
        m = m.strip()
        if m.isdigit():
            months_list.append(f"{int(m):02d}")
    if months_list:
        ph = ",".join(["?"] * len(months_list))
        ym_clauses.append(f"strftime('%m', datetime(pf.timestamp, 'unixepoch', 'localtime')) IN ({ph})")
        ym_params.extend(months_list)

    period_pairs = []
    for raw_p in str(periods or "").split(","):
        raw_p = raw_p.strip()
        if not raw_p or ":" not in raw_p:
            continue
        df, dt = raw_p.split(":", 1)
        if df.strip() or dt.strip():
            period_pairs.append((df.strip(), dt.strip()))
    if date_from.strip() or date_to.strip():
        period_pairs.append((date_from.strip(), date_to.strip()))

    period_clauses = []
    period_params = []
    for df, dt in period_pairs:
        sub_c = ["pf.timestamp > 0"]
        sub_p = []
        if df:
            try:
                sub_c.append("pf.timestamp >= ?")
                sub_p.append(int(datetime.strptime(df, "%Y-%m-%d").timestamp()))
            except ValueError:
                pass
        if dt:
            try:
                end_ts = int((datetime.strptime(dt, "%Y-%m-%d") + timedelta(days=1)).timestamp()) - 1
                sub_c.append("pf.timestamp <= ?")
                sub_p.append(end_ts)
            except ValueError:
                pass
        if len(sub_c) > 1:
            period_clauses.append("(" + " AND ".join(sub_c) + ")")
            period_params.extend(sub_p)

    if ym_clauses and period_clauses:
        where_clauses.append("((" + " AND ".join(ym_clauses) + ") OR (" + " OR ".join(period_clauses) + "))")
        params.extend(ym_params)
        params.extend(period_params)
    elif ym_clauses:
        where_clauses.extend(ym_clauses)
        params.extend(ym_params)
    elif period_clauses:
        where_clauses.append("(" + " OR ".join(period_clauses) + ")")
        params.extend(period_params)

    if album:
        where_clauses.append("(',' || REPLACE(COALESCE(pf.album_name, ''), ', ', ',') || ',') LIKE ? ESCAPE '\\'")
        params.append(f"%,{_escape_like_val(album.strip())},%")
    if favorites_only:
        where_clauses.append("pf.is_favorite = 1")
    if no_faces_only:
        where_clauses.append("NOT EXISTS (SELECT 1 FROM faces f WHERE f.dest_path = pf.dest_path)")

    type_clauses = []
    for t in str(media_type or "").split(","):
        sql = _media_type_sql(t.strip().upper())
        if sql:
            type_clauses.append(sql)

    exts_list = [e.strip().lower() for e in str(ext_filter or "").split(",") if e.strip()]
    ext_clauses = []
    ext_params = []
    for ext in exts_list:
        if "%" not in ext and "_" not in ext:
            clean_ext = ext if ext.startswith(".") else f".{ext}"
            ext_clauses.append("pf.file_ext = ?")
            ext_params.append(clean_ext)
        else:
            ext_clauses.append("LOWER(pf.dest_path) LIKE ? ESCAPE '\\'")
            ext_params.append(f"%{_escape_like_val(ext)}")

    if type_clauses and ext_clauses:
        where_clauses.append("((" + " OR ".join(type_clauses) + ") OR (" + " OR ".join(ext_clauses) + "))")
        params.extend(ext_params)
    elif type_clauses:
        where_clauses.append("(" + " OR ".join(type_clauses) + ")")
    elif ext_clauses:
        where_clauses.append("(" + " OR ".join(ext_clauses) + ")")
        params.extend(ext_params)

    return " AND ".join(where_clauses), params


@router.get("/api/gallery/filters")
def api_gallery_filters():
    conn = get_db()
    try:
        _sync_albums_from_files(conn)
        cur = conn.cursor()
        cur.execute("""
            SELECT strftime('%Y', datetime(timestamp, 'unixepoch', 'localtime')) as year, COUNT(*) as count
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND timestamp > 0
            GROUP BY year ORDER BY year DESC
        """)
        years = [{"year": r["year"], "count": r["count"]} for r in cur.fetchall() if r["year"]]
        cur.execute("SELECT full_path FROM albums ORDER BY full_path ASC")
        albums = [r["full_path"] for r in cur.fetchall()]

        cur.execute("""
            SELECT DISTINCT file_ext FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL AND file_ext != ''
            ORDER BY file_ext ASC
        """)
        exts_sorted = [r["file_ext"] for r in cur.fetchall() if r["file_ext"]]
        return {"years": years, "albums": albums, "extensions": exts_sorted}
    finally:
        conn.close()


@router.get("/api/gallery/timeline")
def api_gallery_timeline(
    album: str = "", favorites_only: bool = False,
    no_faces_only: bool = False, media_type: str = "",
    ext_filter: str = "", sort_order: str = "desc"
):
    conn = get_db()
    try:
        cur = conn.cursor()
        where_sql, params = _build_gallery_where(
            album=album, favorites_only=favorites_only, no_faces_only=no_faces_only,
            media_type=media_type, ext_filter=ext_filter, require_timestamp=True
        )
        direction = "ASC" if sort_order.lower() == "asc" else "DESC"

        cur.execute(f"""
            SELECT strftime('%Y', datetime(pf.timestamp, 'unixepoch', 'localtime')) as y,
                   strftime('%m', datetime(pf.timestamp, 'unixepoch', 'localtime')) as m,
                   COUNT(*) as cnt
            FROM processed_files pf
            WHERE {where_sql}
            GROUP BY y, m
            ORDER BY y {direction}, m {direction}
        """, params)

        rows = cur.fetchall()
    finally:
        conn.close()

    timeline = []
    running_offset = 0
    years_map = {}

    for r in rows:
        y, m, cnt = r["y"], r["m"], r["cnt"]
        if not y or not m:
            continue
        if y not in years_map:
            y_obj = {"year": y, "count": 0, "offset": running_offset, "months": []}
            years_map[y] = y_obj
            timeline.append(y_obj)
        years_map[y]["count"] += cnt
        years_map[y]["months"].append({
            "month": m,
            "count": cnt,
            "offset": running_offset
        })
        running_offset += cnt

    return {"timeline": timeline, "total_dated": running_offset}


@router.get("/api/albums/list")
def api_albums_list(parent_id: int | None = None, flat: bool = False):
    conn = get_db()
    try:
        _sync_albums_from_files(conn)
        cur = conn.cursor()

        alb_cols = {r[1] for r in cur.execute("PRAGMA table_info(albums)").fetchall()}
        sel_sort = "COALESCE(sort_order, 0) AS sort_order" if "sort_order" in alb_cols else "0 AS sort_order"
        sel_auto = "COALESCE(auto_person_ids, '[]') AS auto_person_ids" if "auto_person_ids" in alb_cols else "'[]' AS auto_person_ids"
        cur.execute(f"SELECT album_id, name, full_path, parent_id, cover_path, source_dir, {sel_sort}, {sel_auto}, created_at, CAST(strftime('%s', created_at) AS INTEGER) as created_ts FROM albums ORDER BY COALESCE(sort_order, 0) ASC, full_path ASC")
        all_rows = [dict(r) for r in cur.fetchall()]

        cur.execute("""
            SELECT album_name, dest_path, timestamp, is_trashed,
                   COALESCE(modified_at, CAST(strftime('%s', processed_at) AS INTEGER), timestamp, 0) as mod_ts
            FROM processed_files
            WHERE is_duplicate = 0 AND album_name IS NOT NULL AND album_name != ''
              AND (is_trashed = 0 OR (',' || REPLACE(album_name, ', ', ',') || ',') LIKE '%,Google Photos/Corbeille,%')
        """)
        stats_by_album: dict[str, dict] = {}
        for r in cur.fetchall():
            is_tr = bool(r["is_trashed"])
            for tok in r["album_name"].split(","):
                tok = tok.strip()
                if not tok:
                    continue
                if is_tr and tok != "Google Photos/Corbeille":
                    continue
                st = stats_by_album.setdefault(tok, {"count": 0, "cover_path": None, "max_ts": 0, "max_mod_ts": 0})
                st["count"] += 1
                ts = r["timestamp"] or 0
                mod_ts = r["mod_ts"] or 0
                if ts >= st["max_ts"] or not st["cover_path"]:
                    st["max_ts"] = ts
                    st["cover_path"] = r["dest_path"]
                if mod_ts > st["max_mod_ts"]:
                    st["max_mod_ts"] = mod_ts

        children_count: dict[int, int] = {}
        for a in all_rows:
            pid = a["parent_id"]
            if pid is not None:
                children_count[pid] = children_count.get(pid, 0) + 1

        explicit_covers = {a["full_path"]: a["cover_path"] for a in all_rows if a.get("cover_path")}

        enriched = []
        for a in all_rows:
            fp = a["full_path"]
            direct_st = stats_by_album.get(fp, {"count": 0, "cover_path": None, "max_ts": 0, "max_mod_ts": 0})
            recursive_count = direct_st["count"]
            fallback_cover = direct_st["cover_path"]
            max_ts = direct_st["max_ts"]
            max_mod_ts = direct_st["max_mod_ts"]
            prefix = fp + "/"
            sub_explicit_cover = None
            if not a.get("cover_path") and not fallback_cover:
                for sub_fp, sub_cov in explicit_covers.items():
                    if sub_fp.startswith(prefix):
                        sub_explicit_cover = sub_cov
                        break
            for other_fp, ost in stats_by_album.items():
                if other_fp.startswith(prefix):
                    recursive_count += ost["count"]
                    if ost["max_ts"] >= max_ts or not fallback_cover:
                        fallback_cover = ost["cover_path"]
                    if ost["max_ts"] > max_ts:
                        max_ts = ost["max_ts"]
                    if ost["max_mod_ts"] > max_mod_ts:
                        max_mod_ts = ost["max_mod_ts"]

            raw_cov = a["cover_path"] or sub_explicit_cover or fallback_cover or ""
            is_ext_cov = str(raw_cov).startswith("album_cover://")
            cov_url = (
                f"/api/albums/cover_file/{quote(raw_cov[len('album_cover://'):], safe='')}"
                if is_ext_cov
                else (f"/thumb?path={quote(str(raw_cov), safe='')}" if raw_cov else "")
            )
            try:
                auto_pids = [int(x) for x in json.loads(a.get("auto_person_ids") or "[]") if isinstance(x, (int, float, str)) and str(x).isdigit()]
            except Exception:
                auto_pids = []
            enriched.append({
                "album_id": a["album_id"],
                "name": a["name"],
                "album_name": fp,
                "full_path": fp,
                "parent_id": a["parent_id"],
                "count": recursive_count,
                "direct_count": direct_st["count"],
                "subalbums_count": children_count.get(a["album_id"], 0),
                "cover_path": raw_cov,
                "cover_url": cov_url,
                "cover_is_external": is_ext_cov,
                "has_custom_cover": bool(a.get("cover_path")),
                "sort_order": int(a.get("sort_order") or 0),
                "auto_person_ids": auto_pids,
                "source_dir": a.get("source_dir") or "",
                "max_ts": max_ts,
                "modified_ts": max_mod_ts or (a.get("created_ts") or 0),
                "created_at": a.get("created_at") or "",
            })
    finally:
        conn.close()
    if flat:
        return {"albums": enriched, "all_albums": enriched}

    filtered = [a for a in enriched if a["parent_id"] == parent_id]
    filtered.sort(key=lambda x: (x["sort_order"] if x["sort_order"] > 0 else 999999, -x["max_ts"], x["name"].lower()))
    return {"albums": filtered, "all_albums": enriched}


@router.post("/api/albums/create")
def api_create_album(payload: CreateAlbumPayload):
    seg = _sanitize_album_segment(payload.name)
    if not seg:
        raise HTTPException(400, "Le nom de l'album ne peut pas être vide ou invalide.")

    conn = get_db()
    try:
        cur = conn.cursor()
        _, dest_dir = get_active_db_and_dest()

        if payload.parent_id is not None:
            cur.execute("SELECT full_path FROM albums WHERE album_id = ?", (payload.parent_id,))
            parent = cur.fetchone()
            if not parent:
                raise HTTPException(404, "Album parent introuvable.")
            full_path = f"{parent['full_path']}/{seg}"
        else:
            full_path = seg

        cur.execute("SELECT album_id FROM albums WHERE full_path = ?", (full_path,))
        if cur.fetchone():
            raise HTTPException(400, "Un album portant ce nom existe déjà à cet emplacement.")

        src_dir_clean = (payload.source_dir or "").strip() or None
        if src_dir_clean:
            cfg = load_libraries()
            active_lib = cfg.get("libraries", {}).get(cfg.get("active_library") or "", {})
            allowed_roots = {str(Path(p).resolve()) for p in (active_lib.get("source_paths") or []) if p}
            allowed_roots.add(str(dest_dir.resolve()))
            resolved_src = str(Path(src_dir_clean).resolve())
            if resolved_src not in allowed_roots:
                raise HTTPException(400, "Dossier source invalide pour cette bibliothèque.")
            src_dir_clean = resolved_src

        alb_dir = _resolve_album_dir_safe(dest_dir, full_path)
        src_alb_dir = _resolve_album_dir_safe(Path(src_dir_clean), full_path) if src_dir_clean else None

        cur.execute(
            "INSERT INTO albums (name, full_path, parent_id, source_dir) VALUES (?, ?, ?, ?)",
            (seg, full_path, payload.parent_id, src_dir_clean)
        )
        new_id = cur.lastrowid
        alb_dir.mkdir(parents=True, exist_ok=True)
        if src_alb_dir:
            src_alb_dir.mkdir(parents=True, exist_ok=True)
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "ALBUM_CREATE",
        "Album créé",
        f"Album « {full_path} » créé",
    )
    return {
        "status": "created",
        "album": {"album_id": new_id, "name": seg, "full_path": full_path, "parent_id": payload.parent_id, "source_dir": src_dir_clean}
    }


def _propagate_album_path_change(cur, dest_dir: Path, old_full: str, new_full: str) -> None:
    """Propagate an album full_path change to descendant albums, processed_files tokens, and disk folder."""
    cur.execute("SELECT album_id, full_path FROM albums WHERE full_path LIKE ? ESCAPE '\\'", (f"{_escape_like_val(old_full)}/%",))
    for sub in cur.fetchall():
        sub_new = new_full + sub["full_path"][len(old_full):]
        cur.execute("UPDATE albums SET full_path = ? WHERE album_id = ?", (sub_new, sub["album_id"]))

    cur.execute("SELECT source_path, album_name FROM processed_files WHERE album_name IS NOT NULL AND album_name != ''")
    updates = []
    for r in cur.fetchall():
        tokens = [t.strip() for t in r["album_name"].split(",") if t.strip()]
        changed = False
        new_tokens = []
        for t in tokens:
            if t == old_full:
                new_tokens.append(new_full)
                changed = True
            elif t.startswith(old_full + "/"):
                new_tokens.append(new_full + t[len(old_full):])
                changed = True
            else:
                new_tokens.append(t)
        if changed:
            updates.append((", ".join(dict.fromkeys(new_tokens)), r["source_path"]))
    if updates:
        cur.executemany("UPDATE processed_files SET album_name = ? WHERE source_path = ?", updates)

    old_dir = _resolve_album_dir_safe(dest_dir, old_full)
    new_dir = _resolve_album_dir_safe(dest_dir, new_full)
    if old_dir.exists() and not new_dir.exists():
        new_dir.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.move(str(old_dir), str(new_dir))
        except Exception:
            pass


@router.post("/api/albums/rename")
def api_rename_album(payload: RenameAlbumPayload):
    new_seg = _sanitize_album_segment(payload.new_name)
    if not new_seg:
        raise HTTPException(400, "Le nouveau nom ne peut pas être vide ou invalide.")

    conn = get_db()
    try:
        cur = conn.cursor()
        _, dest_dir = get_active_db_and_dest()

        cur.execute("SELECT album_id, name, full_path, parent_id FROM albums WHERE album_id = ?", (payload.album_id,))
        alb = cur.fetchone()
        if not alb:
            raise HTTPException(404, "Album introuvable.")

        old_full = alb["full_path"]
        if "/" in old_full:
            parent_prefix = old_full.rsplit("/", 1)[0]
            new_full = f"{parent_prefix}/{new_seg}"
        else:
            new_full = new_seg

        if new_full == old_full:
            return {"status": "unchanged", "full_path": new_full}

        cur.execute("SELECT album_id FROM albums WHERE full_path = ?", (new_full,))
        if cur.fetchone():
            raise HTTPException(400, "Un album avec ce nom existe déjà.")

        cur.execute("UPDATE albums SET name = ?, full_path = ? WHERE album_id = ?", (new_seg, new_full, payload.album_id))
        _propagate_album_path_change(cur, dest_dir, old_full, new_full)

        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "ALBUM_RENAME",
        "Album renommé",
        f"« {old_full} » renommé en « {new_full} »",
    )
    return {"status": "renamed", "album_id": payload.album_id, "name": new_seg, "full_path": new_full}


@router.post("/api/albums/move")
def api_move_album(payload: MoveAlbumPayload):
    conn = get_db()
    try:
        cur = conn.cursor()
        _, dest_dir = get_active_db_and_dest()

        cur.execute("SELECT album_id, name, full_path, parent_id FROM albums WHERE album_id = ?", (payload.album_id,))
        alb = cur.fetchone()
        if not alb:
            raise HTTPException(404, "Album introuvable.")

        target_pid = payload.target_parent_id
        if target_pid is not None:
            if target_pid == payload.album_id:
                raise HTTPException(400, "Impossible de déplacer un album dans lui-même.")
            cur.execute("SELECT album_id, full_path FROM albums WHERE album_id = ?", (target_pid,))
            parent_alb = cur.fetchone()
            if not parent_alb:
                raise HTTPException(404, "Album de destination introuvable.")
            parent_full = parent_alb["full_path"]
            if parent_full == alb["full_path"] or parent_full.startswith(alb["full_path"] + "/"):
                raise HTTPException(400, "Impossible de déplacer un album dans l'un de ses sous-albums.")
            new_full = f"{parent_full}/{alb['name']}"
        else:
            new_full = alb["name"]

        old_full = alb["full_path"]
        if new_full == old_full and alb["parent_id"] == target_pid:
            return {"status": "unchanged", "album_id": payload.album_id, "parent_id": target_pid, "full_path": new_full}

        cur.execute("SELECT album_id FROM albums WHERE full_path = ? AND album_id != ?", (new_full, payload.album_id))
        if cur.fetchone():
            raise HTTPException(400, "Un album portant ce nom existe déjà dans cette destination.")

        cur.execute("UPDATE albums SET parent_id = ?, full_path = ? WHERE album_id = ?", (target_pid, new_full, payload.album_id))
        _propagate_album_path_change(cur, dest_dir, old_full, new_full)
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "ALBUM_MOVE",
        "Album déplacé",
        f"« {old_full} » déplacé vers « {new_full} »",
    )
    return {"status": "moved", "album_id": payload.album_id, "parent_id": target_pid, "full_path": new_full}


@router.post("/api/albums/delete")
def api_delete_album(payload: DeleteAlbumPayload):
    conn = get_db()
    try:
        cur = conn.cursor()
        _, dest_dir = get_active_db_and_dest()

        cur.execute("SELECT album_id, full_path, parent_id FROM albums WHERE album_id = ?", (payload.album_id,))
        alb = cur.fetchone()
        if not alb:
            raise HTTPException(404, "Album introuvable.")

        target_full = alb["full_path"]
        removed_paths = {target_full}

        if payload.delete_subalbums:
            like_pat = f"{_escape_like_val(target_full)}/%"
            cur.execute("SELECT album_id, full_path FROM albums WHERE full_path LIKE ? ESCAPE '\\'", (like_pat,))
            for sr in cur.fetchall():
                removed_paths.add(sr["full_path"])
            cur.execute("DELETE FROM albums WHERE full_path LIKE ? ESCAPE '\\'", (like_pat,))
        else:
            # Détache les sous-albums pour éviter leur suppression via ON DELETE CASCADE
            cur.execute("UPDATE albums SET parent_id = ? WHERE parent_id = ?", (alb["parent_id"], payload.album_id))

        cur.execute("DELETE FROM albums WHERE album_id = ?", (payload.album_id,))

        cur.execute("SELECT source_path, album_name FROM processed_files WHERE album_name IS NOT NULL AND album_name != ''")
        updates = []
        for r in cur.fetchall():
            tokens = [t.strip() for t in r["album_name"].split(",") if t.strip()]
            kept = [t for t in tokens if t not in removed_paths]
            if len(kept) != len(tokens):
                updates.append((", ".join(kept) if kept else None, r["source_path"]))
        if updates:
            cur.executemany("UPDATE processed_files SET album_name = ? WHERE source_path = ?", updates)

        try:
            alb_dir = _resolve_album_dir_safe(dest_dir, target_full)
        except HTTPException:
            alb_dir = None
        if alb_dir and alb_dir.exists() and alb_dir.is_dir():
            if payload.delete_subalbums:
                shutil.rmtree(alb_dir, ignore_errors=True)
            else:
                for entry in list(alb_dir.iterdir()):
                    if entry.is_file() or entry.is_symlink():
                        entry.unlink(missing_ok=True)
                try:
                    if not any(alb_dir.iterdir()):
                        alb_dir.rmdir()
                except OSError:
                    pass

        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "ALBUM_DELETE",
        "Album supprimé",
        f"Album « {target_full} » supprimé",
    )
    return {"status": "deleted", "removed": sorted(removed_paths)}


def _get_album_covers_dir(dest_dir: Path) -> Path:
    d = get_library_tech_dir(dest_dir, "data/thumbnails") / "album_covers"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _delete_external_album_cover_if_unused(cur: sqlite3.Cursor, dest_dir: Path, raw_cov: str | None) -> None:
    if not raw_cov or not str(raw_cov).startswith("album_cover://"):
        return
    fname = Path(str(raw_cov)[len("album_cover://"):]).name
    if not fname:
        return
    used = int(cur.execute("SELECT COUNT(*) FROM albums WHERE cover_path = ?", (f"album_cover://{fname}",)).fetchone()[0] or 0)
    if used == 0:
        try:
            (_get_album_covers_dir(dest_dir) / fname).unlink(missing_ok=True)
        except OSError:
            pass


def _apply_album_membership_changes(
    conn: sqlite3.Connection,
    target_album: str,
    add_paths: list[str],
    remove_paths: list[str],
    active_dest: Path,
) -> tuple[int, int]:
    """Ajoute et retire des médias d'un album tout en mettant à jour les liens disque et album_items."""
    cur = conn.cursor()
    alb_id = _ensure_album_path(cur, target_album, active_dest)
    target_alb_dir = _resolve_album_dir_safe(active_dest, target_album)
    cur.execute("CREATE TABLE IF NOT EXISTS album_items (album_id INTEGER NOT NULL, source_path TEXT NOT NULL, sort_index INTEGER DEFAULT 0, added_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (album_id, source_path))")

    added_n = 0
    removed_n = 0
    clean_adds = [s for s in dict.fromkeys(add_paths) if s]
    for i in range(0, len(clean_adds), 900):
        chunk = clean_adds[i:i + 900]
        ph = ",".join("?" for _ in chunk)
        rows = cur.execute(f"SELECT source_path, dest_path, album_name FROM processed_files WHERE source_path IN ({ph})", chunk).fetchall()
        for r in rows:
            albums = [a.strip() for a in (r["album_name"] or "").split(",") if a.strip()]
            if target_album not in albums:
                albums.append(target_album)
                cur.execute("UPDATE processed_files SET album_name = ? WHERE source_path = ?", (", ".join(albums), r["source_path"]))
                added_n += 1
            if r["dest_path"]:
                _safe_link_media(Path(r["dest_path"]), target_alb_dir)
            if alb_id:
                cur.execute("INSERT OR IGNORE INTO album_items (album_id, source_path, sort_index) VALUES (?, ?, 999999)", (alb_id, r["source_path"]))

    clean_rems = [s for s in dict.fromkeys(remove_paths) if s]
    for i in range(0, len(clean_rems), 900):
        chunk = clean_rems[i:i + 900]
        ph = ",".join("?" for _ in chunk)
        rows = cur.execute(f"SELECT source_path, dest_path, album_name FROM processed_files WHERE source_path IN ({ph})", chunk).fetchall()
        for r in rows:
            albums = [a.strip() for a in (r["album_name"] or "").split(",") if a.strip()]
            if target_album in albums:
                kept = [a for a in albums if a != target_album]
                cur.execute("UPDATE processed_files SET album_name = ? WHERE source_path = ?", (", ".join(kept) if kept else None, r["source_path"]))
                removed_n += 1
            if r["dest_path"]:
                _unlink_matching_hardlink(target_alb_dir, Path(r["dest_path"]))
                cur.execute("UPDATE albums SET cover_path = NULL WHERE full_path = ? AND cover_path = ?", (target_album, r["dest_path"]))
            if alb_id:
                cur.execute("DELETE FROM album_items WHERE album_id = ? AND source_path = ?", (alb_id, r["source_path"]))
    return added_n, removed_n


def sync_person_auto_albums(conn: sqlite3.Connection, person_ids: list[int] | None = None, dest_dir: Path | None = None) -> int:
    """Synchronise automatiquement les albums configurés avec des personnes détectées."""
    try:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(albums)").fetchall()}
        if "auto_person_ids" not in cols:
            return 0
    except Exception:
        return 0
    if dest_dir is None:
        _, dest_dir = get_active_db_and_dest()
    alb_rows = conn.execute(
        "SELECT album_id, full_path, auto_person_ids FROM albums WHERE auto_person_ids IS NOT NULL AND auto_person_ids != '' AND auto_person_ids != '[]'"
    ).fetchall()
    if not alb_rows:
        return 0
    filter_pids = {int(p) for p in person_ids} if person_ids else None
    total_added = 0
    for ar in alb_rows:
        try:
            configured = [int(x) for x in json.loads(ar["auto_person_ids"] or "[]") if str(x).isdigit()]
        except Exception:
            configured = []
        if not configured:
            continue
        if filter_pids is not None and not (filter_pids & set(configured)):
            continue
        ph = ",".join("?" for _ in configured)
        matches = conn.execute(
            f"""
            SELECT DISTINCT pf.source_path FROM faces f
            JOIN processed_files pf ON pf.source_path = f.source_path
            WHERE f.person_id IN ({ph})
              AND pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
            """,
            configured,
        ).fetchall()
        add_srcs = [m["source_path"] for m in matches if m["source_path"]]
        if add_srcs:
            add_n, _ = _apply_album_membership_changes(conn, ar["full_path"], add_srcs, [], dest_dir)
            total_added += add_n
    if total_added > 0:
        conn.commit()
        invalidate_albums_sync_cache()
    return total_added


@router.post("/api/albums/set_cover")
def api_set_album_cover(payload: SetAlbumCoverPayload):
    conn = get_db()
    old_cov = None
    try:
        cur = conn.cursor()
        row = cur.execute("SELECT cover_path FROM albums WHERE album_id = ?", (payload.album_id,)).fetchone()
        old_cov = row["cover_path"] if row else None
        cur.execute("UPDATE albums SET cover_path = ? WHERE album_id = ?", (payload.cover_path, payload.album_id))
        _, dest_dir = get_active_db_and_dest()
        _delete_external_album_cover_if_unused(cur, dest_dir, old_cov)
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    return {"status": "updated"}


@router.post("/api/albums/cover_upload/{album_id}")
async def api_upload_album_cover(album_id: int, file: UploadFile = File(...)):
    """Enregistre une couverture d'album externe dans thumbnails/album_covers sans l'ajouter à la galerie."""
    ext = Path(file.filename or "cover.jpg").suffix.lower() or ".jpg"
    if ext not in IMAGE_EXTS:
        raise HTTPException(400, f"Format d'image non pris en charge : {ext}")
    _, dest_dir = get_active_db_and_dest()
    covers_dir = _get_album_covers_dir(dest_dir)
    raw_bytes = await file.read()
    out_name = f"alb_{album_id}_{uuid.uuid4().hex[:10]}.webp"
    out_path = covers_dir / out_name
    try:
        import io
        from media_frames import open_image_any
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
            tf.write(raw_bytes)
            tmp_in = Path(tf.name)
        try:
            with open_image_any(tmp_in) as im:
                im.convert("RGB").thumbnail((960, 960))
                im_rgb = im.convert("RGB")
                im_rgb.thumbnail((960, 960))
                im_rgb.save(out_path, format="WEBP", quality=88)
        finally:
            tmp_in.unlink(missing_ok=True)
    except Exception:
        out_name = f"alb_{album_id}_{uuid.uuid4().hex[:10]}{ext}"
        out_path = covers_dir / out_name
        out_path.write_bytes(raw_bytes)

    cov_token = f"album_cover://{out_name}"
    conn = get_db()
    try:
        cur = conn.cursor()
        row = cur.execute("SELECT cover_path FROM albums WHERE album_id = ?", (album_id,)).fetchone()
        if not row:
            out_path.unlink(missing_ok=True)
            raise HTTPException(404, "Album introuvable.")
        old_cov = row["cover_path"]
        cur.execute("UPDATE albums SET cover_path = ? WHERE album_id = ?", (cov_token, album_id))
        _delete_external_album_cover_if_unused(cur, dest_dir, old_cov)
        conn.commit()
    finally:
        conn.close()
    return {"status": "updated", "cover_path": cov_token, "cover_url": f"/api/albums/cover_file/{out_name}"}


@router.get("/api/albums/cover_file/{filename}")
def api_get_album_cover_file(filename: str):
    clean = Path(filename or "").name
    if not clean or clean != filename:
        raise HTTPException(400, "Nom de fichier invalide")
    _, dest_dir = get_active_db_and_dest()
    fp = _get_album_covers_dir(dest_dir) / clean
    if not fp.is_file():
        raise HTTPException(404, "Couverture introuvable")
    return FileResponse(fp, headers={"Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff"})


@router.delete("/api/albums/cover/{album_id}")
def api_reset_album_cover(album_id: int):
    conn = get_db()
    try:
        cur = conn.cursor()
        row = cur.execute("SELECT cover_path FROM albums WHERE album_id = ?", (album_id,)).fetchone()
        old_cov = row["cover_path"] if row else None
        cur.execute("UPDATE albums SET cover_path = NULL WHERE album_id = ?", (album_id,))
        _, dest_dir = get_active_db_and_dest()
        _delete_external_album_cover_if_unused(cur, dest_dir, old_cov)
        conn.commit()
    finally:
        conn.close()
    return {"status": "reset"}


@router.post("/api/albums/reorder")
def api_reorder_albums(payload: ReorderAlbumsPayload):
    conn = get_db()
    try:
        cur = conn.cursor()
        for idx, aid in enumerate(payload.ordered_album_ids, start=1):
            cur.execute("UPDATE albums SET sort_order = ? WHERE album_id = ?", (idx, int(aid)))
        conn.commit()
    finally:
        conn.close()
    invalidate_albums_sync_cache()
    return {"status": "ok"}


@router.post("/api/albums/reorder_items")
def api_reorder_album_items(payload: ReorderAlbumItemsPayload):
    conn = get_db()
    try:
        cur = conn.cursor()
        alb = cur.execute("SELECT album_id FROM albums WHERE full_path = ?", (payload.album_name,)).fetchone()
        if not alb:
            raise HTTPException(404, "Album introuvable.")
        aid = int(alb["album_id"])
        for idx, sp in enumerate(payload.ordered_source_paths, start=1):
            cur.execute(
                "INSERT INTO album_items (album_id, source_path, sort_index) VALUES (?, ?, ?) ON CONFLICT(album_id, source_path) DO UPDATE SET sort_index = excluded.sort_index",
                (aid, sp, idx),
            )
        conn.commit()
    finally:
        conn.close()
    return {"status": "ok"}


@router.post("/api/albums/{album_id}/auto_persons")
def api_set_album_auto_persons(album_id: int, payload: AlbumAutoPersonsPayload):
    pids = sorted({int(p) for p in payload.person_ids if int(p) > 0})
    conn = get_db()
    try:
        cur = conn.cursor()
        row = cur.execute("SELECT album_id, full_path FROM albums WHERE album_id = ?", (album_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Album introuvable.")
        cur.execute("UPDATE albums SET auto_person_ids = ? WHERE album_id = ?", (json.dumps(pids), album_id))
        conn.commit()
        _, dest_dir = get_active_db_and_dest()
        added = sync_person_auto_albums(conn, person_ids=pids, dest_dir=dest_dir) if pids else 0
    finally:
        conn.close()
    return {"status": "ok", "album_id": album_id, "auto_person_ids": pids, "added_count": added}


@router.get("/api/albums/membership")
def api_get_album_membership(album_name: str):
    """Retourne tous les médias membres de l'album et l'index du média le plus récent dans la galerie."""
    clean_alb = (album_name or "").strip()
    if not clean_alb:
        raise HTTPException(400, "Nom d'album requis.")
    conn = get_db()
    try:
        cur = conn.cursor()
        tok_pat = f"%,{_escape_like_val(clean_alb)},%"
        rows = cur.execute(
            """
            SELECT source_path, COALESCE(timestamp, 0) AS ts
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND album_name IS NOT NULL
              AND (',' || REPLACE(album_name, ', ', ',') || ',') LIKE ? ESCAPE '\\'
            ORDER BY COALESCE(timestamp, 0) DESC, rowid DESC
            """,
            (tok_pat,),
        ).fetchall()
        source_paths = [r["source_path"] for r in rows]
        latest_sp = source_paths[0] if source_paths else None
        latest_idx = -1
        if latest_sp:
            latest_ts = rows[0]["ts"] or 0
            pos_row = cur.execute(
                """
                SELECT COUNT(*) FROM processed_files
                WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
                  AND (COALESCE(timestamp, 0) > ? OR (COALESCE(timestamp, 0) = ? AND source_path < ?))
                """,
                (latest_ts, latest_ts, latest_sp),
            ).fetchone()
            latest_idx = int(pos_row[0] or 0) if pos_row else 0
        return {
            "album_name": clean_alb,
            "source_paths": source_paths,
            "count": len(source_paths),
            "latest_source_path": latest_sp,
            "latest_gallery_index": latest_idx,
        }
    finally:
        conn.close()


@router.post("/api/albums/sync_membership")
def api_sync_album_membership(payload: AlbumSyncMembershipPayload):
    raw_alb = (payload.album_name or "").strip()
    safe_segs = [_sanitize_album_segment(s) for s in raw_alb.replace("\\", "/").split("/") if s.strip()]
    if not safe_segs or any(not s for s in safe_segs):
        raise HTTPException(400, "Nom d'album invalide.")
    target_album = "/".join(safe_segs)

    conn = get_db()
    try:
        cur = conn.cursor()
        tok_pat = f"%,{_escape_like_val(target_album)},%"
        cur_rows = cur.execute(
            """
            SELECT source_path FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND album_name IS NOT NULL
              AND (',' || REPLACE(album_name, ', ', ',') || ',') LIKE ? ESCAPE '\\'
            """,
            (tok_pat,),
        ).fetchall()
        current_set = {r["source_path"] for r in cur_rows}
        desired_set = {str(s) for s in (payload.selected_paths or []) if s}
        to_add = [s for s in desired_set if s not in current_set]
        to_remove = [s for s in current_set if s not in desired_set]
        _, active_dest = get_active_db_and_dest()
        added_n, removed_n = _apply_album_membership_changes(conn, target_album, to_add, to_remove, active_dest)
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "ALBUM_UPDATE",
        "Album mis à jour",
        f"« {target_album} » : +{added_n} / -{removed_n} média(s)",
    )
    return {"status": "ok", "album_name": target_album, "added": added_n, "removed": removed_n, "total": len(desired_set)}


@router.post("/api/albums/download")
def api_download_album_zip(payload: AlbumDownloadPayload):
    clean_alb = (payload.album_name or "").strip()
    if not clean_alb:
        raise HTTPException(400, "Nom d'album requis.")
    conn = get_db()
    try:
        cur = conn.cursor()
        exact_pat = f"%,{_escape_like_val(clean_alb)},%"
        if payload.include_subalbums:
            sub_pat = f"%,{_escape_like_val(clean_alb)}/%,%"
            rows = cur.execute(
                """
                SELECT dest_path FROM processed_files
                WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
                  AND album_name IS NOT NULL
                  AND ((',' || REPLACE(album_name, ', ', ',') || ',') LIKE ? ESCAPE '\\'
                       OR (',' || REPLACE(album_name, ', ', ',') || ',') LIKE ? ESCAPE '\\')
                ORDER BY COALESCE(timestamp, 0) ASC
                """,
                (exact_pat, sub_pat),
            ).fetchall()
        else:
            rows = cur.execute(
                """
                SELECT dest_path FROM processed_files
                WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
                  AND album_name IS NOT NULL
                  AND (',' || REPLACE(album_name, ', ', ',') || ',') LIKE ? ESCAPE '\\'
                ORDER BY COALESCE(timestamp, 0) ASC
                """,
                (exact_pat,),
            ).fetchall()
    finally:
        conn.close()

    files: list[Path] = []
    seen_real: set[Path] = set()
    for r in rows:
        actual = resolve_actual_path(r["dest_path"] or "", restrict_to_library=True)
        if actual and actual.is_file() and actual not in seen_real:
            seen_real.add(actual)
            files.append(actual)
    if not files:
        raise HTTPException(404, "Cet album ne contient aucun fichier téléchargeable.")

    safe_zip_stem = _sanitize_album_segment(clean_alb.replace("/", "_")) or "album"
    log_library_action("ALBUM_DOWNLOAD", "Album téléchargé", f"« {clean_alb} » ({len(files)} fichier(s))")
    if len(files) == 1:
        return FileResponse(files[0], filename=files[0].name)

    tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    tmp_path = Path(tmp.name)
    tmp.close()
    used_names: dict[str, int] = {}
    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for file_path in files:
            arcname = file_path.name
            if arcname in used_names:
                used_names[arcname] += 1
                arcname = f"{file_path.stem} ({used_names[arcname]}){file_path.suffix}"
            else:
                used_names[arcname] = 0
            zf.write(file_path, arcname=arcname)
    return FileResponse(
        tmp_path,
        media_type="application/zip",
        filename=f"{safe_zip_stem}.zip",
        background=BackgroundTask(os.unlink, str(tmp_path)),
    )


@router.get("/api/types/summary")
def api_types_summary():
    conn = get_db()
    try:
        _ensure_animated_flags(conn)
        cur = conn.cursor()
        cats = {
            "PHOTOS": {"count": 0, "bytes": 0},
            "VIDEOS": {"count": 0, "bytes": 0},
            "ANIMATED": {"count": 0, "bytes": 0},
            "RAW": {"count": 0, "bytes": 0},
            "SCREENSHOTS": {"count": 0, "bytes": 0},
        }
        exts: dict[str, dict] = {}
        rows = cur.execute("""
            SELECT
                LOWER(COALESCE(file_ext, '')) AS ext,
                COALESCE(media_kind, '') AS mkind,
                CASE WHEN COALESCE(is_animated, 0) = 1 THEN 1 ELSE 0 END AS anim,
                CASE WHEN (
                    LOWER(dest_path) LIKE '%screenshot%'
                    OR LOWER(dest_path) LIKE '%capture%'
                    OR LOWER(dest_path) LIKE '%ecran%'
                ) THEN 1 ELSE 0 END AS is_scr,
                COUNT(*) AS cnt,
                COALESCE(SUM(COALESCE(file_size, 0)), 0) AS bytes_sum
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
            GROUP BY ext, mkind, anim, is_scr
        """).fetchall()

        for r in rows:
            ext = str(r["ext"] or "")
            cnt = int(r["cnt"] or 0)
            sz = int(r["bytes_sum"] or 0)
            if ext:
                e_ent = exts.setdefault(ext, {"ext": ext, "count": 0, "bytes": 0})
                e_ent["count"] += cnt
                e_ent["bytes"] += sz

            if int(r["anim"] or 0) == 1:
                cats["ANIMATED"]["count"] += cnt
                cats["ANIMATED"]["bytes"] += sz
            elif int(r["is_scr"] or 0) == 1:
                cats["SCREENSHOTS"]["count"] += cnt
                cats["SCREENSHOTS"]["bytes"] += sz
            elif ext in RAW_EXTS or r["mkind"] == "raw":
                cats["RAW"]["count"] += cnt
                cats["RAW"]["bytes"] += sz
            elif ext in VIDEO_EXTS or r["mkind"] == "video":
                cats["VIDEOS"]["count"] += cnt
                cats["VIDEOS"]["bytes"] += sz
            elif ext in IMAGE_EXTS or r["mkind"] == "photo":
                cats["PHOTOS"]["count"] += cnt
                cats["PHOTOS"]["bytes"] += sz
    finally:
        conn.close()
    summary = {k: {"count": v["count"], "gb": round(v["bytes"] / (1024**3), 2)} for k, v in cats.items()}
    ext_list = [
        {"ext": e["ext"], "count": e["count"], "mb": round(e["bytes"] / (1024 * 1024), 1)}
        for e in sorted(exts.values(), key=lambda x: x["count"], reverse=True)
    ]
    return {"categories": summary, "extensions": ext_list}


class SmartCategoryCreatePayload(BaseModel):
    name: str
    prompt: str = ""
    prompt_en: str = ""
    parent_id: int | None = None


class SmartCategoryUpdatePayload(BaseModel):
    category_id: int
    name: str | None = None
    prompt: str | None = None
    prompt_en: str | None = None


class SmartCategoryTranslatePayload(BaseModel):
    text: str


class SmartCategoryDeletePayload(BaseModel):
    category_id: int


class SmartCategoryAssignPayload(BaseModel):
    category_id: int
    source_paths: list[str]
    action: str = "ADD"


_DEFAULT_CATEGORY_TREE: list[tuple[str, str, str, list[tuple[str, str, str]]]] = [
    ("Personnes & Portraits", "portrait visage personne selfie groupe famille amis", "person, portrait, face, selfie, group, family, friends", [
        ("Visages", "visage gros plan portrait regard", "face, close-up portrait"),
        ("Selfies", "selfie autoportrait téléphone appareil", "selfie, self-portrait"),
        ("Groupes", "groupe personnes amis famille ensemble", "group of people, friends, family"),
    ]),
    ("Animaux", "animal chien chat oiseau faune mammifère", "animal, dog, cat, bird, wildlife", [
        ("Chiens", "chien chiot animal", "dog, puppy"),
        ("Chats", "chat chaton animal", "cat, kitten"),
        ("Faune", "animal sauvage oiseau faune nature", "wildlife, wild animal, bird"),
    ]),
    ("Nature & Paysages", "paysage nature montagne forêt mer plage ciel fleur", "nature, landscape, mountain, forest, sea, sky, flower", [
        ("Montagnes", "montagne sommet randonnée neige", "mountain, peak, valley"),
        ("Forêts", "forêt arbre bois nature feuilles", "forest, tree, woods, foliage"),
        ("Mer", "mer océan plage vagues côte sable", "sea, ocean, beach, waves, coast"),
        ("Ciel", "ciel bleu nuages coucher de soleil soleil", "sky, clouds, sunset, sunrise"),
        ("Fleurs", "fleur plante jardin bouquet pétales", "flower, plant, garden, petals"),
    ]),
    ("Ville & Architecture", "ville bâtiment rue monument architecture immeuble intérieur", "city, building, street, monument, architecture, interior", [
        ("Bâtiments", "bâtiment immeuble façade maison architecture", "building, facade, skyscraper, house, architecture"),
        ("Rues", "rue avenue trottoir quartier urbain", "street, avenue, urban sidewalk"),
        ("Monuments", "monument église château tour statue historique", "monument, church, castle, historic landmark"),
        ("Intérieurs", "intérieur salon chambre cuisine bureau maison", "interior, living room, bedroom, kitchen"),
    ]),
    ("Nourriture & Boissons", "nourriture plat repas boisson restaurant café gâteau", "food, meal, dish, drink, restaurant, coffee", [
        ("Plats", "plat repas assiette nourriture dessert", "dish, meal, plate, food, dessert"),
        ("Restaurants", "restaurant café table bistrot dîner", "restaurant, cafe, table, bistro"),
        ("Recettes", "recette cuisine ingrédients préparation gâteau", "recipe, cooking, ingredients, kitchen"),
    ]),
    ("Documents & Textes", "document papier texte capture d'écran reçu facture carte identité note", "document, paper, text, screenshot, receipt, id card, note", [
        ("Captures d'écran", "capture d'écran interface téléphone ordinateur", "screenshot, phone or computer interface"),
        ("Reçus", "reçu ticket de caisse facture paiement", "receipt, bill, invoice"),
        ("Cartes d'identité", "carte d'identité passeport permis badge document", "id card, passport, driver license"),
        ("Notes", "note carnet écriture manuscrite texte tableau", "note, notebook, handwriting, whiteboard"),
    ]),
    ("Véhicules & Transports", "véhicule voiture avion train vélo transport route", "vehicle, car, airplane, train, bicycle, transport", [
        ("Voitures", "voiture automobile route volant parking", "car, automobile, road"),
        ("Avions", "avion aéroport vol décollage aile", "airplane, airport, flight"),
        ("Trains", "train gare rail métro tramway", "train, railway station, metro"),
        ("Vélos", "vélo bicyclette cyclisme VTT", "bicycle, cycling, mountain bike"),
    ]),
    ("Événements & Fêtes", "événement fête concert mariage anniversaire feu d'artifice", "event, party, concert, wedding, birthday, fireworks", [
        ("Concerts", "concert scène musique festival lumières", "concert, stage, music festival, crowd"),
        ("Mariages", "mariage mariés robe bouquet cérémonie", "wedding, bride, groom, ceremony"),
        ("Anniversaires", "anniversaire bougies fête cadeau soirée", "birthday, party, balloons, candles"),
        ("Feux d'artifice", "feu d'artifice nuit explosion lumières ciel", "fireworks, night sky"),
    ]),
    ("Sport & Loisirs", "sport loisir activité physique jeu randonnée course", "sport, leisure, physical activity, game, hiking", [
        ("Activités physiques", "sport course natation football tennis fitness ski", "running, fitness, workout, football, swimming, skiing"),
        ("Jeux", "jeu vidéo jeu de société console cartes billard", "game, board game, video game"),
        ("Randonnée", "randonnée trek sentier marche plein air", "hiking, trail, trekking, outdoor"),
    ]),
    ("Objets & Shopping", "objet produit vêtement gadget livre shopping achat", "object, product, clothing, gadget, book, shopping", [
        ("Produits", "produit objet colis boîte emballage achat", "product, package, box, retail"),
        ("Vêtements", "vêtement chaussure mode tenue sac veste", "clothing, shoes, fashion, outfit, jacket"),
        ("Gadgets", "gadget électronique téléphone ordinateur casque montre", "gadget, electronics, smartphone, laptop, camera"),
        ("Livres", "livre roman page couverture bibliothèque lecture", "book, cover, page, reading, library"),
    ]),
]

_AI_CATEGORY_CATALOG: list[tuple[str, str]] = []
_AI_CATEGORY_EN_PROMPTS: dict[str, str] = {}
for _pname, _pprompt, _pen, _subs in _DEFAULT_CATEGORY_TREE:
    _AI_CATEGORY_CATALOG.append((_pname, _pprompt))
    _AI_CATEGORY_EN_PROMPTS[_pname] = _pen
    for _sname, _sprompt, _sen in _subs:
        _AI_CATEGORY_CATALOG.append((_sname, _sprompt))
        _AI_CATEGORY_EN_PROMPTS[_sname] = _sen


def _is_legacy_en_prompt(val: str | None) -> bool:
    low = str(val or "").strip().lower()
    return (not low) or low.startswith(("a photo ", "a close up ", "a selfie ", "a group ", "a landscape ", "a screenshot "))


def ensure_default_smart_categories(conn: sqlite3.Connection) -> None:
    """Initialise les 10 catégories principales par défaut et leurs sous-catégories une seule fois."""
    try:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(smart_categories)").fetchall()}
        if "parent_id" not in cols:
            conn.execute("ALTER TABLE smart_categories ADD COLUMN parent_id INTEGER DEFAULT NULL")
        if "sort_order" not in cols:
            conn.execute("ALTER TABLE smart_categories ADD COLUMN sort_order INTEGER DEFAULT 0")
        done_row = conn.execute("SELECT value FROM app_settings WHERE key = 'default_categories_seeded_v3'").fetchone()
        if done_row and str(done_row[0] or "") == "1":
            return
    except Exception:
        return

    cur = conn.cursor()
    changed = False
    for p_idx, (p_name, p_prompt, p_en, subs) in enumerate(_DEFAULT_CATEGORY_TREE, start=1):
        row = cur.execute("SELECT category_id, source, prompt_en FROM smart_categories WHERE LOWER(name) = LOWER(?)", (p_name,)).fetchone()
        if row:
            pid = int(row["category_id"])
            cur.execute("UPDATE smart_categories SET sort_order = COALESCE(NULLIF(sort_order, 0), ?) WHERE category_id = ?", (p_idx * 10, pid))
            if str(row["source"] or "").upper() == "DEFAULT" and _is_legacy_en_prompt(row["prompt_en"]):
                cur.execute("UPDATE smart_categories SET prompt_en = ? WHERE category_id = ?", (p_en, pid))
                changed = True
        else:
            cur.execute(
                "INSERT INTO smart_categories (name, prompt, prompt_en, source, parent_id, sort_order) VALUES (?, ?, ?, 'DEFAULT', NULL, ?)",
                (p_name, p_prompt, p_en, p_idx * 10),
            )
            pid = int(cur.lastrowid)
            changed = True
        for s_idx, (s_name, s_prompt, s_en) in enumerate(subs, start=1):
            srow = cur.execute("SELECT category_id, parent_id, source, prompt_en FROM smart_categories WHERE LOWER(name) = LOWER(?)", (s_name,)).fetchone()
            if srow:
                sid = int(srow["category_id"])
                if srow["parent_id"] is None:
                    cur.execute(
                        "UPDATE smart_categories SET parent_id = ?, sort_order = COALESCE(NULLIF(sort_order, 0), ?) WHERE category_id = ?",
                        (pid, p_idx * 100 + s_idx, sid),
                    )
                    changed = True
                if str(srow["source"] or "").upper() == "DEFAULT" and _is_legacy_en_prompt(srow["prompt_en"]):
                    cur.execute("UPDATE smart_categories SET prompt_en = ? WHERE category_id = ?", (s_en, sid))
                    changed = True
            else:
                cur.execute(
                    "INSERT INTO smart_categories (name, prompt, prompt_en, source, parent_id, sort_order) VALUES (?, ?, ?, 'DEFAULT', ?, ?)",
                    (s_name, s_prompt, s_en, pid, p_idx * 100 + s_idx),
                )
                changed = True
    cur.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('default_categories_seeded_v3', '1')")
    if changed:
        conn.commit()
    else:
        conn.commit()


def _heuristic_where_for_category(name: str, tables: set[str]) -> str:
    low = (name or "").lower()
    if "capture" in low or "screenshot" in low or "écran" in low or "ecran" in low:
        return "(LOWER(pf.dest_path) LIKE '%screenshot%' OR LOWER(pf.dest_path) LIKE '%capture%' OR LOWER(pf.dest_path) LIKE '%ecran%')"
    if "reçu" in low or "recu" in low or "facture" in low:
        return "(LOWER(pf.dest_path) LIKE '%receipt%' OR LOWER(pf.dest_path) LIKE '%facture%' OR LOWER(pf.dest_path) LIKE '%ticket%')"
    if "note" in low:
        ocr_note = " OR EXISTS (SELECT 1 FROM ocr_results o WHERE o.source_path = pf.source_path AND COALESCE(o.line_count, 0) BETWEEN 1 AND 12)" if "ocr_results" in tables else ""
        return f"(LOWER(pf.dest_path) LIKE '%note%' OR LOWER(pf.dest_path) LIKE '%memo%'{ocr_note})"
    if "document" in low:
        ocr_cond = " OR EXISTS (SELECT 1 FROM ocr_results o WHERE o.source_path = pf.source_path AND COALESCE(o.line_count, 0) >= 4)" if "ocr_results" in tables else ""
        return f"(LOWER(pf.dest_path) LIKE '%doc%' OR LOWER(pf.dest_path) LIKE '%scan%' OR LOWER(pf.dest_path) LIKE '%facture%' OR LOWER(pf.dest_path) LIKE '%receipt%'{ocr_cond})"
    if low == "visages" and "faces" in tables:
        return "EXISTS (SELECT 1 FROM faces f WHERE f.source_path = pf.source_path)"
    if low == "groupes" and "faces" in tables:
        return "(SELECT COUNT(*) FROM faces f WHERE f.source_path = pf.source_path) >= 3"
    return ""


def _heuristic_keys_for_category(name: str, tables: set[str]) -> set[str]:
    low = (name or "").lower()
    keys: set[str] = set()
    if "capture" in low or "screenshot" in low or "écran" in low or "ecran" in low:
        keys.add("screenshot")
    if "reçu" in low or "recu" in low or "facture" in low:
        keys.add("receipt")
    if "note" in low:
        keys.add("note")
    if "document" in low:
        keys.add("document")
    if low == "visages" and "faces" in tables:
        keys.add("visages")
    if low == "groupes" and "faces" in tables:
        keys.add("groupes")
    return keys


@router.get("/api/categories/list")
def api_categories_list():
    conn = get_db()
    try:
        db_key = ""
        for row_db in conn.execute("PRAGMA database_list").fetchall():
            if row_db[1] == "main":
                db_key = str(row_db[2] or "")
                break
        if db_key:
            with _CATEGORIES_LIST_CACHE_LOCK:
                cached = _CATEGORIES_LIST_CACHE.get(db_key)
                if cached and (time.monotonic() - cached[0]) < 60.0:
                    return cached[1]

        ensure_default_smart_categories(conn)
        cur = conn.cursor()
        tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()}
        ai_indexed = 0
        if "clip_embedding" in cols:
            ai_indexed = int(cur.execute("SELECT COUNT(*) FROM processed_files WHERE is_duplicate = 0 AND is_trashed = 0 AND clip_embedding IS NOT NULL").fetchone()[0] or 0)

        cur.execute("SELECT category_id, name, prompt, prompt_en, source, parent_id, COALESCE(sort_order, category_id) AS sort_order FROM smart_categories ORDER BY COALESCE(parent_id, 0) ASC, sort_order ASC, category_id ASC")
        cats = [dict(r) for r in cur.fetchall()]
        children_by_pid: dict[int, list[dict]] = {}
        by_id: dict[int, dict] = {}
        for c in cats:
            cid = int(c["category_id"])
            by_id[cid] = c
            pid = c.get("parent_id")
            if pid is not None:
                children_by_pid.setdefault(int(pid), []).append(c)

        direct_stats: dict[int, tuple[int, str | None]] = {}
        if cats:
            for srow in cur.execute("""
                SELECT mc.category_id,
                       COUNT(DISTINCT mc.source_path) AS cnt,
                       (SELECT pf2.dest_path FROM media_categories mc2
                        JOIN processed_files pf2 ON pf2.source_path = mc2.source_path
                        WHERE mc2.category_id = mc.category_id
                          AND pf2.is_duplicate = 0 AND pf2.is_trashed = 0 AND pf2.dest_path IS NOT NULL
                        ORDER BY COALESCE(pf2.timestamp, 0) DESC LIMIT 1) AS cover_path
                FROM media_categories mc
                JOIN processed_files pf ON pf.source_path = mc.source_path
                WHERE pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                GROUP BY mc.category_id
            """).fetchall():
                direct_stats[int(srow["category_id"])] = (int(srow["cnt"] or 0), srow["cover_path"])

        # Precompute descendant_ids and heuristic keys per category
        cat_descendants: dict[int, list[int]] = {}
        cat_heur_keys: dict[int, set[str]] = {}
        all_needed_heur_keys: set[str] = set()
        heur_cat_ids_to_load: set[int] = set()
        for c in cats:
            cid = int(c["category_id"])
            desc_ids = [cid] + [int(ch["category_id"]) for ch in children_by_pid.get(cid, [])]
            cat_descendants[cid] = desc_ids
            hkeys: set[str] = set()
            for tc_id in desc_ids:
                tc_obj = by_id.get(tc_id)
                if tc_obj:
                    hkeys |= _heuristic_keys_for_category(tc_obj["name"], tables)
            cat_heur_keys[cid] = hkeys
            if hkeys:
                all_needed_heur_keys |= hkeys
                heur_cat_ids_to_load.update(desc_ids)

        # Single-pass heuristic computation instead of O(categories * N) full-table scans
        heur_items: dict[str, dict[str, tuple[str, int]]] = {k: {} for k in all_needed_heur_keys}
        mc_by_cat: dict[int, dict[str, tuple[str, int]]] = {}
        if all_needed_heur_keys:
            if heur_cat_ids_to_load:
                ph_mc = ",".join("?" for _ in heur_cat_ids_to_load)
                for r in cur.execute(f"""
                    SELECT mc.category_id, mc.source_path, pf.dest_path, COALESCE(pf.timestamp, 0) AS ts
                    FROM media_categories mc
                    JOIN processed_files pf ON pf.source_path = mc.source_path
                    WHERE mc.category_id IN ({ph_mc})
                      AND pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                """, tuple(heur_cat_ids_to_load)).fetchall():
                    mc_by_cat.setdefault(int(r["category_id"]), {})[r["source_path"]] = (r["dest_path"], int(r["ts"] or 0))

            if all_needed_heur_keys & {"screenshot", "receipt", "note", "document"}:
                for r in cur.execute("""
                    SELECT source_path, dest_path, COALESCE(timestamp, 0) AS ts
                    FROM processed_files
                    WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
                      AND (
                        LOWER(dest_path) LIKE '%screenshot%' OR LOWER(dest_path) LIKE '%capture%' OR LOWER(dest_path) LIKE '%ecran%'
                        OR LOWER(dest_path) LIKE '%receipt%' OR LOWER(dest_path) LIKE '%facture%' OR LOWER(dest_path) LIKE '%ticket%'
                        OR LOWER(dest_path) LIKE '%note%' OR LOWER(dest_path) LIKE '%memo%'
                        OR LOWER(dest_path) LIKE '%doc%' OR LOWER(dest_path) LIKE '%scan%'
                      )
                """).fetchall():
                    sp = r["source_path"]
                    dp = r["dest_path"]
                    ts = int(r["ts"] or 0)
                    low_dp = dp.lower()
                    if "screenshot" in all_needed_heur_keys and ("screenshot" in low_dp or "capture" in low_dp or "ecran" in low_dp):
                        heur_items["screenshot"][sp] = (dp, ts)
                    if "receipt" in all_needed_heur_keys and ("receipt" in low_dp or "facture" in low_dp or "ticket" in low_dp):
                        heur_items["receipt"][sp] = (dp, ts)
                    if "note" in all_needed_heur_keys and ("note" in low_dp or "memo" in low_dp):
                        heur_items["note"][sp] = (dp, ts)
                    if "document" in all_needed_heur_keys and ("doc" in low_dp or "scan" in low_dp or "facture" in low_dp or "receipt" in low_dp):
                        heur_items["document"][sp] = (dp, ts)

            if "ocr_results" in tables and (all_needed_heur_keys & {"note", "document"}):
                for r in cur.execute("""
                    SELECT o.source_path, pf.dest_path, COALESCE(pf.timestamp, 0) AS ts, COALESCE(o.line_count, 0) AS lc
                    FROM ocr_results o
                    JOIN processed_files pf ON pf.source_path = o.source_path
                    WHERE pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                      AND COALESCE(o.line_count, 0) >= 1
                """).fetchall():
                    sp = r["source_path"]
                    dp = r["dest_path"]
                    ts = int(r["ts"] or 0)
                    lc = int(r["lc"] or 0)
                    if "note" in all_needed_heur_keys and 1 <= lc <= 12:
                        heur_items["note"][sp] = (dp, ts)
                    if "document" in all_needed_heur_keys and lc >= 4:
                        heur_items["document"][sp] = (dp, ts)

            if "faces" in tables and (all_needed_heur_keys & {"visages", "groupes"}):
                for r in cur.execute("""
                    SELECT f.source_path, pf.dest_path, COALESCE(pf.timestamp, 0) AS ts, COUNT(*) AS fc
                    FROM faces f
                    JOIN processed_files pf ON pf.source_path = f.source_path
                    WHERE pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                    GROUP BY f.source_path
                """).fetchall():
                    sp = r["source_path"]
                    dp = r["dest_path"]
                    ts = int(r["ts"] or 0)
                    fc = int(r["fc"] or 0)
                    if "visages" in all_needed_heur_keys and fc >= 1:
                        heur_items["visages"][sp] = (dp, ts)
                    if "groupes" in all_needed_heur_keys and fc >= 3:
                        heur_items["groupes"][sp] = (dp, ts)

        out = []
        for c in cats:
            cid = int(c["category_id"])
            descendant_ids = cat_descendants[cid]
            hkeys = cat_heur_keys[cid]

            if len(descendant_ids) == 1 and not hkeys:
                cnt, cover_path = direct_stats.get(cid, (0, None))
            elif not hkeys:
                ph = ",".join("?" for _ in descendant_ids)
                row = cur.execute(f"""
                    SELECT COUNT(DISTINCT mc.source_path) AS cnt,
                           (SELECT pf2.dest_path FROM media_categories mc2
                            JOIN processed_files pf2 ON pf2.source_path = mc2.source_path
                            WHERE mc2.category_id IN ({ph})
                              AND pf2.is_duplicate = 0 AND pf2.is_trashed = 0 AND pf2.dest_path IS NOT NULL
                            ORDER BY COALESCE(pf2.timestamp, 0) DESC LIMIT 1) AS cover_path
                    FROM media_categories mc
                    JOIN processed_files pf ON pf.source_path = mc.source_path
                    WHERE mc.category_id IN ({ph})
                      AND pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                """, (*descendant_ids, *descendant_ids)).fetchone()
                cnt = int(row["cnt"] or 0) if row else 0
                cover_path = row["cover_path"] if row else None
            else:
                merged: dict[str, tuple[str, int]] = {}
                for tc_id in descendant_ids:
                    if tc_id in mc_by_cat:
                        merged.update(mc_by_cat[tc_id])
                for hk in hkeys:
                    if hk in heur_items:
                        merged.update(heur_items[hk])
                cnt = len(merged)
                cover_path = max(merged.values(), key=lambda x: x[1])[0] if merged else None

            src_upper = str(c["source"] or "MANUAL").upper()
            if src_upper == "AI" and cnt == 0:
                continue
            parent_id = c.get("parent_id")
            out.append({
                "category_id": cid,
                "name": c["name"],
                "prompt": c["prompt"],
                "prompt_en": c.get("prompt_en") or _AI_CATEGORY_EN_PROMPTS.get(c["name"]) or "",
                "source": c["source"],
                "parent_id": int(parent_id) if parent_id is not None else None,
                "parent_name": by_id[int(parent_id)]["name"] if (parent_id is not None and int(parent_id) in by_id) else None,
                "sort_order": int(c.get("sort_order") or 0),
                "children_count": len(children_by_pid.get(cid, [])),
                "count": cnt,
                "cover_path": cover_path,
            })
        result = {"categories": out, "ai_indexed": ai_indexed}
        if db_key:
            with _CATEGORIES_LIST_CACHE_LOCK:
                _CATEGORIES_LIST_CACHE[db_key] = (time.monotonic(), result)
        return result
    finally:
        conn.close()


@router.post("/api/categories/create")
def api_categories_create(payload: SmartCategoryCreatePayload):
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Nom de catégorie requis.")
    prompt = (payload.prompt or "").strip() or name
    from prompt_translator import translate_fr_to_en
    prompt_en = (payload.prompt_en or "").strip() or _AI_CATEGORY_EN_PROMPTS.get(name) or translate_fr_to_en(prompt)

    conn = get_db()
    try:
        ensure_default_smart_categories(conn)
        parent_id = int(payload.parent_id) if payload.parent_id else None
        if parent_id is not None:
            p_row = conn.execute("SELECT category_id FROM smart_categories WHERE category_id = ?", (parent_id,)).fetchone()
            if not p_row:
                raise HTTPException(status_code=404, detail="Catégorie parente introuvable.")
        try:
            cur = conn.cursor()
            cur.execute(
                "INSERT INTO smart_categories (name, prompt, prompt_en, source, parent_id, sort_order) VALUES (?, ?, ?, 'MANUAL', ?, 999)",
                (name, prompt, prompt_en, parent_id),
            )
            cid = cur.lastrowid
            conn.commit()
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Cette catégorie existe déjà.")

        # Si des empreintes CLIP existent déjà en base, associer instantanément sans ré-analyser les images
        assigned = 0
        try:
            cols = {r[1] for r in conn.execute("PRAGMA table_info(processed_files)").fetchall()}
            if "clip_embedding" in cols:
                has_emb = conn.execute("SELECT 1 FROM processed_files WHERE is_duplicate = 0 AND is_trashed = 0 AND clip_embedding IS NOT NULL LIMIT 1").fetchone()
                if has_emb:
                    db_p, _ = get_active_db_and_dest()
                    from indexeur_semantique_gps import search_photos_by_natural_text
                    from settings_manager import load_settings
                    clip_key = str(load_settings().get("clip_model", "vit-b-32")).strip().lower()
                    q_prompt = resolve_clip_category_prompt(name, prompt, clip_key, prompt_en=prompt_en)
                    min_sc = 0.22 if clip_key == "vit-b-32" else 0.19
                    matches = search_photos_by_natural_text(db_p, q_prompt, top_k=200, min_score=min_sc, already_english=(clip_key != "vit-b-32"))
                    for m in matches:
                        conn.execute(
                            "INSERT OR IGNORE INTO media_categories (source_path, category_id, assigned_by, score) VALUES (?, ?, 'AI', ?)",
                            (m["source_path"], cid, float(m.get("similarity", 0)) / 100.0),
                        )
                        assigned += 1
                    conn.commit()
        except Exception:
            pass
        return {"status": "ok", "category_id": cid, "name": name, "prompt": prompt, "prompt_en": prompt_en, "parent_id": parent_id, "assigned": assigned}
    finally:
        conn.close()
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass


@router.post("/api/categories/update")
def api_categories_update(payload: SmartCategoryUpdatePayload):
    conn = get_db()
    try:
        ensure_default_smart_categories(conn)
        row = conn.execute(
            "SELECT category_id, name, prompt, prompt_en FROM smart_categories WHERE category_id = ?",
            (payload.category_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Catégorie introuvable.")
        new_name = (payload.name if payload.name is not None else row["name"]).strip()
        if not new_name:
            raise HTTPException(status_code=400, detail="Nom de catégorie requis.")
        new_prompt = (payload.prompt if payload.prompt is not None else (row["prompt"] or new_name)).strip() or new_name
        new_prompt_en = (payload.prompt_en if payload.prompt_en is not None else (row["prompt_en"] or "")).strip()
        try:
            conn.execute(
                "UPDATE smart_categories SET name = ?, prompt = ?, prompt_en = ? WHERE category_id = ?",
                (new_name, new_prompt, new_prompt_en, payload.category_id),
            )
            conn.commit()
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Une catégorie avec ce nom existe déjà.")
        return {"status": "ok", "category_id": payload.category_id, "name": new_name, "prompt": new_prompt, "prompt_en": new_prompt_en}
    finally:
        conn.close()
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass


@router.post("/api/categories/translate")
def api_categories_translate(payload: SmartCategoryTranslatePayload):
    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Texte français requis.")
    from prompt_translator import _online_translate_fr_en, translate_fr_to_en
    en = _online_translate_fr_en(text, timeout=4.0, force=True)
    if en:
        return {"status": "ok", "fr": text, "en": en, "online": True}
    fallback = translate_fr_to_en(text)
    raise HTTPException(
        status_code=503,
        detail=f"Traduction en ligne indisponible (hors-ligne ou délai dépassé). Suggestion locale : {fallback}",
    )


@router.post("/api/categories/delete")
def api_categories_delete(payload: SmartCategoryDeletePayload):
    conn = get_db()
    try:
        child_ids = [int(r[0]) for r in conn.execute("SELECT category_id FROM smart_categories WHERE parent_id = ?", (payload.category_id,)).fetchall()]
        for tc in [payload.category_id, *child_ids]:
            conn.execute("DELETE FROM media_categories WHERE category_id = ?", (tc,))
            conn.execute("DELETE FROM smart_categories WHERE category_id = ?", (tc,))
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    return {"status": "ok"}


@router.post("/api/categories/assign")
def api_categories_assign(payload: SmartCategoryAssignPayload):
    if not payload.source_paths:
        return {"status": "ok", "updated": 0}
    conn = get_db()
    updated = 0
    try:
        cur = conn.cursor()
        if payload.action.upper() == "REMOVE":
            for sp in payload.source_paths:
                cur.execute("DELETE FROM media_categories WHERE source_path = ? AND category_id = ?", (sp, payload.category_id))
                updated += cur.rowcount
        else:
            for sp in payload.source_paths:
                cur.execute(
                    "INSERT OR REPLACE INTO media_categories (source_path, category_id, assigned_by, score) VALUES (?, ?, 'MANUAL', 1.0)",
                    (sp, payload.category_id),
                )
                updated += 1
        conn.commit()
    finally:
        conn.close()
    if updated > 0:
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass
        is_rem = payload.action.upper() == "REMOVE"
        log_library_action(
            "CATEGORY_ASSIGN",
            "Catégorie retirée" if is_rem else "Catégorie assignée",
            f"{updated} fichier(s) {'retiré(s) de' if is_rem else 'assigné(s) à'} la catégorie #{payload.category_id}",
            files=[build_file_entry(sp) for sp in payload.source_paths],
        )
    return {"status": "ok", "updated": updated}


@router.get("/api/categories/items")
def api_categories_items(category_id: int, sub_id: int | None = None):
    conn = get_db()
    try:
        ensure_default_smart_categories(conn)
        cur = conn.cursor()
        cat = cur.execute("SELECT category_id, name, prompt, source, parent_id FROM smart_categories WHERE category_id = ?", (category_id,)).fetchone()
        if not cat:
            raise HTTPException(status_code=404, detail="Catégorie introuvable.")
        tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        children = [
            dict(r) for r in cur.execute(
                "SELECT category_id, name, prompt, source, parent_id FROM smart_categories WHERE parent_id = ? ORDER BY COALESCE(sort_order, category_id) ASC, category_id ASC",
                (category_id,),
            ).fetchall()
        ]
        target_cats = [dict(cat)]
        if sub_id is not None and any(int(ch["category_id"]) == int(sub_id) for ch in children):
            target_cats = [next(ch for ch in children if int(ch["category_id"]) == int(sub_id))]
        elif sub_id is None and children:
            target_cats.extend(children)

        target_ids = [int(tc["category_id"]) for tc in target_cats]
        ph = ",".join("?" for _ in target_ids)
        heur_parts = [h for tc in target_cats for h in [_heuristic_where_for_category(tc["name"], tables)] if h]
        if not heur_parts:
            cur.execute(f"""
                SELECT pf.source_path, pf.dest_path, pf.timestamp, pf.is_favorite, pf.album_name, pf.duration_sec,
                       COALESCE(MAX(mc.assigned_by), 'AUTO') AS assigned_by
                FROM media_categories mc
                JOIN processed_files pf ON pf.source_path = mc.source_path
                WHERE mc.category_id IN ({ph})
                  AND pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                GROUP BY pf.source_path
                ORDER BY COALESCE(pf.timestamp, 0) DESC
                LIMIT 400
            """, tuple(target_ids))
        else:
            heur_sql = f" OR ({' OR '.join(heur_parts)})"
            cur.execute(f"""
                SELECT pf.source_path, pf.dest_path, pf.timestamp, pf.is_favorite, pf.album_name, pf.duration_sec,
                       COALESCE((SELECT mc.assigned_by FROM media_categories mc WHERE mc.source_path = pf.source_path AND mc.category_id IN ({ph}) LIMIT 1), 'AUTO') as assigned_by
                FROM processed_files pf
                WHERE pf.is_duplicate = 0 AND pf.is_trashed = 0 AND pf.dest_path IS NOT NULL
                  AND (EXISTS (SELECT 1 FROM media_categories mc WHERE mc.source_path = pf.source_path AND mc.category_id IN ({ph}))
                       {heur_sql})
                ORDER BY COALESCE(pf.timestamp, 0) DESC
                LIMIT 400
            """, (*target_ids, *target_ids))
        items = [dict(r) for r in cur.fetchall()]
        sub_stats = []
        if children:
            cached_cats_resp = None
            db_key = ""
            for row_db in conn.execute("PRAGMA database_list").fetchall():
                if row_db[1] == "main":
                    db_key = str(row_db[2] or "")
                    break
            if db_key:
                with _CATEGORIES_LIST_CACHE_LOCK:
                    cached = _CATEGORIES_LIST_CACHE.get(db_key)
                    if cached and (time.monotonic() - cached[0]) < 60.0:
                        cached_cats_resp = cached[1]
            if cached_cats_resp is None:
                cached_cats_resp = api_categories_list()
            count_by_cid = {int(c["category_id"]): int(c.get("count") or 0) for c in (cached_cats_resp.get("categories") or [])}
            for ch in children:
                chid = int(ch["category_id"])
                sub_stats.append({**ch, "count": count_by_cid.get(chid, 0)})
        return {"category": dict(cat), "subcategories": sub_stats, "active_sub_id": sub_id, "items": items, "total": len(items)}
    finally:
        conn.close()


def resolve_clip_category_prompt(name: str, fr_prompt: str, clip_key: str | None = None, prompt_en: str | None = None) -> str:
    """Retourne le prompt adapté au modèle CLIP actif (FR pour vit-b-32 multilingue, EN sinon)."""
    key = (clip_key or "vit-b-32").strip().lower()
    if key == "vit-b-32":
        return fr_prompt or name
    if prompt_en and prompt_en.strip():
        return prompt_en.strip()
    if name in _AI_CATEGORY_EN_PROMPTS:
        return _AI_CATEGORY_EN_PROMPTS[name]
    from prompt_translator import translate_fr_to_en
    return translate_fr_to_en(fr_prompt or name)


@router.post("/api/categories/analyze")
def api_categories_analyze(db_path: Path | None = None):
    if db_path is not None:
        db_p = Path(db_path)
        def _open_conn():
            c = sqlite3.connect(db_p, timeout=30.0)
            c.row_factory = sqlite3.Row
            c.execute("PRAGMA foreign_keys=ON;")
            c.execute("PRAGMA busy_timeout=30000;")
            return c
    else:
        db_p, _ = get_active_db_and_dest()
        _open_conn = get_db

    conn = _open_conn()
    try:
        ensure_default_smart_categories(conn)
        cur = conn.cursor()
        cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()}
        if "clip_embedding" not in cols:
            return {"status": "no_embeddings", "assigned": 0}
        total_emb = int(cur.execute("SELECT COUNT(*) FROM processed_files WHERE is_duplicate = 0 AND is_trashed = 0 AND clip_embedding IS NOT NULL").fetchone()[0] or 0)
        if total_emb == 0:
            return {"status": "no_embeddings", "assigned": 0}
        existing_cats = [dict(r) for r in cur.execute("SELECT category_id, name, prompt, prompt_en, source FROM smart_categories").fetchall()]
    finally:
        conn.close()

    from indexeur_semantique_gps import search_photos_by_natural_text
    clip_key = str(load_settings().get("clip_model", "vit-b-32")).strip().lower()
    min_existing_score = 0.22 if clip_key == "vit-b-32" else 0.19
    min_catalog_score = 0.23 if clip_key == "vit-b-32" else 0.20

    # Exécute les recherches vectorielles hors transaction d'écriture SQLite
    seen_names: set[str] = set()
    existing_updates: list[tuple[str, int]] = []
    existing_links: list[tuple[str, int, float]] = []
    for c in existing_cats:
        seen_names.add(c["name"].lower())
        q_prompt = resolve_clip_category_prompt(c["name"], c["prompt"] or c["name"], clip_key, prompt_en=c.get("prompt_en"))
        if clip_key != "vit-b-32" and not c.get("prompt_en"):
            existing_updates.append((q_prompt, c["category_id"]))
        matches = search_photos_by_natural_text(db_p, q_prompt, top_k=200, min_score=min_existing_score, already_english=(clip_key != "vit-b-32"))
        for m in matches:
            existing_links.append((m["source_path"], c["category_id"], float(m.get("similarity", 0)) / 100.0))

    catalog_matches: list[tuple[str, str, str | None, list[dict]]] = []
    for c_name, c_prompt in _AI_CATEGORY_CATALOG:
        if c_name.lower() in seen_names:
            continue
        q_prompt = resolve_clip_category_prompt(c_name, c_prompt, clip_key)
        matches = search_photos_by_natural_text(db_p, q_prompt, top_k=200, min_score=min_catalog_score, already_english=(clip_key != "vit-b-32"))
        if matches:
            catalog_matches.append((c_name, c_prompt, _AI_CATEGORY_EN_PROMPTS.get(c_name), matches))

    assigned = 0
    conn = _open_conn()
    try:
        cur = conn.cursor()
        cur.execute("DELETE FROM media_categories WHERE assigned_by = 'AI'")
        if existing_updates:
            cur.executemany("UPDATE smart_categories SET prompt_en = ? WHERE category_id = ?", existing_updates)
        if existing_links:
            cur.executemany(
                "INSERT OR IGNORE INTO media_categories (source_path, category_id, assigned_by, score) VALUES (?, ?, 'AI', ?)",
                existing_links,
            )
            assigned += cur.rowcount

        for c_name, c_prompt, en_val, matches in catalog_matches:
            cur.execute(
                "INSERT OR IGNORE INTO smart_categories (name, prompt, prompt_en, source) VALUES (?, ?, ?, 'AI')",
                (c_name, c_prompt, en_val),
            )
            row = cur.execute("SELECT category_id FROM smart_categories WHERE name = ?", (c_name,)).fetchone()
            if not row:
                continue
            cid = row["category_id"]
            cur.executemany(
                "INSERT OR IGNORE INTO media_categories (source_path, category_id, assigned_by, score) VALUES (?, ?, 'AI', ?)",
                [(m["source_path"], cid, float(m.get("similarity", 0)) / 100.0) for m in matches],
            )
            assigned += cur.rowcount

        cur.execute("""
            DELETE FROM smart_categories
            WHERE source = 'AI'
              AND NOT EXISTS (SELECT 1 FROM media_categories mc WHERE mc.category_id = smart_categories.category_id)
        """)
        conn.commit()
    finally:
        conn.close()
    return {"status": "ok", "assigned": assigned}


_GALLERY_COUNT_CACHE: dict[tuple, tuple[int, float]] = {}
_GALLERY_COUNT_LOCK = threading.Lock()


@router.get("/api/gallery/items")
def api_gallery_items(
    year: str = "", month: str = "", album: str = "",
    favorites_only: bool = False, no_faces_only: bool = False,
    media_type: str = "", ext_filter: str = "",
    date_from: str = "", date_to: str = "", periods: str = "",
    group_id: int | None = None,
    sort_by: str = "date", sort_order: str = "desc",
    page: int = 1, limit: int = 60, skip_to: int = -1
):
    page = max(1, int(page or 1))
    limit = max(1, min(500, int(limit or 60)))
    conn = get_db()
    try:
        if "ANIMATED" in str(media_type or "").upper():
            _ensure_animated_flags(conn)
        cur = conn.cursor()
        offset = skip_to if skip_to >= 0 else (page - 1) * limit
        where_sql, params = _build_gallery_where(
            year=year, month=month, album=album,
            favorites_only=favorites_only, no_faces_only=no_faces_only,
            media_type=media_type, ext_filter=ext_filter, require_timestamp=False,
            date_from=date_from, date_to=date_to, periods=periods
        )
        if group_id is not None:
            where_sql = f"{where_sql} AND pf.source_path IN (SELECT item_key FROM custom_group_items WHERE group_id = ?)"
            params.append(group_id)

        direction = "ASC" if sort_order.lower() == "asc" else "DESC"
        join_custom_sql = ""
        join_custom_params: list = []
        if sort_by == "custom" and (album or "").strip():
            join_custom_sql = "LEFT JOIN albums al_cust ON al_cust.full_path = ? LEFT JOIN album_items ai_cust ON ai_cust.album_id = al_cust.album_id AND ai_cust.source_path = pf.source_path"
            join_custom_params.append((album or "").strip())
            order_sql = f"COALESCE(ai_cust.sort_index, 999999999) {direction}, pf.timestamp DESC"
        elif sort_by == "name":
            missing_fn = cur.execute(
                "SELECT rowid, dest_path FROM processed_files WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL AND (file_name IS NULL OR file_name = '')"
            ).fetchall()
            if missing_fn:
                cur.executemany(
                    "UPDATE processed_files SET file_name = ? WHERE rowid = ?",
                    [(Path(r["dest_path"]).name.lower(), r["rowid"]) for r in missing_fn],
                )
                conn.commit()
            order_sql = f"pf.file_name {direction}, LOWER(pf.dest_path) {direction}"
        elif sort_by == "modified":
            order_sql = f"COALESCE(pf.modified_at, CAST(strftime('%s', pf.processed_at) AS INTEGER), pf.timestamp, 0) {direction}, pf.rowid {direction}"
        elif sort_by == "added":
            order_sql = f"COALESCE(pf.processed_at, '') {direction}, pf.rowid {direction}"
        else:
            order_sql = f"pf.timestamp {direction}"

        db_p, _ = get_active_db_and_dest()
        count_key = (str(db_p), where_sql, tuple(params))
        now_ts = time.monotonic()
        total = None
        if page > 1 and skip_to < 0:
            with _GALLERY_COUNT_LOCK:
                cached = _GALLERY_COUNT_CACHE.get(count_key)
                if cached and (now_ts - cached[1]) < 15.0:
                    total = cached[0]
        if total is None:
            cur.execute(f"SELECT COUNT(*) FROM processed_files pf WHERE {where_sql}", params)
            total = cur.fetchone()[0]
            with _GALLERY_COUNT_LOCK:
                if len(_GALLERY_COUNT_CACHE) >= 128:
                    _GALLERY_COUNT_CACHE.clear()
                _GALLERY_COUNT_CACHE[count_key] = (total, now_ts)

        cur.execute(f"""
            SELECT pf.source_path, pf.dest_path, pf.timestamp, pf.processed_at,
                   COALESCE(pf.modified_at, CAST(strftime('%s', pf.processed_at) AS INTEGER), pf.timestamp, 0) as modified_ts,
                   pf.is_favorite, pf.album_name, pf.file_size, pf.width, pf.height, pf.duration_sec,
                   COALESCE(pf.is_animated, 0) as is_animated
            FROM processed_files pf
            {join_custom_sql}
            WHERE {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
        """, [*join_custom_params, *params, limit, offset])

        items = [dict(r) for r in cur.fetchall()]
        if items:
            dest_list = list({it["dest_path"] for it in items if it.get("dest_path")})
            faces_map: dict[str, tuple[str | None, int]] = {}
            if dest_list:
                placeholders = ",".join("?" for _ in dest_list)
                cur.execute(f"""
                    SELECT f.dest_path,
                           GROUP_CONCAT(COALESCE(p.name, 'Inconnu'), ', ') AS detected_people,
                           COUNT(*) AS face_count
                    FROM faces f
                    LEFT JOIN persons p ON f.person_id = p.person_id
                    WHERE f.dest_path IN ({placeholders})
                    GROUP BY f.dest_path
                """, dest_list)
                for fr in cur.fetchall():
                    faces_map[fr["dest_path"]] = (fr["detected_people"], int(fr["face_count"] or 0))
            for it in items:
                dp = it.get("dest_path") or ""
                people_str, f_cnt = faces_map.get(dp, (None, 0))
                it["detected_people"] = people_str
                it["face_count"] = f_cnt
        return {"items": items, "total": total, "page": page, "total_pages": max(1, (total + limit - 1) // limit)}
    finally:
        conn.close()


def _unique_dest_in_dir(target_dir: Path, filename: str) -> Path:
    cand = target_dir / filename
    if not cand.exists():
        return cand
    p = Path(filename)
    idx = 1
    while cand.exists():
        cand = target_dir / f"{p.stem}_{idx}{p.suffix}"
        idx += 1
    return cand


def _delete_media_related_rows(
    cur: sqlite3.Cursor,
    source_paths: list[str],
    dest_paths: list[str] | None = None,
) -> None:
    clean_srcs = [s for s in source_paths if s]
    if not clean_srcs:
        return
    affected_pids: set[int] = set()
    for i in range(0, len(clean_srcs), 900):
        chunk = clean_srcs[i:i + 900]
        ph = ",".join("?" for _ in chunk)
        for r in cur.execute(f"SELECT DISTINCT person_id FROM faces WHERE source_path IN ({ph}) AND person_id IS NOT NULL", chunk).fetchall():
            affected_pids.add(int(r[0]))
        cur.execute(f"DELETE FROM faces WHERE source_path IN ({ph})", chunk)
        cur.execute(f"DELETE FROM ocr_results WHERE source_path IN ({ph})", chunk)
        try:
            cur.execute(f"DELETE FROM ocr_fts WHERE source_path IN ({ph})", chunk)
        except sqlite3.OperationalError:
            pass
        cur.execute(f"DELETE FROM media_categories WHERE source_path IN ({ph})", chunk)
        cur.execute(f"DELETE FROM custom_group_items WHERE item_key IN ({ph})", chunk)
        try:
            cur.execute(f"DELETE FROM album_items WHERE source_path IN ({ph})", chunk)
        except sqlite3.OperationalError:
            pass
        cur.execute(f"DELETE FROM processed_files WHERE source_path IN ({ph})", chunk)
    clean_corr = list(dict.fromkeys([*clean_srcs, *[d for d in (dest_paths or []) if d]]))
    for i in range(0, len(clean_corr), 900):
        chunk = clean_corr[i:i + 900]
        ph = ",".join("?" for _ in chunk)
        try:
            cur.execute(f"DELETE FROM corrupted_files WHERE path IN ({ph})", chunk)
        except sqlite3.OperationalError:
            pass
    for pid in affected_pids:
        cnt = int(cur.execute("SELECT COUNT(*) FROM faces WHERE person_id = ?", (pid,)).fetchone()[0] or 0)
        if cnt <= 0:
            cur.execute("DELETE FROM persons WHERE person_id = ?", (pid,))
        else:
            cur.execute("UPDATE persons SET face_count = ? WHERE person_id = ?", (cnt, pid))


@router.post("/api/media/toggle_favorite")
def api_toggle_favorite(payload: ToggleFavoritePayload):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT dest_path, is_favorite FROM processed_files WHERE source_path = ?", (payload.source_path,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(404, "Média introuvable")
        new_fav = 0 if row["is_favorite"] else 1
        dest_path = Path(row["dest_path"] or "")
        _, active_dest = get_active_db_and_dest()
        fav_dir = active_dest / "Favoris"

        if new_fav == 1 and row["dest_path"] and dest_path.exists():
            _safe_link_media(dest_path, fav_dir)
        elif new_fav == 0:
            _unlink_matching_hardlink(fav_dir, dest_path)

        cur.execute("UPDATE processed_files SET is_favorite = ? WHERE source_path = ?", (new_fav, payload.source_path))
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "FAVORITE",
        "Favori ajouté" if new_fav == 1 else "Retiré des favoris",
        f"{dest_path.name} {'ajouté aux favoris' if new_fav == 1 else 'retiré des favoris'}",
        files=[build_file_entry(str(dest_path))],
    )
    return {"status": "updated", "is_favorite": new_fav}


@router.post("/api/gallery/batch_action")
def api_gallery_batch_action(payload: GalleryBatchActionPayload):
    act_upper = (payload.action or "").strip().upper()
    if act_upper == "TRASH":
        return api_trash_action(TrashActionPayload(source_paths=payload.source_paths, action="MOVE_TO_TRASH"))
    if act_upper not in {"FAVORITE_ADD", "FAVORITE_REMOVE", "ALBUM_ADD", "ALBUM_REMOVE", "ALBUM_SET_PRIMARY"}:
        raise HTTPException(400, f"Action batch inconnue : {payload.action}")
    if not payload.source_paths:
        return {"status": "ok"}
    conn = get_db()
    try:
        cur = conn.cursor()
        _, active_dest = get_active_db_and_dest()
        rows = []
        for i in range(0, len(payload.source_paths), 900):
            chunk = payload.source_paths[i:i + 900]
            ph = ",".join("?" for _ in chunk)
            rows.extend(cur.execute(
                f"SELECT source_path, dest_path, is_favorite, album_name FROM processed_files WHERE source_path IN ({ph})",
                chunk,
            ).fetchall())

        raw_target_album = (payload.album_name or "").strip()
        target_album = ""
        target_alb_dir: Path | None = None
        if raw_target_album and act_upper in ("ALBUM_ADD", "ALBUM_REMOVE", "ALBUM_SET_PRIMARY"):
            safe_segs = [_sanitize_album_segment(s) for s in raw_target_album.replace("\\", "/").split("/") if s.strip()]
            if not safe_segs or any(not s for s in safe_segs):
                raise HTTPException(400, "Nom d'album invalide.")
            target_album = "/".join(safe_segs)
            if act_upper in ("ALBUM_ADD", "ALBUM_REMOVE"):
                target_alb_dir = _resolve_album_dir_safe(active_dest, target_album)

        if act_upper == "ALBUM_ADD" and target_album:
            _ensure_album_path(cur, target_album, active_dest)

        fav_dir = active_dest / "Favoris"
        if act_upper == "FAVORITE_ADD":
            fav_dir.mkdir(parents=True, exist_ok=True)

        for r in rows:
            src = r["source_path"]
            dest_str = r["dest_path"] or ""
            dest_p = Path(dest_str) if dest_str else None
            fav = r["is_favorite"] or 0
            albums = [a.strip() for a in (r["album_name"] or "").split(",") if a.strip()]
            if act_upper == "FAVORITE_ADD":
                fav = 1
                _safe_link_media(dest_p, fav_dir)
            elif act_upper == "FAVORITE_REMOVE":
                fav = 0
                _unlink_matching_hardlink(fav_dir, dest_p)
            elif act_upper == "ALBUM_ADD" and target_album and target_alb_dir is not None:
                if target_album not in albums:
                    albums.append(target_album)
                _safe_link_media(dest_p, target_alb_dir)
            elif act_upper == "ALBUM_REMOVE":
                if target_album and target_alb_dir is not None:
                    albums = [a for a in albums if a != target_album]
                    _unlink_matching_hardlink(target_alb_dir, dest_p)
                    cur.execute(
                        "UPDATE albums SET cover_path = NULL WHERE full_path = ? AND cover_path = ?",
                        (target_album, r["dest_path"]),
                    )
                else:
                    if dest_p:
                        for alb_item in albums:
                            try:
                                _unlink_matching_hardlink(_resolve_album_dir_safe(active_dest, alb_item), dest_p)
                            except HTTPException:
                                pass
                    albums = []
            elif act_upper == "ALBUM_SET_PRIMARY" and target_album:
                if target_album in albums:
                    albums = [target_album] + [a for a in albums if a != target_album]
            cur.execute("UPDATE processed_files SET is_favorite = ?, album_name = ? WHERE source_path = ?", (fav, ", ".join(albums) if albums else None, src))

        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    if rows:
        affected = [build_file_entry(r["dest_path"], target_album) for r in rows]
        n = len(affected)
        act_u = payload.action.upper()
        if act_u == "FAVORITE_ADD":
            log_library_action("FAVORITE", "Mise en favoris", f"{n} fichier(s) ajouté(s) aux favoris", files=affected)
        elif act_u == "FAVORITE_REMOVE":
            log_library_action("FAVORITE", "Retrait des favoris", f"{n} fichier(s) retiré(s) des favoris", files=affected)
        elif act_u == "ALBUM_ADD" and target_album:
            log_library_action("ALBUM_ADD", "Mise en album", f"{n} fichier(s) ajouté(s) à « {target_album} »", files=affected)
        elif act_u == "ALBUM_REMOVE":
            lbl = f"« {target_album} »" if target_album else "tous les albums"
            log_library_action("ALBUM_REMOVE", "Retrait d'album", f"{n} fichier(s) retiré(s) de {lbl}", files=affected)
        elif act_u == "ALBUM_SET_PRIMARY" and target_album:
            log_library_action("ALBUM_UPDATE", "Album principal défini", f"{n} fichier(s) → « {target_album} »", files=affected)
    return {"status": "ok"}


@router.post("/api/gallery/batch_download")
def api_gallery_batch_download(payload: GalleryBatchDownloadPayload):
    """Télécharge un média unique directement ou une archive ZIP pour plusieurs médias sélectionnés."""
    if not payload.source_paths:
        raise HTTPException(status_code=400, detail="Aucun média sélectionné.")

    conn = get_db()
    try:
        rows = []
        for i in range(0, len(payload.source_paths), 900):
            chunk = payload.source_paths[i:i + 900]
            ph = ",".join("?" for _ in chunk)
            rows.extend(conn.execute(
                f"SELECT source_path, dest_path FROM processed_files WHERE source_path IN ({ph})",
                chunk,
            ).fetchall())
    finally:
        conn.close()

    by_src = {r["source_path"]: r["dest_path"] for r in rows}
    files: list[Path] = []
    seen_real: set[Path] = set()
    for src in payload.source_paths:
        raw_dest = by_src.get(src) or src
        actual = resolve_actual_path(raw_dest, restrict_to_library=True)
        if actual and actual.is_file() and actual not in seen_real:
            seen_real.add(actual)
            files.append(actual)

    if not files:
        raise HTTPException(status_code=404, detail="Fichier(s) introuvable(s).")

    log_library_action(
        "MEDIA_DOWNLOAD",
        "Fichiers téléchargés" if len(files) > 1 else "Fichier téléchargé",
        f"{len(files)} fichier(s) téléchargé(s)" + (" (archive ZIP)" if len(files) > 1 else f" ({files[0].name})"),
        files=[build_file_entry(str(f)) for f in files],
    )

    if len(files) == 1:
        return FileResponse(files[0], filename=files[0].name)

    tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    tmp_path = Path(tmp.name)
    tmp.close()

    used_names: dict[str, int] = {}
    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for file_path in files:
            arcname = file_path.name
            if arcname in used_names:
                used_names[arcname] += 1
                arcname = f"{file_path.stem} ({used_names[arcname]}){file_path.suffix}"
            else:
                used_names[arcname] = 0
            zf.write(file_path, arcname=arcname)

    return FileResponse(
        tmp_path,
        media_type="application/zip",
        filename="phototo_selection.zip",
        background=BackgroundTask(os.unlink, str(tmp_path)),
    )


def _strip_blob_fields(row) -> dict:
    return {k: v for k, v in dict(row).items() if not isinstance(v, (bytes, bytearray, memoryview))}


def _hydrate_missing_dimensions(conn: sqlite3.Connection, items: list[dict], max_probe: int = 16) -> None:
    """Complète width/height/file_size manquants (ex. vidéos) depuis le fichier et persiste en DB."""
    updates: list[tuple[int, int, int, str]] = []
    probed = 0
    for item in items:
        if not item:
            continue
        w = int(item.get("width") or 0)
        h = int(item.get("height") or 0)
        sz = int(item.get("file_size") or 0)
        if w > 0 and h > 0 and sz > 0:
            continue
        dest_p = item.get("dest_path")
        if not dest_p:
            continue
        with _UNPROBABLE_DIM_LOCK:
            if dest_p in _UNPROBABLE_DIM_PATHS:
                continue
        if probed >= max_probe:
            break
        actual_p = resolve_actual_path(dest_p, restrict_to_library=True)
        if not actual_p or not actual_p.exists():
            with _UNPROBABLE_DIM_LOCK:
                if len(_UNPROBABLE_DIM_PATHS) > 4000:
                    _UNPROBABLE_DIM_PATHS.clear()
                _UNPROBABLE_DIM_PATHS.add(dest_p)
            continue
        probed += 1
        if sz <= 0:
            try:
                sz = int(actual_p.stat().st_size)
                item["file_size"] = sz
            except Exception:
                pass
        if w <= 0 or h <= 0:
            pw, ph = probe_media_dimensions(actual_p)
            if pw > 0 and ph > 0:
                w, h = pw, ph
                item["width"] = w
                item["height"] = h
            else:
                with _UNPROBABLE_DIM_LOCK:
                    if len(_UNPROBABLE_DIM_PATHS) > 4000:
                        _UNPROBABLE_DIM_PATHS.clear()
                    _UNPROBABLE_DIM_PATHS.add(dest_p)
        if item.get("source_path") and ((w > 0 and h > 0) or sz > 0):
            updates.append((w, h, sz, item["source_path"]))
    if updates:
        try:
            conn.executemany(
                "UPDATE processed_files SET "
                "width = CASE WHEN ? > 0 THEN ? ELSE width END, "
                "height = CASE WHEN ? > 0 THEN ? ELSE height END, "
                "file_size = CASE WHEN ? > 0 THEN ? ELSE file_size END "
                "WHERE source_path = ?",
                [(w, w, h, h, sz, sz, sp) for (w, h, sz, sp) in updates],
            )
            conn.commit()
        except Exception:
            pass


@router.get("/api/media/duplicates")
def api_get_media_duplicates(source_path: str):
    """Retourne uniquement les doublons propres au média demandé (ou [] s'il n'en a pas)."""
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM processed_files WHERE source_path = ? AND is_trashed = 0", (source_path,))
        row = cur.fetchone()
        if not row:
            return {"items": []}

        cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
        row_dict = dict(row)
        items: list[dict] = []
        b3 = row_dict.get("blake3_hash")
        if b3:
            cur.execute("SELECT * FROM processed_files WHERE blake3_hash = ? AND is_trashed = 0", (b3,))
            items = [_strip_blob_fields(r) for r in cur.fetchall()]
        else:
            root_src = row_dict.get("duplicate_of") or source_path
            cur.execute(
                "SELECT * FROM processed_files WHERE is_trashed = 0 AND (source_path = ? OR duplicate_of = ?)",
                (root_src, root_src),
            )
            items = [_strip_blob_fields(r) for r in cur.fetchall()]
            if len(items) < 2 and "master_path" in cols:
                root_dest = row_dict.get("master_path") or row_dict.get("dest_path")
                if root_dest:
                    cur.execute(
                        "SELECT * FROM processed_files WHERE is_trashed = 0 AND (dest_path = ? OR master_path = ?)",
                        (root_dest, root_dest),
                    )
                    items = [_strip_blob_fields(r) for r in cur.fetchall()]
        if len(items) >= 2:
            _hydrate_missing_dimensions(conn, items)
        return {"items": items if len(items) >= 2 else []}
    finally:
        conn.close()


@router.get("/api/duplicates")
def api_get_duplicates():
    conn = get_db()
    try:
        groups = dedup.find_exact_duplicate_groups(conn, limit_groups=200)
        if groups:
            all_items = [it for g in groups for it in (g["master"], *g["duplicates"])]
            _hydrate_missing_dimensions(conn, all_items)
        return {"groups": groups}
    finally:
        conn.close()


def _single_priority_sort_key(item: dict, prio: str) -> int:
    if prio == "NEWEST":
        return -(int(item.get("timestamp") or 0))
    if prio == "OLDEST":
        ts = item.get("timestamp")
        return int(ts) if ts else 9999999999
    if prio == "LARGEST":
        return -(int(item.get("file_size") or 0))
    return -(int(item.get("width") or 0) * int(item.get("height") or 0))


def _sort_group_by_priority(group: list[dict], priority: str | list[str] = "BEST_QUALITY") -> list[dict]:
    """Trie un groupe selon une chaîne de priorités (puis taille décroissante en dernier recours)."""
    prio_list = [p for p in (priority if isinstance(priority, list) else [priority]) if p] or ["BEST_QUALITY"]
    return sorted(
        group,
        key=lambda x: (*(_single_priority_sort_key(x, p) for p in prio_list), -(int(x.get("file_size") or 0))),
    )


def _exact_match_key(item: dict) -> tuple[int, int, int, int]:
    return (
        int(item.get("timestamp") or item.get("modified_at") or 0),
        int(item.get("width") or 0),
        int(item.get("height") or 0),
        int(item.get("file_size") or 0),
    )


def _expand_groups_for_resolution(groups: list[list[dict]], exact_only: bool = False) -> list[list[dict]]:
    if not exact_only:
        return [g for g in groups if len(g) >= 2]
    exact_groups: list[list[dict]] = []
    for grp in groups:
        if len(grp) < 2:
            continue
        buckets: dict[tuple[int, int, int, int], list[dict]] = {}
        for item in grp:
            buckets.setdefault(_exact_match_key(item), []).append(item)
        for sub in buckets.values():
            if len(sub) >= 2:
                exact_groups.append(sub)
    return exact_groups


def _safe_move_file(src: Path, dst: Path) -> None:
    """Déplace un fichier de façon atomique (os.replace sur même volume, sinon copie temporaire + os.replace)."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.replace(str(src), str(dst))
    except OSError:
        tmp_dst = dst.with_name(f".{dst.stem}.{threading.get_ident()}.movetmp{dst.suffix}")
        try:
            shutil.copy2(str(src), str(tmp_dst))
            os.replace(str(tmp_dst), str(dst))
            try:
                src.unlink()
            except OSError:
                pass
        except Exception:
            try:
                tmp_dst.unlink(missing_ok=True)
            except OSError:
                pass
            raise


def _resolve_grouped_media(conn, groups: list[list[dict]], payload: AutoResolveDuplicatesPayload, active_dest: Path, action_code: str, log_title: str) -> int:
    cur = conn.cursor()
    trash_dir = get_library_tech_dir(active_dest, "corbeille")
    trash_dir.mkdir(parents=True, exist_ok=True)
    now_ts = int(time.time())
    resolved_count = 0
    prio_chain = [p for p in (payload.priorities or []) if p] or [payload.priority]
    target_groups = _expand_groups_for_resolution(groups, exact_only=bool(payload.exact_only))

    for raw_group in target_groups:
        if len(raw_group) < 2:
            continue
        ordered = _sort_group_by_priority(raw_group, prio_chain)
        winner = ordered[0]
        losers = ordered[1:]

        if payload.update_albums:
            albums = set(a.strip() for a in (winner.get("album_name") or "").split(",") if a.strip())
            for l in losers:
                for a in (l.get("album_name") or "").split(","):
                    if a.strip():
                        albums.add(a.strip())
            if albums:
                cur.execute("UPDATE processed_files SET album_name = ? WHERE source_path = ?", (", ".join(sorted(albums)), winner["source_path"]))

        for l in losers:
            resolved_count += 1
            raw_lp = l.get("dest_path") or ""
            if payload.move_to_trash:
                lp = Path(raw_lp) if raw_lp else None
                new_dest_str = raw_lp
                if lp and lp.exists():
                    _cleanup_media_hardlinks(active_dest, lp, l.get("album_name"))
                    target_t = _unique_dest_in_dir(trash_dir, lp.name) if lp.parent.resolve() != trash_dir.resolve() else lp
                    if lp.resolve() != target_t.resolve():
                        _safe_move_file(lp, target_t)
                        try:
                            from media_thumbnails import transfer_thumbnail_cache
                            transfer_thumbnail_cache(lp, target_t, active_dest)
                        except Exception:
                            pass
                    new_dest_str = str(target_t)
                cur.execute(
                    "UPDATE processed_files SET is_trashed=1, is_duplicate=0, status='trashed', trashed_at=?, dest_path=? WHERE source_path=?",
                    (now_ts, new_dest_str or None, l["source_path"]),
                )
                if new_dest_str and new_dest_str != raw_lp:
                    cur.execute("UPDATE faces SET dest_path = ? WHERE source_path = ?", (new_dest_str, l["source_path"]))
                    try:
                        cur.execute("UPDATE ocr_results SET dest_path = ? WHERE source_path = ?", (new_dest_str, l["source_path"]))
                        cur.execute("UPDATE ocr_fts SET dest_path = ? WHERE source_path = ?", (new_dest_str, l["source_path"]))
                    except Exception:
                        pass
            else:
                cur.execute(
                    "UPDATE processed_files SET is_duplicate=1, duplicate_of=? WHERE source_path=?",
                    (winner["source_path"], l["source_path"]),
                )

    conn.commit()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    if resolved_count > 0:
        log_library_action(
            action_code,
            log_title,
            f"{resolved_count} élément(s) {'déplacé(s) vers la corbeille' if payload.move_to_trash else 'marqué(s) comme doublon(s)'}",
            total_items=resolved_count,
            success_count=resolved_count,
        )
    return resolved_count


@router.post("/api/duplicates/auto_resolve")
def api_auto_resolve_duplicates(payload: AutoResolveDuplicatesPayload):
    conn = get_db()
    try:
        cur = conn.cursor()
        _, active_dest = get_active_db_and_dest()

        if payload.mode == "KEEP_BOTH":
            cur.execute("UPDATE processed_files SET is_duplicate = 0, duplicate_of = NULL WHERE is_duplicate = 1")
            conn.commit()
            try:
                from database import invalidate_library_query_caches
                invalidate_library_query_caches()
            except Exception:
                pass
            return {"status": "kept_both", "resolved_count": 0}

        cur.execute("""
            SELECT blake3_hash FROM processed_files
            WHERE is_trashed = 0 AND blake3_hash IS NOT NULL
            GROUP BY blake3_hash HAVING COUNT(*) > 1
        """)
        hashes = [r[0] for r in cur.fetchall()]
        pf_cols = ", ".join(
            r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()
            if r[1] != "clip_embedding"
        )
        groups_by_hash: dict[str, list[dict]] = {}
        for i in range(0, len(hashes), 400):
            chunk = hashes[i : i + 400]
            ph = ",".join("?" for _ in chunk)
            cur.execute(
                f"SELECT {pf_cols} FROM processed_files WHERE is_trashed = 0 AND blake3_hash IN ({ph})",
                tuple(chunk),
            )
            for row in cur.fetchall():
                d = dict(row)
                groups_by_hash.setdefault(d.get("blake3_hash") or "", []).append(d)
        groups = [grp for grp in groups_by_hash.values() if len(grp) >= 2]

        if groups:
            _hydrate_missing_dimensions(conn, [it for grp in groups for it in grp])
        resolved_count = _resolve_grouped_media(conn, groups, payload, active_dest, "DEDUP_RESOLVE", "Doublons résolus")
        return {"status": "resolved", "resolved_count": resolved_count}
    finally:
        conn.close()


def _compute_similar_groups(conn, max_dist: int = 8, limit_groups: int = 120) -> list[list[dict]]:
    groups = sim_ai.find_similar_groups(conn, max_dist=max_dist, limit_groups=limit_groups)
    if groups:
        _hydrate_missing_dimensions(conn, [it for grp in groups for it in grp])
    return groups


@router.get("/api/similar/groups")
def api_get_similar_groups(max_dist: int = 8):
    conn = get_db()
    try:
        groups = _compute_similar_groups(conn, max_dist=max_dist, limit_groups=60)
        return {"groups": groups}
    finally:
        conn.close()


@router.post("/api/similar/auto_resolve")
def api_auto_resolve_similar(payload: AutoResolveDuplicatesPayload, max_dist: int = 8):
    if payload.mode == "KEEP_BOTH":
        return {"status": "kept_both", "resolved_count": 0}
    conn = get_db()
    try:
        _, active_dest = get_active_db_and_dest()
        groups = _compute_similar_groups(conn, max_dist=max_dist, limit_groups=150)
        resolved_count = _resolve_grouped_media(conn, groups, payload, active_dest, "SIMILAR_RESOLVE", "Similaires résolus")
        return {"status": "resolved", "resolved_count": resolved_count}
    finally:
        conn.close()


def _unlink_files_and_cache(active_dest: Path, files_to_unlink: list[tuple[Path, str | None]]) -> None:
    if not files_to_unlink:
        return

    def _do_cleanup():
        from media_thumbnails import cleanup_media_cache_files
        cache_targets: list[Path] = []
        for dp, alb_nm in files_to_unlink:
            _cleanup_media_hardlinks(active_dest, dp, alb_nm)
            cache_targets.append(dp)
        cleanup_media_cache_files(active_dest, cache_targets)
        for dp, _ in files_to_unlink:
            try:
                dp.unlink(missing_ok=True)
            except OSError:
                pass

    if len(files_to_unlink) > 50:
        threading.Thread(target=_do_cleanup, daemon=True).start()
    else:
        _do_cleanup()


def _restore_media_hardlinks(active_dest: Path, dest_p: Path, is_favorite: int, album_name: str | None) -> None:
    if not dest_p or not dest_p.exists():
        return
    if is_favorite:
        _safe_link_media(dest_p, active_dest / "Favoris")
    for raw_alb in str(album_name or "").split(","):
        clean_alb = raw_alb.strip()
        if not clean_alb:
            continue
        try:
            _safe_link_media(dest_p, _resolve_album_dir_safe(active_dest, clean_alb))
        except HTTPException:
            pass


def _purge_expired_trash(conn: sqlite3.Connection):
    cur = conn.cursor()
    cur.execute("SELECT value FROM app_settings WHERE key = 'trash_retention_days'")
    row = cur.fetchone()
    days = int(row["value"]) if row else 30
    if days <= 0:
        return
    cutoff = int(time.time()) - (days * 86400)
    if not cur.execute(
        "SELECT 1 FROM processed_files WHERE is_trashed = 1 AND trashed_at IS NOT NULL AND trashed_at < ? LIMIT 1",
        (cutoff,),
    ).fetchone():
        return
    cur.execute("SELECT source_path, dest_path, album_name FROM processed_files WHERE is_trashed = 1 AND trashed_at IS NOT NULL AND trashed_at < ?", (cutoff,))
    expired_rows = cur.fetchall()
    expired_srcs = [r["source_path"] for r in expired_rows]
    expired_dests = [r["dest_path"] for r in expired_rows if r["dest_path"]]
    files_to_unlink = [(Path(r["dest_path"]), r["album_name"]) for r in expired_rows if r["dest_path"]]
    if expired_srcs:
        _delete_media_related_rows(cur, expired_srcs, dest_paths=expired_dests)
    conn.commit()
    _, active_dest = get_active_db_and_dest()
    _unlink_files_and_cache(active_dest, files_to_unlink)
    if expired_srcs:
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass


@router.get("/api/trash/items")
def api_get_trash_items(
    sort_by: str = "trashed_at",
    sort_order: str = "desc",
    limit: int = 0,
    offset: int = 0,
):
    conn = get_db()
    try:
        db_file = ""
        for row_db in conn.execute("PRAGMA database_list").fetchall():
            if row_db[1] == "main":
                db_file = str(row_db[2] or "")
                break
        purge_key = os.path.normcase(os.path.abspath(db_file)) if db_file else ":memory:"
        now_mono = time.monotonic()
        with _TRASH_PURGE_LOCK:
            last_ts = _TRASH_PURGE_LAST_TS.get(purge_key, 0.0)
            should_purge = (now_mono - last_ts) >= 60.0
            if should_purge:
                _TRASH_PURGE_LAST_TS[purge_key] = now_mono
        if should_purge:
            _purge_expired_trash(conn)

        cur = conn.cursor()
        cur.execute("SELECT value FROM app_settings WHERE key = 'trash_retention_days'")
        row_days = cur.fetchone()
        r_days = int(row_days["value"]) if row_days else 30

        agg = cur.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes FROM processed_files WHERE is_trashed = 1"
        ).fetchone()
        total = int((agg["cnt"] if agg else 0) or 0)
        total_bytes = int((agg["bytes"] if agg else 0) or 0)

        direction = "ASC" if str(sort_order or "").lower() == "asc" else "DESC"
        sb = str(sort_by or "trashed_at").strip().lower()
        if sb == "name":
            conn.create_function("BASENAME", 1, lambda p: Path(p).name.lower() if p else "")
            order_sql = f"BASENAME(COALESCE(dest_path, source_path)) {direction}"
        elif sb == "size":
            order_sql = f"COALESCE(file_size, 0) {direction}, COALESCE(trashed_at, 0) DESC"
        elif sb == "date":
            order_sql = f"COALESCE(timestamp, modified_at, 0) {direction}, COALESCE(trashed_at, 0) DESC"
        elif sb == "days_left":
            # Plus petit trashed_at => moins de jours restants (utilise idx_pf_trashed)
            order_sql = f"trashed_at {direction}"
        else:
            order_sql = f"trashed_at {direction}"

        safe_limit = max(0, min(2000, int(limit or 0)))
        safe_offset = max(0, int(offset or 0))
        sql = f"""
            SELECT source_path, dest_path, original_dest_path, timestamp, modified_at,
                   file_size, width, height, album_name, trashed_at, duration_sec,
                   is_favorite, COALESCE(is_animated, 0) as is_animated
            FROM processed_files
            WHERE is_trashed = 1
            ORDER BY {order_sql}
        """
        sql_params: tuple = ()
        if safe_limit > 0:
            sql += " LIMIT ? OFFSET ?"
            sql_params = (safe_limit, safe_offset)
        cur.execute(sql, sql_params)

        now_ts = int(time.time())
        items = []
        for r in cur.fetchall():
            d = dict(r)
            d["days_left"] = max(0, int(round(r_days - ((now_ts - (d["trashed_at"] or now_ts)) / 86400.0)))) if r_days > 0 else None
            items.append(d)
        has_more = (safe_limit > 0) and ((safe_offset + len(items)) < total)
        return {
            "items": items,
            "total": total,
            "has_more": has_more,
            "retention_days": r_days,
            "total_mb": round(total_bytes / (1024 * 1024), 2),
        }
    finally:
        conn.close()


@router.post("/api/trash/policy")
def api_set_trash_policy(payload: TrashPolicyPayload):
    conn = get_db()
    try:
        conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('trash_retention_days', ?)", (str(payload.retention_days),))
        conn.commit()
        _purge_expired_trash(conn)
    finally:
        conn.close()
    return {"status": "ok"}


@router.post("/api/trash/action")
def api_trash_action(payload: TrashActionPayload):
    act_u = (payload.action or "").strip().upper()
    if act_u not in {"MOVE_TO_TRASH", "RESTORE", "DELETE_PERMANENTLY"}:
        raise HTTPException(400, f"Action corbeille inconnue : {payload.action}")
    conn = get_db()
    trash_files: list[dict] = []
    files_to_unlink: list[tuple[Path, str | None]] = []
    try:
        cur = conn.cursor()
        _, active_dest = get_active_db_and_dest()
        trash_dir = get_library_tech_dir(active_dest, "corbeille")
        trash_dir.mkdir(parents=True, exist_ok=True)
        now_ts = int(time.time())

        clean_srcs = list(dict.fromkeys(s for s in (payload.source_paths or []) if s))
        rows_by_src: dict[str, sqlite3.Row] = {}
        for i in range(0, len(clean_srcs), 900):
            chunk = clean_srcs[i:i + 900]
            ph = ",".join("?" for _ in chunk)
            for rr in cur.execute(f"SELECT * FROM processed_files WHERE source_path IN ({ph})", chunk).fetchall():
                rows_by_src[rr["source_path"]] = rr

        perm_delete_srcs: list[str] = []
        perm_delete_dests: list[str] = []
        for src in clean_srcs:
            row = rows_by_src.get(src)
            if not row:
                continue
            raw_dest = row["dest_path"] or ""
            curr_p = Path(raw_dest) if raw_dest else None
            if act_u == "MOVE_TO_TRASH":
                _cleanup_media_hardlinks(active_dest, curr_p, row["album_name"])
                orig_p = row["original_dest_path"] or raw_dest
                new_dest = raw_dest
                moved_pair = None
                if curr_p and curr_p.exists():
                    target_t = _unique_dest_in_dir(trash_dir, curr_p.name) if curr_p.parent.resolve() != trash_dir.resolve() else curr_p
                    if curr_p.resolve() != target_t.resolve():
                        _safe_move_file(curr_p, target_t)
                        moved_pair = (curr_p, target_t)
                        try:
                            from media_thumbnails import transfer_thumbnail_cache
                            transfer_thumbnail_cache(curr_p, target_t, active_dest)
                        except Exception:
                            pass
                    new_dest = str(target_t)
                try:
                    cur.execute("UPDATE processed_files SET is_trashed=1, status='trashed', trashed_at=?, dest_path=?, original_dest_path=? WHERE source_path=?", (now_ts, new_dest or None, orig_p, src))
                    if new_dest and new_dest != raw_dest:
                        cur.execute("UPDATE faces SET dest_path = ? WHERE source_path = ?", (new_dest, src))
                        try:
                            cur.execute("UPDATE ocr_results SET dest_path = ? WHERE source_path = ?", (new_dest, src))
                            cur.execute("UPDATE ocr_fts SET dest_path = ? WHERE source_path = ?", (new_dest, src))
                        except Exception:
                            pass
                except Exception:
                    if moved_pair and moved_pair[1].exists() and not moved_pair[0].exists():
                        _safe_move_file(moved_pair[1], moved_pair[0])
                    raise
                trash_files.append(build_file_entry(new_dest or raw_dest))
            elif act_u == "RESTORE":
                fallback_name = curr_p.name if curr_p else Path(src).name
                rest_p = Path(row["original_dest_path"] or (active_dest / "Restaures" / fallback_name))
                rest_p.parent.mkdir(parents=True, exist_ok=True)
                final_rest = str(rest_p)
                moved_pair = None
                if curr_p and curr_p.exists() and curr_p.resolve() != rest_p.resolve():
                    target_r = _unique_dest_in_dir(rest_p.parent, rest_p.name) if rest_p.exists() else rest_p
                    _safe_move_file(curr_p, target_r)
                    moved_pair = (curr_p, target_r)
                    try:
                        from media_thumbnails import transfer_thumbnail_cache
                        transfer_thumbnail_cache(curr_p, target_r, active_dest)
                    except Exception:
                        pass
                    final_rest = str(target_r)
                try:
                    cur.execute("UPDATE processed_files SET is_trashed=0, status='restored', trashed_at=NULL, dest_path=? WHERE source_path=?", (final_rest, src))
                    if final_rest and final_rest != raw_dest:
                        cur.execute("UPDATE faces SET dest_path = ? WHERE source_path = ?", (final_rest, src))
                        try:
                            cur.execute("UPDATE ocr_results SET dest_path = ? WHERE source_path = ?", (final_rest, src))
                            cur.execute("UPDATE ocr_fts SET dest_path = ? WHERE source_path = ?", (final_rest, src))
                        except Exception:
                            pass
                except Exception:
                    if moved_pair and moved_pair[1].exists() and not moved_pair[0].exists():
                        _safe_move_file(moved_pair[1], moved_pair[0])
                    raise
                if final_rest:
                    _restore_media_hardlinks(active_dest, Path(final_rest), int(row["is_favorite"] or 0), row["album_name"])
                trash_files.append(build_file_entry(final_rest))
            elif act_u == "DELETE_PERMANENTLY":
                if curr_p:
                    files_to_unlink.append((curr_p, row["album_name"]))
                    perm_delete_dests.append(str(curr_p))
                perm_delete_srcs.append(src)
                trash_files.append(build_file_entry(str(curr_p or src)))

        if perm_delete_srcs:
            _delete_media_related_rows(cur, perm_delete_srcs, dest_paths=perm_delete_dests)
        conn.commit()
        _unlink_files_and_cache(active_dest, files_to_unlink)
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    if trash_files:
        n_tr = len(trash_files)
        if act_u == "MOVE_TO_TRASH":
            log_library_action("TRASH_MOVE", "Fichiers mis à la corbeille", f"{n_tr} fichier(s) déplacé(s) vers la corbeille", files=trash_files)
        elif act_u == "RESTORE":
            log_library_action("TRASH_RESTORE", "Fichiers restaurés", f"{n_tr} fichier(s) restauré(s) depuis la corbeille", files=trash_files)
        elif act_u == "DELETE_PERMANENTLY":
            log_library_action("FILE_DELETE", "Fichiers supprimés définitivement", f"{n_tr} fichier(s) supprimé(s) définitivement", files=trash_files)
    return {"status": "ok"}


@router.post("/api/trash/restore_all")
def api_restore_all_trash():
    conn = get_db()
    restored_files: list[dict] = []
    try:
        cur = conn.cursor()
        _, active_dest = get_active_db_and_dest()
        rows = cur.execute("SELECT * FROM processed_files WHERE is_trashed = 1").fetchall()
        for row in rows:
            src = row["source_path"]
            raw_dest = row["dest_path"] or ""
            curr_p = Path(raw_dest) if raw_dest else None
            fallback_name = curr_p.name if curr_p else Path(src).name
            rest_p = Path(row["original_dest_path"] or (active_dest / "Restaures" / fallback_name))
            rest_p.parent.mkdir(parents=True, exist_ok=True)
            final_rest = str(rest_p)
            moved_pair = None
            if curr_p and curr_p.exists() and curr_p.resolve() != rest_p.resolve():
                target_r = _unique_dest_in_dir(rest_p.parent, rest_p.name) if rest_p.exists() else rest_p
                _safe_move_file(curr_p, target_r)
                moved_pair = (curr_p, target_r)
                try:
                    from media_thumbnails import transfer_thumbnail_cache
                    transfer_thumbnail_cache(curr_p, target_r, active_dest)
                except Exception:
                    pass
                final_rest = str(target_r)
            try:
                cur.execute("UPDATE processed_files SET is_trashed=0, status='restored', trashed_at=NULL, dest_path=? WHERE source_path=?", (final_rest, src))
                if final_rest and final_rest != raw_dest:
                    cur.execute("UPDATE faces SET dest_path = ? WHERE source_path = ?", (final_rest, src))
                    try:
                        cur.execute("UPDATE ocr_results SET dest_path = ? WHERE source_path = ?", (final_rest, src))
                        cur.execute("UPDATE ocr_fts SET dest_path = ? WHERE source_path = ?", (final_rest, src))
                    except Exception:
                        pass
            except Exception:
                if moved_pair and moved_pair[1].exists() and not moved_pair[0].exists():
                    _safe_move_file(moved_pair[1], moved_pair[0])
                raise
            if final_rest:
                _restore_media_hardlinks(active_dest, Path(final_rest), int(row["is_favorite"] or 0), row["album_name"])
            restored_files.append(build_file_entry(final_rest))
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    if restored_files:
        log_library_action(
            "TRASH_RESTORE",
            "Corbeille restaurée",
            f"{len(restored_files)} fichier(s) restauré(s) depuis la corbeille",
            files=restored_files,
        )
    return {"status": "ok", "restored": len(restored_files)}


@router.post("/api/trash/empty_all")
def api_empty_all_trash():
    conn = get_db()
    deleted_files = []
    try:
        cur = conn.cursor()
        _, active_dest = get_active_db_and_dest()
        cur.execute("SELECT source_path, dest_path, album_name FROM processed_files WHERE is_trashed = 1")
        trashed_rows = cur.fetchall()
        trashed_srcs = []
        trashed_dests = []
        files_to_unlink: list[tuple[Path, str | None]] = []
        for r in trashed_rows:
            if r["dest_path"]:
                files_to_unlink.append((Path(r["dest_path"]), r["album_name"]))
                trashed_dests.append(r["dest_path"])
            deleted_files.append(build_file_entry(r["dest_path"] or r["source_path"]))
            trashed_srcs.append(r["source_path"])
        if trashed_srcs:
            _delete_media_related_rows(cur, trashed_srcs, dest_paths=trashed_dests)
        conn.commit()
        _unlink_files_and_cache(active_dest, files_to_unlink)
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    if deleted_files:
        log_library_action(
            "TRASH_EMPTY",
            "Corbeille vidée",
            f"{len(deleted_files)} fichier(s) supprimé(s) définitivement",
            files=deleted_files,
        )
    return {"status": "emptied"}


# ==================== OUTILS & SUGGESTIONS INTELLIGENTES ====================

class RotationApplyItem(BaseModel):
    source_path: str
    rotate: int = 90


class ApplyRotationPayload(BaseModel):
    items: list[RotationApplyItem]


class GpsApplyItem(BaseModel):
    source_path: str
    latitude: float
    longitude: float


class ApplyGpsPayload(BaseModel):
    items: list[GpsApplyItem]


@router.get("/api/tools/suggestions/summary")
def api_tools_suggestions_summary(
    min_mb: int = 10,
    blur_threshold: float = sug_ai.DEFAULT_BLUR_THRESHOLD,
    min_age_days: int = 90,
    max_gap_hours: int = 6,
):
    conn = get_db()
    try:
        return sug_svc.compute_suggestions_summary(
            conn,
            min_mb=min_mb,
            blur_threshold=blur_threshold,
            min_age_days=min_age_days,
            max_gap_hours=max_gap_hours,
        )
    finally:
        conn.close()


@router.get("/api/tools/suggestions/details")
def api_tools_suggestions_details(
    kind: str,
    min_mb: int = 10,
    blur_threshold: float = sug_ai.DEFAULT_BLUR_THRESHOLD,
    filter_mode: str = "all",
    min_age_days: int = 90,
    max_gap_hours: int = 6,
    mode: str = "large",
    limit: int = 120,
):
    conn = get_db()
    try:
        return sug_svc.compute_suggestions_details(
            conn,
            kind=kind,
            min_mb=min_mb,
            blur_threshold=blur_threshold,
            filter_mode=filter_mode,
            min_age_days=min_age_days,
            max_gap_hours=max_gap_hours,
            mode=mode,
            limit=limit,
        )
    finally:
        conn.close()


@router.post("/api/tools/suggestions/scan_blur")
def api_tools_scan_blur(force: bool = False, limit: int = 400, blur_threshold: float = sug_ai.DEFAULT_BLUR_THRESHOLD):
    conn = get_db()
    try:
        res = sug_svc.scan_blur_batch(conn, force=force, limit=limit, blur_threshold=blur_threshold)
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    return res


@router.post("/api/tools/suggestions/apply_gps")
def api_tools_apply_gps(payload: ApplyGpsPayload):
    conn = get_db()
    try:
        updated_files = sug_svc.apply_gps_batch(conn, payload.items)
    finally:
        conn.close()
    if updated_files:
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass
        log_library_action("MEDIA_GPS", "Localisation appliquée", f"{len(updated_files)} média(s) géolocalisé(s)", files=updated_files)
    return {"status": "ok", "updated": len(updated_files)}


@router.post("/api/tools/suggestions/scan_rotation")
def api_tools_scan_rotation(force: bool = False, limit: int = 400):
    conn = get_db()
    try:
        res = sug_svc.scan_rotation_batch(conn, force=force, limit=limit)
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    return res


@router.post("/api/tools/suggestions/apply_rotation")
def api_tools_apply_rotation(payload: ApplyRotationPayload):
    conn = get_db()
    try:
        rotated_files, failed_files = sug_svc.apply_rotation_batch(conn, payload.items)
    finally:
        conn.close()
    if rotated_files or failed_files:
        if rotated_files:
            try:
                from database import invalidate_library_query_caches
                invalidate_library_query_caches()
            except Exception:
                pass
        log_library_action(
            "MEDIA_ROTATE",
            "Rotation appliquée",
            f"{len(rotated_files)} photo(s) pivotée(s)" + (f", {len(failed_files)} échec(s)" if failed_files else ""),
            status="error" if (failed_files and not rotated_files) else ("partial" if failed_files else "success"),
            files=rotated_files,
            failed_files=failed_files,
        )
    return {"status": "ok", "rotated": len(rotated_files), "failed": len(failed_files)}
