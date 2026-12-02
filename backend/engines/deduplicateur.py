import os
import shutil
import sqlite3
from pathlib import Path
import blake3
from PIL import Image
import imagehash
from media_frames import IMAGE_EXTS, probe_media_dimensions, open_image_any

DB_PATH = Path("progression_takeout.db")
DEST_DIR = Path("Photos_Propres")
QUARANTINE_DIR = DEST_DIR / "quarantaine" / "doublons"
try:
    from settings_manager import get_adaptive_tuning as _get_adaptive_tuning
    MAX_WORKERS = int(_get_adaptive_tuning().get("hash_workers", 8))
except Exception:
    MAX_WORKERS = min(8, os.cpu_count() or 4)


def upgrade_db(conn: sqlite3.Connection):
    cur = conn.cursor()
    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
    new_cols = {
        "file_size": "INTEGER",
        "blake3_hash": "TEXT",
        "phash": "TEXT",
        "width": "INTEGER",
        "height": "INTEGER",
        "is_duplicate": "INTEGER DEFAULT 0",
        "master_path": "TEXT",
        "dup_type": "TEXT"
    }
    for c, t in new_cols.items():
        if c not in cols:
            cur.execute(f"ALTER TABLE processed_files ADD COLUMN {c} {t}")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_blake3 ON processed_files(blake3_hash)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_phash ON processed_files(phash)")
    conn.commit()


def _win_long_path(p: Path | str) -> str:
    s = os.path.abspath(str(p))
    if os.name == "nt" and len(s) >= 240 and not s.startswith("\\\\?\\"):
        if s.startswith("\\\\"):
            return "\\\\?\\UNC\\" + s.lstrip("\\")
        return "\\\\?\\" + s
    return s


def compute_file_signatures(task: tuple) -> tuple:
    src_path, dest_path_str, compute_phash = task
    p = Path(dest_path_str)
    lp = _win_long_path(p)
    if not os.path.exists(lp):
        return (src_path, 0, None, None, 0, 0)
    try:
        fsize = os.stat(lp).st_size
        hasher = blake3.blake3()
        with open(lp, "rb") as f:
            while chunk := f.read(1048576):
                hasher.update(chunk)
        b3_hex = hasher.hexdigest()

        ph_str = None
        w, h = (0, 0)
        if p.suffix.lower() in IMAGE_EXTS:
            try:
                with open_image_any(lp) as im:
                    w, h = im.size
                    try:
                        if im.getexif().get(274) in (5, 6, 7, 8):
                            w, h = h, w
                    except Exception:
                        pass
                    if compute_phash:
                        hash_im = im.convert("RGBA") if (im.mode == "P" and "transparency" in im.info) else im
                        ph_str = str(imagehash.phash(hash_im))
            except Exception:
                pass
        if not w or not h:
            w, h = probe_media_dimensions(p)
        return (src_path, fsize, b3_hex, ph_str, w, h)
    except Exception:
        return (src_path, 0, None, None, 0, 0)


def choose_winner(group: list[dict], dup_type: str) -> tuple[dict, list[dict]]:
    def score_item(item: dict):
        res = (item.get("width") or 0) * (item.get("height") or 0)
        fsize = item.get("file_size") or 0
        has_json = 1 if item.get("status") == "json_matched" else 0
        is_fav = item.get("is_favorite") or 0
        name_len = -len(Path(item.get("dest_path") or "").name)
        return (res, fsize, has_json, is_fav, name_len)

    sorted_g = sorted(group, key=score_item, reverse=True)
    winner = sorted_g[0]
    losers = sorted_g[1:]
    for l in losers:
        l["dup_type"] = dup_type
    return winner, losers


def merge_metadata_and_clean(
    conn: sqlite3.Connection,
    winner: dict,
    losers: list[dict],
    quarantine_dir: Path | None = None,
):
    q_dir = quarantine_dir or QUARANTINE_DIR
    q_dir.mkdir(parents=True, exist_ok=True)
    cur = conn.cursor()

    merged_fav = winner.get("is_favorite") or 0
    albums = {a.strip() for a in (winner.get("album_name") or "").split(",") if a.strip()}
    win_raw = winner.get("dest_path") or ""
    if not win_raw:
        r_w = cur.execute("SELECT dest_path FROM processed_files WHERE source_path = ?", (winner["source_path"],)).fetchone()
        win_raw = (r_w["dest_path"] if isinstance(r_w, sqlite3.Row) else r_w[0]) if r_w else ""
    win_path = Path(win_raw) if win_raw else None
    try:
        win_resolved = win_path.resolve() if win_path else None
    except OSError:
        win_resolved = win_path

    for l in losers:
        if l.get("is_favorite"):
            merged_fav = 1
        for a in (l.get("album_name") or "").split(","):
            if a.strip():
                albums.add(a.strip())

        l_raw = l.get("dest_path") or ""
        new_dest_str = l_raw
        l_path = Path(l_raw) if l_raw else None
        lp_l = _win_long_path(l_path) if l_path else ""
        moved = False
        if l_path and os.path.exists(lp_l):
            try:
                l_resolved = l_path.resolve()
            except OSError:
                l_resolved = l_path
            if win_resolved is None or l_resolved != win_resolved:
                os.makedirs(_win_long_path(q_dir), exist_ok=True)
                q_target = q_dir / l_path.name
                c = 1
                while os.path.exists(_win_long_path(q_target)):
                    q_target = q_dir / f"{l_path.stem}_{c}{l_path.suffix}"
                    c += 1
                try:
                    shutil.move(lp_l, _win_long_path(q_target))
                    new_dest_str = str(q_target)
                    moved = True
                except Exception:
                    pass

        cur.execute("""
            UPDATE processed_files
            SET is_duplicate = 1, duplicate_of = ?, master_path = ?, dup_type = ?, dest_path = ?
            WHERE source_path = ?
        """, (winner["source_path"], win_raw or None, l.get("dup_type", "BLAKE3"), new_dest_str or None, l["source_path"]))
        if moved and l_raw and new_dest_str:
            try:
                cur.execute("UPDATE faces SET dest_path = ? WHERE dest_path = ?", (new_dest_str, l_raw))
            except Exception:
                pass

    final_albums = ", ".join(sorted(albums)) if albums else None
    cur.execute("""
        UPDATE processed_files SET is_favorite = ?, album_name = ? WHERE source_path = ?
    """, (merged_fav, final_albums, winner["source_path"])
    )


