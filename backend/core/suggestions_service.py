"""Services métier SQL/batch pour l'onglet Outils & Suggestions intelligentes."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from fastapi import HTTPException

import database
from media_editor import process_image_edits
from media_frames import probe_media_dimensions
from settings_manager import load_settings
import suggestions_engine as sug_ai


def compute_suggestions_summary(
    conn: sqlite3.Connection,
    min_mb: int = 10,
    blur_threshold: float = sug_ai.DEFAULT_BLUR_THRESHOLD,
    min_age_days: int = 90,
    max_gap_hours: int = 6,
) -> dict:
    cur = conn.cursor()
    min_bytes = max(1, int(min_mb)) * 1024 * 1024
    row_large = cur.execute(
        """
        SELECT COUNT(*), COALESCE(SUM(file_size), 0)
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
          AND file_size >= ?
        """,
        (min_bytes,),
    ).fetchone()
    large_count = int(row_large[0] or 0) if row_large else 0
    large_bytes = int(row_large[1] or 0) if row_large else 0

    short_videos_count = int(
        cur.execute(
            """
            SELECT COUNT(*) FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND media_kind = 'video' AND duration_sec IS NOT NULL AND duration_sec > 0 AND duration_sec <= 2.0
            """
        ).fetchone()[0]
        or 0
    )

    row_p = cur.execute(
        """
        SELECT
            COUNT(*) AS total_photos,
            SUM(CASE WHEN blur_score IS NOT NULL THEN 1 ELSE 0 END) AS scanned_blur,
            SUM(CASE WHEN blur_score IS NOT NULL AND blur_score >= 0 AND blur_score < ? THEN 1 ELSE 0 END) AS blur_only,
            SUM(CASE WHEN exposure_score IS NOT NULL AND exposure_score >= 0 AND (exposure_score <= ? OR exposure_score >= ?) THEN 1 ELSE 0 END) AS exposure_bad,
            SUM(CASE WHEN (blur_score IS NOT NULL AND blur_score >= 0 AND blur_score < ?)
                       OR (exposure_score IS NOT NULL AND exposure_score >= 0 AND (exposure_score <= ? OR exposure_score >= ?))
                THEN 1 ELSE 0 END) AS quality_bad,
            SUM(CASE WHEN suggested_rotation IS NOT NULL THEN 1 ELSE 0 END) AS scanned_rot,
            SUM(CASE WHEN suggested_rotation IN (90, 180, 270) THEN 1 ELSE 0 END) AS rotation_count
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
          AND media_kind = 'photo'
        """,
        (
            float(blur_threshold),
            sug_ai.DEFAULT_DARK_EXPOSURE,
            sug_ai.DEFAULT_OVEREXPOSED,
            float(blur_threshold),
            sug_ai.DEFAULT_DARK_EXPOSURE,
            sug_ai.DEFAULT_OVEREXPOSED,
        ),
    ).fetchone()
    total_photos = int(row_p["total_photos"] or 0) if row_p else 0
    blurry_scanned = int(row_p["scanned_blur"] or 0) if row_p else 0
    blur_only_count = int(row_p["blur_only"] or 0) if row_p else 0
    exposure_bad_count = int(row_p["exposure_bad"] or 0) if row_p else 0
    blurry_count = int(row_p["quality_bad"] or 0) if row_p else 0
    rotation_scanned = int(row_p["scanned_rot"] or 0) if row_p else 0
    rotation_count = int(row_p["rotation_count"] or 0) if row_p else 0

    missing_meta_count = int(
        cur.execute(f"SELECT COUNT(*) FROM processed_files WHERE {database.MISSING_META_SQL_CONDITION}").fetchone()[0] or 0
    )

    home_country = str(load_settings().get("home_country", "") or "")
    album_suggestions = sug_ai.compute_album_suggestions(conn, limit=300)
    matched_srcs = {it["source_path"] for it in album_suggestions}
    new_events = sug_ai.compute_new_album_events(conn, exclude_sources=matched_srcs, home_country=home_country, limit=24)
    missing_gps_count = len(sug_ai.compute_missing_gps_suggestions(conn, max_gap_sec=max(1, int(max_gap_hours)) * 3600, limit=300))
    screenshots_count = len(sug_ai.compute_screenshots_suggestions(conn, min_age_days=min_age_days, limit=300))
    people_sug = sug_ai.compute_people_suggestions(conn, limit=50)
    people_merge_count = len(people_sug["merge_pairs"])
    people_unnamed_count = len(people_sug["unnamed_persons"])

    return {
        "albums_count": len(album_suggestions),
        "new_events_count": len(new_events),
        "blurry_count": blurry_count,
        "blur_only_count": blur_only_count,
        "exposure_bad_count": exposure_bad_count,
        "blurry_scanned": blurry_scanned,
        "blurry_total": total_photos,
        "blur_threshold": float(blur_threshold),
        "rotation_count": rotation_count,
        "rotation_scanned": rotation_scanned,
        "rotation_total": total_photos,
        "missing_gps_count": missing_gps_count,
        "people_count": people_merge_count + people_unnamed_count,
        "people_merge_count": people_merge_count,
        "people_unnamed_count": people_unnamed_count,
        "screenshots_count": screenshots_count,
        "large_count": large_count,
        "large_mb": round(large_bytes / (1024 * 1024), 1),
        "short_videos_count": short_videos_count,
        "min_mb": int(min_mb),
        "missing_meta_count": missing_meta_count,
    }


def compute_suggestions_details(
    conn: sqlite3.Connection,
    kind: str,
    min_mb: int = 10,
    blur_threshold: float = sug_ai.DEFAULT_BLUR_THRESHOLD,
    filter_mode: str = "all",
    min_age_days: int = 90,
    max_gap_hours: int = 6,
    mode: str = "large",
    limit: int = 120,
) -> dict:
    clean_kind = (kind or "").strip().lower()
    safe_limit = max(1, min(300, int(limit)))
    cur = conn.cursor()

    if clean_kind == "albums":
        home_country = str(load_settings().get("home_country", "") or "")
        items = sug_ai.compute_album_suggestions(conn, limit=safe_limit)
        matched_srcs = {it["source_path"] for it in items}
        new_events = sug_ai.compute_new_album_events(conn, exclude_sources=matched_srcs, home_country=home_country, limit=16)
        return {"kind": "albums", "total": len(items), "items": items, "new_events": new_events}

    if clean_kind == "blurry":
        meta_row = cur.execute(
            """
            SELECT COUNT(*) AS total_photos,
                   SUM(CASE WHEN blur_score IS NOT NULL THEN 1 ELSE 0 END) AS scanned_photos
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND media_kind = 'photo'
            """
        ).fetchone()
        fm = (filter_mode or "all").strip().lower()
        if fm == "blur":
            cond = "blur_score IS NOT NULL AND blur_score >= 0 AND blur_score < ?"
            params = (float(blur_threshold), safe_limit)
        elif fm == "exposure":
            cond = "exposure_score IS NOT NULL AND exposure_score >= 0 AND (exposure_score <= ? OR exposure_score >= ?)"
            params = (sug_ai.DEFAULT_DARK_EXPOSURE, sug_ai.DEFAULT_OVEREXPOSED, safe_limit)
        else:
            cond = """(
                (blur_score IS NOT NULL AND blur_score >= 0 AND blur_score < ?)
                OR (exposure_score IS NOT NULL AND exposure_score >= 0 AND (exposure_score <= ? OR exposure_score >= ?))
            )"""
            params = (float(blur_threshold), sug_ai.DEFAULT_DARK_EXPOSURE, sug_ai.DEFAULT_OVEREXPOSED, safe_limit)
        cur.execute(
            f"""
            SELECT source_path, dest_path, timestamp, file_size, width, height, blur_score, exposure_score
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND media_kind = 'photo' AND {cond}
            ORDER BY COALESCE(blur_score, 9999) ASC, COALESCE(exposure_score, 128) ASC
            LIMIT ?
            """,
            params,
        )
        items = [dict(r) for r in cur.fetchall()]
        blur_map = {it["source_path"]: float(it["blur_score"]) for it in items if it.get("blur_score") is not None and float(it["blur_score"]) >= 0}
        sharper_sim = sug_ai.find_sharper_similar_sources(conn, blur_map)
        for it in items:
            issues = []
            if it.get("blur_score") is not None and 0 <= float(it["blur_score"]) < float(blur_threshold):
                issues.append("Floue")
            if it.get("exposure_score") is not None and float(it["exposure_score"]) >= 0:
                exp = float(it["exposure_score"])
                if exp <= sug_ai.DEFAULT_DARK_EXPOSURE:
                    issues.append("Trop sombre")
                elif exp >= sug_ai.DEFAULT_OVEREXPOSED:
                    issues.append("Surexposée")
            it["quality_issue"] = " · ".join(issues) if issues else "Qualité faible"
            it["has_sharper_similar"] = it["source_path"] in sharper_sim
        return {
            "kind": "blurry",
            "total": len(items),
            "scanned": int(meta_row["scanned_photos"] or 0) if meta_row else 0,
            "total_photos": int(meta_row["total_photos"] or 0) if meta_row else 0,
            "blur_threshold": float(blur_threshold),
            "filter_mode": fm,
            "items": items,
        }

    if clean_kind == "rotation":
        meta_row = cur.execute(
            """
            SELECT COUNT(*) AS total_photos,
                   SUM(CASE WHEN suggested_rotation IS NOT NULL THEN 1 ELSE 0 END) AS scanned_photos
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND media_kind = 'photo'
            """
        ).fetchone()
        cur.execute(
            """
            SELECT source_path, dest_path, timestamp, file_size, width, height, suggested_rotation, rotation_reason
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND media_kind = 'photo'
              AND suggested_rotation IN (90, 180, 270)
            ORDER BY COALESCE(timestamp, 0) DESC
            LIMIT ?
            """,
            (safe_limit,),
        )
        items = [dict(r) for r in cur.fetchall()]
        return {
            "kind": "rotation",
            "total": len(items),
            "scanned": int(meta_row["scanned_photos"] or 0) if meta_row else 0,
            "total_photos": int(meta_row["total_photos"] or 0) if meta_row else 0,
            "items": items,
        }

    if clean_kind == "missing_gps":
        items = sug_ai.compute_missing_gps_suggestions(conn, max_gap_sec=max(1, int(max_gap_hours)) * 3600, limit=safe_limit)
        return {"kind": "missing_gps", "total": len(items), "max_gap_hours": int(max_gap_hours), "items": items}

    if clean_kind == "people":
        data = sug_ai.compute_people_suggestions(conn, limit=safe_limit)
        total = len(data["merge_pairs"]) + len(data["unnamed_persons"])
        return {"kind": "people", "total": total, "items": [], **data}

    if clean_kind == "screenshots":
        items = sug_ai.compute_screenshots_suggestions(conn, min_age_days=min_age_days, limit=safe_limit)
        return {"kind": "screenshots", "total": len(items), "min_age_days": int(min_age_days), "items": items}

    if clean_kind == "large":
        m = (mode or "large").strip().lower()
        if m == "short_videos":
            cur.execute(
                """
                SELECT source_path, dest_path, timestamp, file_size, width, height, duration_sec, album_name
                FROM processed_files
                WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
                  AND media_kind = 'video' AND duration_sec IS NOT NULL AND duration_sec > 0 AND duration_sec <= 2.0
                ORDER BY duration_sec ASC, COALESCE(file_size, 0) DESC
                LIMIT ?
                """,
                (safe_limit,),
            )
            items = [dict(r) for r in cur.fetchall()]
            return {"kind": "large", "mode": "short_videos", "total": len(items), "items": items}

        min_bytes = max(1, int(min_mb)) * 1024 * 1024
        cur.execute(
            """
            SELECT source_path, dest_path, timestamp, file_size, width, height, duration_sec, album_name
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
              AND COALESCE(file_size, 0) >= ?
            ORDER BY COALESCE(file_size, 0) DESC
            LIMIT ?
            """,
            (min_bytes, safe_limit),
        )
        items = [dict(r) for r in cur.fetchall()]
        return {"kind": "large", "mode": "large", "total": len(items), "min_mb": int(min_mb), "items": items}

    if clean_kind == "missing_meta":
        cur.execute(
            f"""
            SELECT source_path, dest_path, timestamp, modified_at, status, file_size, width, height, album_name
            FROM processed_files
            WHERE {database.MISSING_META_SQL_CONDITION}
            ORDER BY dest_path ASC
            LIMIT ?
            """,
            (safe_limit,),
        )
        items = [dict(r) for r in cur.fetchall()]
        return {"kind": "missing_meta", "total": len(items), "items": items}

    raise HTTPException(status_code=400, detail=f"Type de suggestion inconnu: {kind}")


def scan_blur_batch(conn: sqlite3.Connection, force: bool = False, limit: int = 400, blur_threshold: float = sug_ai.DEFAULT_BLUR_THRESHOLD) -> dict:
    cur = conn.cursor()
    blur_filter = "" if force else "AND (blur_score IS NULL OR exposure_score IS NULL)"
    rows = cur.execute(
        f"""
        SELECT source_path, dest_path
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
          AND media_kind = 'photo' {blur_filter}
        ORDER BY COALESCE(timestamp, 0) DESC
        LIMIT ?
        """,
        (max(1, min(1000, int(limit))),),
    ).fetchall()

    scanned_now = 0
    for r in rows:
        actual = database.resolve_actual_path(r["dest_path"], restrict_to_library=True)
        score, exp = sug_ai.compute_blur_and_exposure(actual) if actual else (-1.0, -1.0)
        if score is None:
            score, exp = -1.0, -1.0
        cur.execute("UPDATE processed_files SET blur_score = ?, exposure_score = ? WHERE source_path = ?", (score, exp, r["source_path"]))
        scanned_now += 1
    conn.commit()

    st = cur.execute(
        """
        SELECT
            SUM(CASE WHEN blur_score IS NULL OR exposure_score IS NULL THEN 1 ELSE 0 END) AS remaining,
            SUM(CASE WHEN (blur_score IS NOT NULL AND blur_score >= 0 AND blur_score < ?)
                       OR (exposure_score IS NOT NULL AND exposure_score >= 0 AND (exposure_score <= ? OR exposure_score >= ?))
                THEN 1 ELSE 0 END) AS blurry_count
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
          AND media_kind = 'photo'
        """,
        (float(blur_threshold), sug_ai.DEFAULT_DARK_EXPOSURE, sug_ai.DEFAULT_OVEREXPOSED),
    ).fetchone()
    return {
        "scanned_now": scanned_now,
        "remaining": int(st["remaining"] or 0) if st else 0,
        "blurry_count": int(st["blurry_count"] or 0) if st else 0,
    }


def apply_gps_batch(conn: sqlite3.Connection, items: list) -> list[dict]:
    cur = conn.cursor()
    updated_files: list[dict] = []
    for entry in items:
        row = cur.execute("SELECT dest_path FROM processed_files WHERE source_path = ?", (entry.source_path,)).fetchone()
        if not row:
            continue
        cur.execute(
            "UPDATE processed_files SET latitude = ?, longitude = ? WHERE source_path = ?",
            (float(entry.latitude), float(entry.longitude), entry.source_path),
        )
        updated_files.append(database.build_file_entry(row["dest_path"]))
    conn.commit()
    return updated_files


def scan_rotation_batch(conn: sqlite3.Connection, force: bool = False, limit: int = 400) -> dict:
    cur = conn.cursor()
    rot_filter = "" if force else "AND suggested_rotation IS NULL"
    rows = cur.execute(
        f"""
        SELECT source_path, dest_path
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
          AND media_kind = 'photo' {rot_filter}
        ORDER BY COALESCE(timestamp, 0) DESC
        LIMIT ?
        """,
        (max(1, min(1000, int(limit))),),
    ).fetchall()

    scanned_now = 0
    for r in rows:
        actual = database.resolve_actual_path(r["dest_path"], restrict_to_library=True)
        rot, reason = sug_ai.detect_rotation_suggestion(actual) if actual else (-1, "")
        cur.execute(
            "UPDATE processed_files SET suggested_rotation = ?, rotation_reason = ? WHERE source_path = ?",
            (rot, reason or None, r["source_path"]),
        )
        scanned_now += 1
    conn.commit()

    st = cur.execute(
        """
        SELECT
            SUM(CASE WHEN suggested_rotation IS NULL THEN 1 ELSE 0 END) AS remaining,
            SUM(CASE WHEN suggested_rotation IN (90, 180, 270) THEN 1 ELSE 0 END) AS rotation_count
        FROM processed_files
        WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
          AND media_kind = 'photo'
        """
    ).fetchone()
    return {
        "scanned_now": scanned_now,
        "remaining": int(st["remaining"] or 0) if st else 0,
        "rotation_count": int(st["rotation_count"] or 0) if st else 0,
    }


def apply_rotation_batch(conn: sqlite3.Connection, items: list) -> tuple[list[dict], list[dict]]:
    cur = conn.cursor()
    rotated_files: list[dict] = []
    failed_files: list[dict] = []
    for entry in items:
        rot = int(entry.rotate) % 360
        row = cur.execute(
            "SELECT source_path, dest_path, timestamp FROM processed_files WHERE source_path = ?",
            (entry.source_path,),
        ).fetchone()
        if not row:
            continue
        actual = database.resolve_actual_path(row["dest_path"], restrict_to_library=True)
        if not actual:
            failed_files.append({"path": str(row["dest_path"]).replace("\\", "/"), "name": Path(row["dest_path"]).name, "reason": "Fichier introuvable"})
            continue

        if rot not in (90, 180, 270):
            cur.execute("UPDATE processed_files SET suggested_rotation = 0, rotation_reason = NULL WHERE source_path = ?", (entry.source_path,))
            continue

        try:
            out_p = process_image_edits(actual, {"rotate": rot}, overwrite=True, timestamp=row["timestamp"])
            w_new, h_new = probe_media_dimensions(out_p)
            fsize = out_p.stat().st_size if out_p.exists() else 0
            cur.execute(
                """
                UPDATE processed_files
                SET file_size = ?, width = COALESCE(?, width), height = COALESCE(?, height),
                    suggested_rotation = 0, rotation_reason = NULL, blake3_hash = NULL
                WHERE source_path = ?
                """,
                (fsize, w_new, h_new, entry.source_path),
            )
            rotated_files.append(database.build_file_entry(str(out_p)))
        except Exception as e:
            failed_files.append({"path": str(actual).replace("\\", "/"), "name": actual.name, "reason": str(e)[:240]})

    conn.commit()
    return rotated_files, failed_files
