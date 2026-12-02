"""Calculs statistiques globaux et détaillés de la bibliothèque active."""

from __future__ import annotations

import calendar
import copy
import os
import sqlite3
import threading
from datetime import datetime, timedelta
from pathlib import Path

from database import MISSING_META_SQL_CONDITION
from media_frames import VIDEO_EXTS
import deduplicateur as dedup
import indexeur_similaires as sim_ai

_STATS_CACHE_LOCK = threading.Lock()
_DETAILED_STATS_CACHE: dict[str, tuple[tuple, dict]] = {}
_LIBRARY_STATS_CACHE: dict[str, tuple[tuple, dict]] = {}
_LIBRARY_FILE_SIG_CACHE: dict[str, tuple[tuple, dict]] = {}
_DETAILED_FILE_SIG_CACHE: dict[str, tuple[tuple, dict]] = {}
_STATS_CACHE_MAX_ENTRIES = 8


def invalidate_detailed_stats_cache() -> None:
    """Vide le cache mémoire des statistiques globales et détaillées."""
    with _STATS_CACHE_LOCK:
        _DETAILED_STATS_CACHE.clear()
        _LIBRARY_STATS_CACHE.clear()
        _LIBRARY_FILE_SIG_CACHE.clear()
        _DETAILED_FILE_SIG_CACHE.clear()


def _quick_db_file_sig(conn: sqlite3.Connection) -> tuple[str, str, tuple]:
    db_file = ""
    for row_db in conn.execute("PRAGMA database_list").fetchall():
        if row_db[1] == "main":
            db_file = str(row_db[2] or "")
            break
    cache_id = os.path.normcase(os.path.abspath(db_file)) if db_file else ":memory:"
    file_sigs: list[tuple[int, int]] = []
    if db_file and db_file != ":memory:":
        for cand in (Path(db_file), Path(f"{db_file}-wal")):
            try:
                st = cand.stat()
                if cand.name.endswith("-wal") and st.st_size == 0:
                    file_sigs.append((0, 0))
                else:
                    file_sigs.append((int(st.st_mtime_ns), int(st.st_size)))
            except OSError:
                file_sigs.append((0, 0))
    return db_file, cache_id, tuple(file_sigs)


def _compute_stats_signature(conn: sqlite3.Connection) -> tuple[str, tuple]:
    db_file = ""
    for row in conn.execute("PRAGMA database_list").fetchall():
        if row[1] == "main":
            db_file = str(row[2] or "")
            break
    norm_db = os.path.normcase(os.path.abspath(db_file)) if db_file else ":memory:"

    file_sigs: list[tuple[int, int]] = []
    if db_file and db_file != ":memory:":
        for cand in (Path(db_file), Path(f"{db_file}-wal")):
            try:
                st = cand.stat()
                if cand.name.endswith("-wal") and st.st_size == 0:
                    file_sigs.append((0, 0))
                else:
                    file_sigs.append((int(st.st_mtime_ns), int(st.st_size)))
            except OSError:
                file_sigs.append((0, 0))

    cols = {r[1] for r in conn.execute("PRAGMA table_info(processed_files)").fetchall()}
    anim_sum = "COALESCE(SUM(COALESCE(is_animated, 0)), 0)" if "is_animated" in cols else "0"
    mod_sum = "COALESCE(SUM(COALESCE(modified_at, 0)), 0)" if "modified_at" in cols else "0"
    agg = conn.execute(f"""
        SELECT
            COUNT(*),
            COALESCE(MAX(rowid), 0),
            COALESCE(SUM(COALESCE(file_size, 0)), 0),
            COALESCE(SUM(COALESCE(timestamp, 0)), 0),
            {mod_sum},
            COALESCE(SUM(CASE WHEN is_trashed = 1 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN is_duplicate = 1 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(LENGTH(COALESCE(album_name, ''))), 0),
            COALESCE(SUM(CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN 1 ELSE 0 END), 0),
            {anim_sum}
        FROM processed_files
    """).fetchone()
    row_sig = tuple(int(v or 0) for v in agg) if agg else ()
    return norm_db, (tuple(file_sigs), row_sig)

