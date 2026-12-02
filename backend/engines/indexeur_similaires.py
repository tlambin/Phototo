import copy
import math
import os
import sqlite3
import threading
from collections import defaultdict
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
import imagehash
from media_frames import VIDEO_EXTS, check_video_integrity

_SIMILAR_CACHE_LOCK = threading.Lock()
_SIMILAR_GROUPS_CACHE: dict[tuple, list[list[dict]]] = {}


def invalidate_similar_cache() -> None:
    with _SIMILAR_CACHE_LOCK:
        _SIMILAR_GROUPS_CACHE.clear()


def upgrade_db_for_video_similarity(conn: sqlite3.Connection):
    cur = conn.cursor()
    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
    if "video_hash" not in cols:
        cur.execute("ALTER TABLE processed_files ADD COLUMN video_hash TEXT")
    if "duration_sec" not in cols:
        cur.execute("ALTER TABLE processed_files ADD COLUMN duration_sec REAL")
    conn.commit()


def compute_video_fingerprint(video_path: Path) -> tuple[str | None, float]:
    ok_int, _ = check_video_integrity(video_path, deep=True)
    if not ok_int:
        return None, 0.0
    cap = cv2.VideoCapture(str(video_path))
    try:
        if not cap.isOpened():
            return None, 0.0
        raw_fps = cap.get(cv2.CAP_PROP_FPS)
        fps = float(raw_fps) if raw_fps and math.isfinite(raw_fps) and raw_fps > 0 else 25.0
        raw_frames = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        total_frames = int(raw_frames) if raw_frames and math.isfinite(raw_frames) and raw_frames > 0 else 0
        duration = round(total_frames / fps, 2) if fps > 0 and total_frames > 0 else 0.0

        hashes = []
        positions = [int(total_frames * r) for r in (0.1, 0.3, 0.5, 0.7, 0.9)] if total_frames >= 5 else [0]
        for pos in positions:
            cap.set(cv2.CAP_PROP_POS_FRAMES, pos)
            ret, frame = cap.read()
            if ret and frame is not None:
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                hashes.append(str(imagehash.phash(Image.fromarray(rgb))))
            elif total_frames >= 10:
                return None, duration
        return ("-".join(hashes) if hashes else None), duration
    finally:
        cap.release()


def _hamming_u64_batch(target: int, candidates: np.ndarray) -> np.ndarray:
    """Calcule en vectorisé la distance de Hamming entre 1 hash 64-bit et un tableau numpy uint64."""
    x = candidates ^ np.uint64(target)
    return _popcnt_u64(x)


_POPCNT16 = np.array([i.bit_count() for i in range(65536)], dtype=np.uint8)


def _popcnt_u64(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.uint64)
    return (
        _POPCNT16[x & np.uint64(0xFFFF)]
        + _POPCNT16[(x >> np.uint64(16)) & np.uint64(0xFFFF)]
        + _POPCNT16[(x >> np.uint64(32)) & np.uint64(0xFFFF)]
        + _POPCNT16[(x >> np.uint64(48)) & np.uint64(0xFFFF)]
    )