def _strip_blob_fields(row) -> dict:
    return {k: v for k, v in dict(row).items() if not isinstance(v, (bytes, bytearray, memoryview))}


def find_exact_duplicate_groups(conn: sqlite3.Connection, limit_groups: int = 200) -> list[dict]:
    """Retourne tous les groupes de doublons stricts (même blake3_hash ou is_duplicate=1 existants)."""
    cur = conn.cursor()
    groups: list[dict] = []
    seen_sources: set[str] = set()
    pf_cols = ", ".join(
        r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()
        if r[1] != "clip_embedding"
    ) or "*"

    cur.execute("""
        SELECT blake3_hash FROM processed_files
        WHERE is_trashed = 0 AND blake3_hash IS NOT NULL
        GROUP BY blake3_hash HAVING COUNT(*) > 1
        LIMIT ?
    """, (limit_groups,))
    hashes = [r[0] for r in cur.fetchall()]
    rows_by_hash: dict[str, list[dict]] = {}
    for i in range(0, len(hashes), 400):
        chunk = hashes[i : i + 400]
        ph = ",".join("?" for _ in chunk)
        cur.execute(
            f"SELECT {pf_cols} FROM processed_files WHERE is_trashed = 0 AND blake3_hash IN ({ph})",
            tuple(chunk),
        )
        for r in cur.fetchall():
            d = _strip_blob_fields(r)
            rows_by_hash.setdefault(d.get("blake3_hash") or "", []).append(d)

    for b3_hash in hashes:
        raw_rows = rows_by_hash.get(b3_hash, [])
        if len(raw_rows) < 2:
            continue
        non_dups = [r for r in raw_rows if not r.get("is_duplicate")]
        if len(non_dups) == 1:
            master = non_dups[0]
            dups = [r for r in raw_rows if r["source_path"] != master["source_path"]]
        else:
            master, dups = choose_winner(raw_rows, "BLAKE3")
        seen_sources.update(r["source_path"] for r in raw_rows if r.get("source_path"))
        groups.append({"master": master, "duplicates": dups})

    if len(groups) < limit_groups:
        cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
        has_master_col = "master_path" in cols
        if has_master_col:
            cur.execute("""
                SELECT DISTINCT COALESCE(duplicate_of, master_path) AS master_ref,
                       CASE WHEN duplicate_of IS NOT NULL THEN 'source' ELSE 'dest' END AS ref_kind
                FROM processed_files
                WHERE is_duplicate = 1 AND is_trashed = 0 AND (duplicate_of IS NOT NULL OR master_path IS NOT NULL)
            """)
        else:
            cur.execute("""
                SELECT DISTINCT duplicate_of AS master_ref, 'source' AS ref_kind
                FROM processed_files
                WHERE is_duplicate = 1 AND is_trashed = 0 AND duplicate_of IS NOT NULL
            """)
        for m in cur.fetchall():
            if len(groups) >= limit_groups:
                break
            ref = m["master_ref"]
            if m["ref_kind"] == "source":
                cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE source_path = ? AND is_trashed = 0", (ref,))
                m_row = cur.fetchone()
                cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE is_duplicate = 1 AND is_trashed = 0 AND duplicate_of = ?", (ref,))
            else:
                cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE dest_path = ? AND is_trashed = 0", (ref,))
                m_row = cur.fetchone()
                cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE is_duplicate = 1 AND is_trashed = 0 AND master_path = ?", (ref,))
            d_rows = cur.fetchall()
            if m_row and d_rows:
                clean_m = _strip_blob_fields(m_row)
                clean_dups = [_strip_blob_fields(r) for r in d_rows]
                all_grp_srcs = {clean_m.get("source_path"), *(d.get("source_path") for d in clean_dups)}
                if all_grp_srcs & seen_sources:
                    continue
                seen_sources.update(s for s in all_grp_srcs if s)
                groups.append({"master": clean_m, "duplicates": clean_dups})

    return groups


def count_exact_duplicates(conn: sqlite3.Connection) -> int:
    """Compte les fichiers en doublon exact (copies en trop par blake3_hash + legacy is_duplicate=1)."""
    cur = conn.cursor()
    cur.execute("""
        SELECT COALESCE(SUM(cnt - 1), 0) FROM (
            SELECT COUNT(*) AS cnt FROM processed_files
            WHERE is_trashed = 0 AND blake3_hash IS NOT NULL
            GROUP BY blake3_hash HAVING COUNT(*) > 1
        )
    """)
    b3_excess = int(cur.fetchone()[0] or 0)
    cur.execute("""
        SELECT COUNT(*) FROM processed_files
        WHERE is_duplicate = 1 AND is_trashed = 0
          AND (blake3_hash IS NULL OR blake3_hash NOT IN (
              SELECT blake3_hash FROM processed_files
              WHERE is_trashed = 0 AND blake3_hash IS NOT NULL
              GROUP BY blake3_hash HAVING COUNT(*) > 1
          ))
    """)
    legacy_dups = int(cur.fetchone()[0] or 0)
    return b3_excess + legacy_dups