_MOIS_FULL_FR = ("", "Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre")
_MOIS_SHORT_FR = ("", "Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc")
_DAYS_FR = ("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche")
_DAYS_SHORT_FR = ("Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim")


def _pct(done: int, total: int) -> float:
    return round((done / total) * 100, 1) if total > 0 else 0.0


def _acc_period_bucket(store: dict, key: str, label: str, sub: str, date_from: str, date_to: str, sz: int, kind: str) -> None:
    b = store.get(key)
    if b is None:
        b = {
            "key": key,
            "label": label,
            "sub": sub,
            "date_from": date_from,
            "date_to": date_to,
            "count": 0,
            "photos": 0,
            "videos": 0,
            "animated": 0,
            "bytes": 0,
        }
        store[key] = b
    b["count"] += 1
    b[kind] += 1
    b["bytes"] += sz


def _finalize_period_buckets(store: dict, max_recent: int = 0, top_busy: int = 0) -> list[dict]:
    items = list(store.values())
    for b in items:
        b["mb"] = round(b["bytes"] / (1024 * 1024), 1)
        b["gb"] = round(b["bytes"] / (1024**3), 2)
    items.sort(key=lambda x: x["key"], reverse=True)
    if max_recent > 0 and len(items) > max_recent:
        chosen = {x["key"]: x for x in items[:max_recent]}
        if top_busy > 0:
            for x in sorted(items, key=lambda it: (-it["count"], -it["bytes"], it["key"]))[:top_busy]:
                chosen.setdefault(x["key"], x)
        items = sorted(chosen.values(), key=lambda x: x["key"], reverse=True)
    return items