def _hamming_u64_scalar(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def _dedupe_by_blake3(rows: list[dict]) -> list[dict]:
    """Ne conserve qu'un seul représentant par blake3_hash non nul (les copies conformes restent dans Doublons)."""
    seen_b3: set[str] = set()
    kept: list[dict] = []
    for r in rows:
        b3 = r.get("blake3_hash")
        if b3:
            if b3 in seen_b3:
                continue
            seen_b3.add(b3)
        kept.append(r)
    return kept


def _parse_video_hashes(vhash: str | None) -> list[int]:
    if not vhash or vhash == "NONE":
        return []
    out: list[int] = []
    for part in str(vhash).split("-"):
        part = part.strip()
        if not part:
            continue
        try:
            out.append(int(part, 16))
        except ValueError:
            return []
    return out


def _videos_are_similar(h1: list[int], dur1: float, h2: list[int], dur2: float, max_dist: int) -> bool:
    if not h1 or not h2:
        return False
    if dur1 > 0 and dur2 > 0:
        if abs(dur1 - dur2) > max(3.0, 0.35 * max(dur1, dur2)):
            return False
    if len(h1) == len(h2):
        dists = [_hamming_u64_scalar(a, b) for a, b in zip(h1, h2)]
        return (sum(dists) / len(dists)) <= max_dist and max(dists) <= (max_dist + 4)
    shorter, longer = (h1, h2) if len(h1) <= len(h2) else (h2, h1)
    best_dists = [min(_hamming_u64_scalar(a, b) for b in longer) for a in shorter]
    return (sum(best_dists) / len(best_dists)) <= max_dist


def _cluster_similar_images_mih(valid_imgs: list[dict], img_u64: list[int], max_dist: int, limit_groups: int) -> list[list[dict]]:
    """Regroupement pHash exact accéléré par Multi-Index Hashing (principe des tiroirs)."""
    n = len(valid_imgs)
    if n < 2 or limit_groups <= 0:
        return []
    arr = np.array(img_u64, dtype=np.uint64)
    visited = np.zeros(n, dtype=bool)
    groups: list[list[dict]] = []

    if n <= 1500 or max_dist < 0 or max_dist > 15:
        for i in range(n - 1):
            if visited[i]:
                continue
            dists = _hamming_u64_batch(img_u64[i], arr[i + 1:])
            matches = np.where((dists <= max_dist) & (~visited[i + 1:]))[0]
            if matches.size > 0:
                visited[i] = True
                cluster = [valid_imgs[i]]
                for off in matches:
                    j = i + 1 + int(off)
                    visited[j] = True
                    cluster.append(valid_imgs[j])
                groups.append(cluster)
                if len(groups) >= limit_groups:
                    return groups
        return groups

    num_slices = max_dist + 1
    base_bits, rem = divmod(64, num_slices)
    slices: list[tuple[int, int]] = []
    shift = 0
    for s_idx in range(num_slices):
        bits = base_bits + (1 if s_idx < rem else 0)
        slices.append((shift, (1 << bits) - 1))
        shift += bits

    buckets: list[dict[int, list[int]]] = [defaultdict(list) for _ in range(num_slices)]
    for idx, val in enumerate(img_u64):
        for s_idx, (sh, mask) in enumerate(slices):
            buckets[s_idx][(val >> sh) & mask].append(idx)

    for i in range(n - 1):
        if visited[i]:
            continue
        val = img_u64[i]
        cand_set: set[int] = set()
        for s_idx, (sh, mask) in enumerate(slices):
            for j in buckets[s_idx][(val >> sh) & mask]:
                if j > i and not visited[j]:
                    cand_set.add(j)
        if not cand_set:
            continue
        cand_idx = np.array(sorted(cand_set), dtype=np.int64)
        dists = _hamming_u64_batch(val, arr[cand_idx])
        hit_pos = np.where(dists <= max_dist)[0]
        if hit_pos.size > 0:
            visited[i] = True
            cluster = [valid_imgs[i]]
            for pos in hit_pos:
                j = int(cand_idx[pos])
                visited[j] = True
                cluster.append(valid_imgs[j])
            groups.append(cluster)
            if len(groups) >= limit_groups:
                return groups
    return groups


def find_similar_groups(conn: sqlite3.Connection, max_dist: int = 8, limit_groups: int = 120) -> list[list[dict]]:
    """
    Regroupe les photos ET vidéos visuellement proches sur toute la bibliothèque,
    en excluant strictement les copies conformes bit à bit (même blake3_hash).
    """
    db_file = ""
    for r_db in conn.execute("PRAGMA database_list").fetchall():
        if r_db[1] == "main":
            db_file = str(r_db[2] or "")
            break
    file_sig: list[tuple[int, int]] = []
    if db_file and db_file != ":memory:":
        for cand in (Path(db_file), Path(f"{db_file}-wal"), Path(f"{db_file}-shm")):
            try:
                st = cand.stat()
                file_sig.append((int(st.st_mtime_ns), int(st.st_size)))
            except OSError:
                file_sig.append((0, 0))
        cache_key = (os.path.normcase(os.path.abspath(db_file)), tuple(file_sig), int(max_dist), int(limit_groups))
        if conn.total_changes == 0 and not conn.in_transaction:
            with _SIMILAR_CACHE_LOCK:
                cached = _SIMILAR_GROUPS_CACHE.get(cache_key)
                if cached is not None:
                    return copy.deepcopy(cached)
    else:
        cache_key = None

    cur = conn.cursor()
    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
    has_b3 = "blake3_hash" in cols
    has_vid = "video_hash" in cols and "duration_sec" in cols
    has_mod = "modified_at" in cols

    groups: list[list[dict]] = []

    b3_col = "blake3_hash" if has_b3 else "NULL AS blake3_hash"
    mod_col = "modified_at" if has_mod else "timestamp AS modified_at"
    cur.execute(f"""
        SELECT source_path, dest_path, timestamp, {mod_col}, phash, {b3_col}, width, height, file_size, album_name
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND phash IS NOT NULL
        ORDER BY COALESCE(timestamp, 0) DESC
    """)
    img_col_names = [d[0] for d in (cur.description or [])]
    img_rows_raw = [dict(zip(img_col_names, r)) for r in cur.fetchall()]
    img_rows = _dedupe_by_blake3(img_rows_raw)

    valid_imgs: list[dict] = []
    img_u64: list[int] = []
    for r in img_rows:
        try:
            hv = int(str(r["phash"]), 16)
            if 0 <= hv and hv.bit_length() <= 64:
                valid_imgs.append(r)
                img_u64.append(hv)
        except Exception:
            pass

    groups.extend(_cluster_similar_images_mih(valid_imgs, img_u64, int(max_dist), int(limit_groups)))

    if has_vid and len(groups) < limit_groups:
        cur.execute(f"""
            SELECT source_path, dest_path, timestamp, {mod_col}, video_hash, duration_sec, {b3_col}, width, height, file_size, album_name
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND video_hash IS NOT NULL AND video_hash != '' AND video_hash != 'NONE'
            ORDER BY COALESCE(timestamp, 0) DESC
        """)
        vid_col_names = [d[0] for d in (cur.description or [])]
        vid_rows = _dedupe_by_blake3([dict(zip(vid_col_names, r)) for r in cur.fetchall()])
        parsed_vids = []
        for r in vid_rows:
            vh = _parse_video_hashes(r.get("video_hash"))
            if vh:
                parsed_vids.append((vh, float(r.get("duration_sec") or 0.0), r))
        # Tri par durée croissante : permet de couper dès que d2 dépasse max(d1 + 3.0, d1 / 0.65) (résultat exact)
        parsed_vids.sort(key=lambda item: item[1] if item[1] > 0.0 else 0.0)
        n_vids = len(parsed_vids)
        v_visited = [False] * n_vids
        for i in range(n_vids):
            if v_visited[i]:
                continue
            h1, d1, r1 = parsed_vids[i]
            cluster = [r1]
            max_d2 = max(d1 + 3.0, d1 / 0.65) if d1 > 0.0 else float("inf")
            for j in range(i + 1, n_vids):
                if v_visited[j]:
                    continue
                h2, d2, r2 = parsed_vids[j]
                if d1 > 0.0 and d2 > max_d2:
                    break
                if _videos_are_similar(h1, d1, h2, d2, max_dist):
                    v_visited[j] = True
                    cluster.append(r2)
            if len(cluster) > 1:
                v_visited[i] = True
                groups.append(cluster)
                if len(groups) >= limit_groups:
                    break

    if cache_key is not None and conn.total_changes == 0 and not conn.in_transaction:
        with _SIMILAR_CACHE_LOCK:
            if len(_SIMILAR_GROUPS_CACHE) >= 8 and cache_key not in _SIMILAR_GROUPS_CACHE:
                _SIMILAR_GROUPS_CACHE.pop(next(iter(_SIMILAR_GROUPS_CACHE)), None)
            _SIMILAR_GROUPS_CACHE[cache_key] = copy.deepcopy(groups)

    return groups