def compute_library_stats(conn: sqlite3.Connection) -> dict:
    """Agrège en une passe SQL les compteurs globaux et taux de couverture IA avec cache O(1) par signature DB."""
    db_file, cache_id, file_sigs = _quick_db_file_sig(conn)
    if db_file and db_file != ":memory:" and conn.total_changes == 0 and not conn.in_transaction:
        with _STATS_CACHE_LOCK:
            fc = _LIBRARY_FILE_SIG_CACHE.get(cache_id)
            if fc and fc[0] == file_sigs:
                return copy.deepcopy(fc[1])

    cur = conn.cursor()
    row = cur.execute(f"""
        SELECT
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL THEN 1 ELSE 0 END), 0) AS total_active,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL THEN COALESCE(file_size, 0) ELSE 0 END), 0) AS total_bytes,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND faces_scanned = 1 THEN 1 ELSE 0 END), 0) AS faces_done,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND ocr_scanned = 1 THEN 1 ELSE 0 END), 0) AS ocr_done,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND clip_scanned = 1 THEN 1 ELSE 0 END), 0) AS clip_done,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND blake3_hash IS NOT NULL THEN 1 ELSE 0 END), 0) AS dedup_done,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND (phash IS NOT NULL OR video_hash IS NOT NULL) THEN 1 ELSE 0 END), 0) AS sim_done,
            COALESCE(SUM(CASE WHEN is_duplicate = 0 AND is_trashed = 0 AND is_favorite = 1 THEN 1 ELSE 0 END), 0) AS fav_count,
            COALESCE(SUM(CASE WHEN is_trashed = 1 THEN 1 ELSE 0 END), 0) AS trash_count,
            COALESCE(SUM(CASE WHEN {MISSING_META_SQL_CONDITION} THEN 1 ELSE 0 END), 0) AS missing_meta_count,
            COALESCE(MAX(rowid), 0) AS max_rowid,
            COUNT(*) AS total_rows
        FROM processed_files
    """).fetchone()

    total_active = int(row["total_active"] or 0) if row else 0
    total_bytes = int(row["total_bytes"] or 0) if row else 0
    total_gb = round(total_bytes / (1024**3), 2)
    faces_done = int(row["faces_done"] or 0) if row else 0
    ocr_done = int(row["ocr_done"] or 0) if row else 0
    clip_done = int(row["clip_done"] or 0) if row else 0
    dedup_done = int(row["dedup_done"] or 0) if row else 0
    sim_done = int(row["sim_done"] or 0) if row else 0
    fav_count = int(row["fav_count"] or 0) if row else 0
    trash_count = int(row["trash_count"] or 0) if row else 0
    missing_meta_count = int(row["missing_meta_count"] or 0) if row else 0
    max_rowid = int(row["max_rowid"] or 0) if row else 0
    total_rows = int(row["total_rows"] or 0) if row else 0

    persons_count = int(cur.execute("SELECT COUNT(*) FROM persons").fetchone()[0] or 0)
    ocr_texts_found = int(cur.execute("SELECT COUNT(*) FROM ocr_results").fetchone()[0] or 0)

    stats_sig = (
        tuple(file_sigs),
        total_rows, max_rowid, total_active, total_bytes,
        dedup_done, sim_done, faces_done, ocr_done, clip_done,
        fav_count, trash_count, missing_meta_count, persons_count, ocr_texts_found,
    )
    if db_file and db_file != ":memory:":
        with _STATS_CACHE_LOCK:
            cached = _LIBRARY_STATS_CACHE.get(cache_id)
            if cached and cached[0] == stats_sig:
                return copy.deepcopy(cached[1])

    dups_found = dedup.count_exact_duplicates(conn)
    sim_count = len(sim_ai.find_similar_groups(conn, max_dist=8, limit_groups=200))

    result = {
        "indexed": total_active,
        "total_gb": total_gb,
        "duplicates": dups_found,
        "similar_count": sim_count,
        "persons": persons_count,
        "ocr_count": ocr_texts_found,
        "favorites": fav_count,
        "trashed": trash_count,
        "missing_meta": missing_meta_count,
        "coverage": {
            "total": total_active,
            "faces": {"done": faces_done, "total": total_active, "percent": _pct(faces_done, total_active)},
            "ocr": {"done": ocr_done, "total": total_active, "percent": _pct(ocr_done, total_active)},
            "clip": {"done": clip_done, "total": total_active, "percent": _pct(clip_done, total_active)},
            "dedup": {"done": dedup_done, "total": total_active, "percent": _pct(dedup_done, total_active)},
            "similar": {"done": sim_done, "total": total_active, "percent": _pct(sim_done, total_active)},
        },
    }
    if db_file and db_file != ":memory:":
        with _STATS_CACHE_LOCK:
            if len(_LIBRARY_STATS_CACHE) >= _STATS_CACHE_MAX_ENTRIES and cache_id not in _LIBRARY_STATS_CACHE:
                _LIBRARY_STATS_CACHE.pop(next(iter(_LIBRARY_STATS_CACHE)), None)
            _LIBRARY_STATS_CACHE[cache_id] = (stats_sig, copy.deepcopy(result))
            if conn.total_changes == 0 and not conn.in_transaction:
                if len(_LIBRARY_FILE_SIG_CACHE) >= _STATS_CACHE_MAX_ENTRIES and cache_id not in _LIBRARY_FILE_SIG_CACHE:
                    _LIBRARY_FILE_SIG_CACHE.pop(next(iter(_LIBRARY_FILE_SIG_CACHE)), None)
                _LIBRARY_FILE_SIG_CACHE[cache_id] = (file_sigs, copy.deepcopy(result))
    return result


def compute_detailed_library_stats(conn: sqlite3.Connection) -> dict:
    """Agrégations temporelles (années, mois, semaines, jours, jours de semaine, heures) et métriques détaillées."""
    db_file, cache_id, file_sigs = _quick_db_file_sig(conn)
    clean_conn = bool(db_file and db_file != ":memory:" and conn.total_changes == 0 and not conn.in_transaction)
    if clean_conn:
        with _STATS_CACHE_LOCK:
            fc = _DETAILED_FILE_SIG_CACHE.get(cache_id)
            if fc and fc[0] == file_sigs:
                return copy.deepcopy(fc[1])

    # Évite un second scan complet sur 324k+ lignes si la connexion est propre (signature fichier + O(1) max_rowid/count)
    sig = None
    if clean_conn:
        agg_fast = conn.execute("SELECT COUNT(*), COALESCE(MAX(rowid), 0) FROM processed_files").fetchone()
        sig = (tuple(file_sigs), int(agg_fast[0] or 0), int(agg_fast[1] or 0))
    else:
        cache_id, sig = _compute_stats_signature(conn)

    with _STATS_CACHE_LOCK:
        cached = _DETAILED_STATS_CACHE.get(cache_id)
        if cached and cached[0] == sig:
            if clean_conn:
                _DETAILED_FILE_SIG_CACHE[cache_id] = (file_sigs, copy.deepcopy(cached[1]))
            return copy.deepcopy(cached[1])

    cur = conn.cursor()
    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()}
    anim_sel = "COALESCE(is_animated, 0) AS is_animated" if "is_animated" in cols else "0 AS is_animated"
    dur_sel = "COALESCE(duration_sec, 0) AS duration_sec" if "duration_sec" in cols else "0 AS duration_sec"

    cur.execute(f"""
        SELECT source_path, dest_path, file_size, timestamp, {anim_sel},
               latitude, longitude, album_name, width, height, {dur_sel}
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
    """)

    years: dict[str, dict] = {}
    months: dict[str, dict] = {}
    weeks: dict[str, dict] = {}
    days: dict[str, dict] = {}
    albums_map: dict[str, dict] = {}

    weekdays = [{"idx": i, "label": _DAYS_FR[i], "short": _DAYS_SHORT_FR[i], "count": 0, "bytes": 0} for i in range(7)]
    hours = [{"hour": h, "label": f"{h:02d}h", "count": 0} for h in range(24)]
    season_months = [{"month": m, "label": _MOIS_SHORT_FR[m], "full": _MOIS_FULL_FR[m], "count": 0, "bytes": 0} for m in range(1, 13)]
    resolutions = {"4k": 0, "full_hd": 0, "hd": 0, "sd": 0, "unknown": 0}

    total_files = 0
    total_bytes = 0
    dated_count = 0
    undated_count = 0
    geotagged_count = 0
    albumed_count = 0
    total_video_dur = 0.0
    first_ts = None
    last_ts = None
    largest = None

    for r in cur:
        total_files += 1
        sz = int(r["file_size"] or 0)
        total_bytes += sz
        dp = str(r["dest_path"] or "")
        ext = Path(dp).suffix.lower()
        is_anim = int(r["is_animated"] or 0) == 1
        if is_anim:
            kind = "animated"
        elif ext in VIDEO_EXTS:
            kind = "videos"
        else:
            kind = "photos"

        if kind == "videos":
            total_video_dur += max(0.0, float(r["duration_sec"] or 0.0))

        if largest is None or sz > largest["bytes"]:
            largest = {
                "name": Path(dp).name,
                "dest_path": dp,
                "source_path": r["source_path"],
                "bytes": sz,
                "mb": round(sz / (1024 * 1024), 1),
            }

        lat, lon = r["latitude"], r["longitude"]
        if lat is not None and lon is not None and (abs(float(lat)) > 0.001 or abs(float(lon)) > 0.001):
            geotagged_count += 1

        alb = (r["album_name"] or "").strip()
        if alb:
            albumed_count += 1
            ab = albums_map.get(alb)
            if ab is None:
                ab = {"name": alb, "count": 0, "bytes": 0}
                albums_map[alb] = ab
            ab["count"] += 1
            ab["bytes"] += sz

        w = int(r["width"] or 0)
        h = int(r["height"] or 0)
        max_dim = max(w, h)
        if max_dim >= 3840:
            resolutions["4k"] += 1
        elif max_dim >= 1920:
            resolutions["full_hd"] += 1
        elif max_dim >= 1280:
            resolutions["hd"] += 1
        elif max_dim > 0:
            resolutions["sd"] += 1
        else:
            resolutions["unknown"] += 1

        ts = int(r["timestamp"] or 0)
        if ts <= 0:
            undated_count += 1
            continue

        dated_count += 1
        if first_ts is None or ts < first_ts:
            first_ts = ts
        if last_ts is None or ts > last_ts:
            last_ts = ts

        try:
            dt = datetime.fromtimestamp(ts)
        except Exception:
            undated_count += 1
            dated_count -= 1
            continue

        y_str = f"{dt.year}"
        _acc_period_bucket(years, y_str, y_str, "", f"{y_str}-01-01", f"{y_str}-12-31", sz, kind)

        m_key = f"{dt.year}-{dt.month:02d}"
        m_last = calendar.monthrange(dt.year, dt.month)[1]
        _acc_period_bucket(
            months,
            m_key,
            f"{_MOIS_FULL_FR[dt.month]} {dt.year}",
            _MOIS_SHORT_FR[dt.month],
            f"{m_key}-01",
            f"{m_key}-{m_last:02d}",
            sz,
            kind,
        )

        iso_y, iso_w, _ = dt.isocalendar()
        w_key = f"{iso_y}-S{iso_w:02d}"
        d_only = dt.date()
        mon = d_only - timedelta(days=d_only.weekday())
        sun = mon + timedelta(days=6)
        w_sub = f"{mon.day} {_MOIS_SHORT_FR[mon.month]} – {sun.day} {_MOIS_SHORT_FR[sun.month]}"
        _acc_period_bucket(
            weeks,
            w_key,
            f"Sem. {iso_w:02d} · {iso_y}",
            w_sub,
            mon.isoformat(),
            sun.isoformat(),
            sz,
            kind,
        )

        d_key = d_only.isoformat()
        _acc_period_bucket(
            days,
            d_key,
            f"{dt.day} {_MOIS_FULL_FR[dt.month]} {dt.year}",
            _DAYS_SHORT_FR[d_only.weekday()],
            d_key,
            d_key,
            sz,
            kind,
        )

        weekdays[d_only.weekday()]["count"] += 1
        weekdays[d_only.weekday()]["bytes"] += sz
        hours[dt.hour]["count"] += 1
        season_months[dt.month - 1]["count"] += 1
        season_months[dt.month - 1]["bytes"] += sz

    top_albums = sorted(albums_map.values(), key=lambda x: (-x["count"], -x["bytes"], x["name"]))[:8]
    for ab in top_albums:
        ab["mb"] = round(ab["bytes"] / (1024 * 1024), 1)
        ab["gb"] = round(ab["bytes"] / (1024**3), 2)

    res_payload = {
        "years": _finalize_period_buckets(years),
        "months": _finalize_period_buckets(months),
        "weeks": _finalize_period_buckets(weeks, max_recent=104, top_busy=30),
        "days": _finalize_period_buckets(days, max_recent=90, top_busy=30),
        "weekdays": weekdays,
        "hours": hours,
        "season_months": season_months,
        "top_albums": top_albums,
        "resolutions": resolutions,
        "summary": {
            "total_files": total_files,
            "total_bytes": total_bytes,
            "total_gb": round(total_bytes / (1024**3), 2),
            "avg_mb": round((total_bytes / total_files) / (1024 * 1024), 2) if total_files > 0 else 0.0,
            "dated_count": dated_count,
            "undated_count": undated_count,
            "geotagged_count": geotagged_count,
            "no_gps_count": max(0, total_files - geotagged_count),
            "albumed_count": albumed_count,
            "unorganized_count": max(0, total_files - albumed_count),
            "albums_used_count": len(albums_map),
            "total_video_duration_sec": round(total_video_dur, 1),
            "first_ts": first_ts,
            "last_ts": last_ts,
            "largest_file": largest,
        },
    }
    if db_file and db_file != ":memory:":
        with _STATS_CACHE_LOCK:
            if len(_DETAILED_STATS_CACHE) >= _STATS_CACHE_MAX_ENTRIES and cache_id not in _DETAILED_STATS_CACHE:
                _DETAILED_STATS_CACHE.pop(next(iter(_DETAILED_STATS_CACHE)), None)
            _DETAILED_STATS_CACHE[cache_id] = (sig, res_payload)
            if clean_conn:
                if len(_DETAILED_FILE_SIG_CACHE) >= _STATS_CACHE_MAX_ENTRIES and cache_id not in _DETAILED_FILE_SIG_CACHE:
                    _DETAILED_FILE_SIG_CACHE.pop(next(iter(_DETAILED_FILE_SIG_CACHE)), None)
                _DETAILED_FILE_SIG_CACHE[cache_id] = (file_sigs, copy.deepcopy(res_payload))
    return copy.deepcopy(res_payload)
