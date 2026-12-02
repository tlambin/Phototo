import os
import re
import json
import threading
import time
import shutil
import uuid
from pathlib import Path
from datetime import datetime, timezone, timedelta
from urllib.parse import unquote

import exiftool
from fastapi import APIRouter, HTTPException, File, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from settings_manager import get_configured_timezone, is_online_updates_enabled
from library_manager import load_libraries, get_library_tech_dir
from pipeline_runner import STATE
from database import MISSING_META_SQL_CONDITION, get_active_db_and_dest, get_db, is_path_in_library, resolve_actual_path, log_library_action, build_file_entry
from media_editor import (
    FONT_EXTS,
    get_system_font_dirs,
    list_system_fonts,
    process_image_edits,
    process_video_edits,
    render_inpaint_preview_bytes,
    render_inpaint_preview_with_meta,
)
from ai_inpaint import get_ai_inpaint_status, start_lama_install
from ai_bg_remove import get_ai_bg_remove_status, start_bg_remove_install
from media_frames import IMAGE_EXTS, VIDEO_EXTS, probe_media_dimensions, _probe_with_shared_exiftool
import fusion_takeout_complet as fusion

router = APIRouter()


class BatchMetadataUpdatePayload(BaseModel):
    source_paths: list[str]
    start_datetime_iso: str | None = None
    utc_offset: str | None = None
    time_sequence_mode: str = "PRESERVE_GAPS"
    step_seconds: int = 15
    latitude: float | None = None
    longitude: float | None = None
    description: str | None = None


def _parse_utc_offset_str(raw: str | None) -> timezone | None:
    if not raw:
        return None
    txt = str(raw).strip().upper()
    if txt in ("Z", "UTC", "GMT", "UTC+0", "UTC-0"):
        return timezone.utc
    txt = txt.replace("UTC", "").replace("GMT", "").strip()
    m = re.match(r'^([+-])(\d{1,2})(?::?(\d{2}))?$', txt)
    if not m:
        return None
    sign = 1 if m.group(1) == "+" else -1
    hh = int(m.group(2))
    mm = int(m.group(3) or 0)
    if hh > 14 or mm >= 60:
        return None
    return timezone(timedelta(hours=hh, minutes=mm) * sign)


class BatchMetadataStripPayload(BaseModel):
    source_paths: list[str]
    strip_gps: bool = False
    strip_all_exif: bool = False


class MediaStudioEditPayload(BaseModel):
    source_path: str
    overwrite: bool = False
    auto_orient: bool = True
    crop: dict | None = None
    rotate: int = 0
    straighten: float = 0.0
    flip_h: bool = False
    flip_v: bool = False
    brightness: float = 1.0
    contrast: float = 1.0
    saturation: float = 1.0
    sharpness: float = 1.0
    warmth: float = 0.0
    tint: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    fade: float = 0.0
    grain: float = 0.0
    vignette: float = 0.0
    text_overlay: dict | None = None
    text_layers: list[dict] = []
    image_overlays: list[dict] = []
    extra_clips: list[dict] = []
    inpaint_boxes: list[dict] = []
    inpaint_strokes: list[dict] = []
    glare_strokes: list[dict] = []
    redeye_strokes: list[dict] = []
    blemish_strokes: list[dict] = []
    bg_remove: dict | None = None
    auto_retouch: dict | None = None
    border: dict | None = None
    draw_layer_png: str | None = None
    blur_mask_png: str | None = None
    blur_strokes: list[dict] = []
    pixel_mask_png: str | None = None
    pixel_strokes: list[dict] = []
    video_action: str = "EDIT"
    start_sec: float = 0.0
    end_sec: float = 0.0
    split_time_sec: float = 5.0
    speed: float = 1.0
    mute_audio: bool = False
    custom_audio_path: str | None = None
    audio_mix_mode: str = "replace"
    audio_volume: float = 1.0
    original_audio_volume: float = 1.0


@router.get("/api/metadata/missing_report")
def api_missing_metadata_report(page: int = 1, limit: int = 54):
    safe_page = max(1, int(page))
    safe_limit = max(1, min(500, int(limit)))
    conn = get_db()
    try:
        cur = conn.cursor()
        offset = (safe_page - 1) * safe_limit
        cur.execute(f"SELECT COUNT(*) FROM processed_files WHERE {MISSING_META_SQL_CONDITION}")
        total = cur.fetchone()[0]

        cur.execute(f"""
            SELECT source_path, dest_path, timestamp, status, album_name, file_size
            FROM processed_files
            WHERE {MISSING_META_SQL_CONDITION}
            ORDER BY dest_path ASC
            LIMIT ? OFFSET ?
        """, (safe_limit, offset))
        items = [dict(r) for r in cur.fetchall()]
        return {"total": total, "items": items, "page": safe_page, "total_pages": max(1, (total + safe_limit - 1) // safe_limit)}
    finally:
        conn.close()


@router.post("/api/metadata/retry_recovery")
def api_retry_metadata_recovery():
    _, active_dest = get_active_db_and_dest()
    lib_cfg = load_libraries()
    active_lib = lib_cfg.get("libraries", {}).get(lib_cfg.get("active_library"), {})
    source_roots = active_lib.get("source_paths") or []
    fusion._DIR_JSON_CACHE.clear()
    fusion._MIRROR_DIRS_CACHE.clear()
    fusion._GLOBAL_JSON_INDEX_CACHE.clear()
    fusion._GLOBAL_JSON_PREFIX_INDEX_CACHE.clear()

    # Phase 1 : lecture SQLite courte avant E/S disque & ExifTool
    conn = get_db()
    try:
        rows = [dict(r) for r in conn.execute(f"""
            SELECT source_path, dest_path, timestamp, status, latitude, longitude, is_favorite, album_name
            FROM processed_files
            WHERE {MISSING_META_SQL_CONDITION}
        """).fetchall()]
    finally:
        conn.close()

    repaired = 0
    still_missing = 0
    STATE.missing_meta_files.clear()
    db_repaired_updates: list[tuple] = []
    db_still_missing_srcs: list[tuple] = []

    try:
        with fusion._create_exiftool_helper() as et:
            for r in rows:
                curr_p = Path(r["dest_path"])
                if not curr_p.exists():
                    continue

                new_ts = None
                new_lat = r["latitude"] if (r["latitude"] is not None and abs(r["latitude"]) > 1e-7) else None
                new_lon = r["longitude"] if (r["longitude"] is not None and abs(r["longitude"]) > 1e-7) else None
                new_alt = None
                new_desc = None
                new_fav = bool(r.get("is_favorite"))
                new_status = "no_metadata"
                src_p = Path(r["source_path"])
                jp = None
                if src_p.exists():
                    jp = fusion.find_matching_json(src_p, extra_roots=source_roots)
                elif source_roots:
                    jp = fusion.find_matching_json(curr_p, extra_roots=source_roots)
                if jp:
                    jmeta = fusion.extract_takeout_json_metadata(jp)
                    if jmeta["timestamp"]:
                        new_ts = jmeta["timestamp"]
                        new_status = "json_matched"
                    if new_lat is None and jmeta["lat"] is not None and jmeta["lon"] is not None:
                        new_lat, new_lon, new_alt = jmeta["lat"], jmeta["lon"], jmeta["alt"]
                    new_desc = jmeta["description"]
                    if jmeta["is_favorite"]:
                        new_fav = True

                if not new_ts:
                    fn_ts = fusion.extract_date_from_filename(curr_p.name) or (fusion.extract_date_from_filename(src_p.name) if src_p.exists() else None)
                    if fn_ts:
                        new_ts = fn_ts
                        new_status = "filename_date"

                if new_ts and new_ts > 0:
                    t_info = fusion.resolve_datetime_with_dst(new_ts, new_lat, new_lon)
                    dt_loc = t_info["dt_local"]
                    clean_orig_stem = re.sub(r'^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_', '', curr_p.stem)
                    new_folder = active_dest / str(dt_loc.year) / fusion.MOIS_FR[dt_loc.month]
                    new_folder.mkdir(parents=True, exist_ok=True)
                    new_prefix = dt_loc.strftime("%Y-%m-%d_%H-%M-%S")
                    new_dest = new_folder / f"{new_prefix}_{clean_orig_stem}{curr_p.suffix}"

                    counter = 1
                    while new_dest.exists() and new_dest.resolve() != curr_p.resolve():
                        new_dest = new_folder / f"{new_prefix}_{clean_orig_stem}_{counter}{curr_p.suffix}"
                        counter += 1

                    moved_ok = True
                    final_dest = curr_p
                    try:
                        if new_dest.resolve() != curr_p.resolve():
                            shutil.move(curr_p, new_dest)
                        final_dest = new_dest
                    except Exception:
                        moved_ok = False

                    if not moved_ok:
                        STATE.add_missing_meta_file(str(curr_p))
                        still_missing += 1
                        continue

                    try:
                        is_vid = final_dest.suffix.lower() in VIDEO_EXTS
                        tags = fusion.build_exiftool_tags(
                            time_info=t_info,
                            is_video=is_vid,
                            ext_lower=final_dest.suffix.lower(),
                            lat=new_lat,
                            lon=new_lon,
                            alt=new_alt,
                            description=new_desc,
                            is_favorite=new_fav,
                            album_name=r.get("album_name"),
                        )
                        fusion.write_tags_resilient(et, final_dest, tags, is_video=is_vid)
                        os.utime(final_dest, (new_ts, new_ts))
                    except Exception:
                        pass

                    new_fsize = final_dest.stat().st_size if final_dest.exists() else 0
                    db_repaired_updates.append((
                        str(final_dest), str(final_dest), new_ts, new_status,
                        new_lat, new_lon, 1 if new_fav else 0, new_fsize,
                        r["source_path"],
                    ))
                    repaired += 1
                else:
                    db_still_missing_srcs.append((r["source_path"],))
                    STATE.add_missing_meta_file(str(curr_p))
                    still_missing += 1

        # Phase 2 : commit SQLite court sans E/S lente
        if db_repaired_updates or db_still_missing_srcs:
            conn_w = get_db()
            try:
                cur_w = conn_w.cursor()
                if db_repaired_updates:
                    cur_w.executemany(
                        """UPDATE processed_files
                           SET dest_path=?, original_dest_path=?, timestamp=?, status=?,
                               latitude=?, longitude=?, is_favorite=?, file_size=?
                           WHERE source_path=?""",
                        db_repaired_updates,
                    )
                if db_still_missing_srcs:
                    cur_w.executemany("UPDATE processed_files SET status='no_metadata' WHERE source_path=?", db_still_missing_srcs)
                conn_w.commit()
            finally:
                conn_w.close()
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass
        return {"status": "ok", "repaired": repaired, "still_missing": still_missing}
    finally:
        fusion._DIR_JSON_CACHE.clear()
        fusion._MIRROR_DIRS_CACHE.clear()
        fusion._GLOBAL_JSON_INDEX_CACHE.clear()
        fusion._GLOBAL_JSON_PREFIX_INDEX_CACHE.clear()


@router.get("/api/metadata/inspect")
def api_inspect_metadata(source_path: str):
    conn = get_db()
    try:
        cur = conn.cursor()
        src_clean = unquote(source_path)
        pf_cols = ", ".join(
            r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()
            if r[1] != "clip_embedding"
        )
        row = cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE source_path = ?", (source_path,)).fetchone()
        if not row:
            row = cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE source_path = ?", (src_clean,)).fetchone()
        if not row:
            row = cur.execute(f"SELECT {pf_cols} FROM processed_files WHERE dest_path = ? OR dest_path = ?", (source_path, src_clean)).fetchone()
        if not row:
            raise HTTPException(404, "Média introuvable")

        d = {k: v for k, v in dict(row).items() if not isinstance(v, (bytes, bytearray, memoryview))}
        raw_vis_json = d.pop("visual_suggestions_json", None)
        try:
            d["visual_suggestions"] = json.loads(raw_vis_json) if raw_vis_json else []
        except Exception:
            d["visual_suggestions"] = []
        src_clean = d["source_path"]
        tz = get_configured_timezone()
        try:
            dt_local = (
                datetime.fromtimestamp(float(d["timestamp"]), tz=timezone.utc).astimezone(tz)
                if d.get("timestamp") else datetime.now(tz)
            )
        except (OSError, ValueError, OverflowError, TypeError):
            dt_local = datetime.now(tz)
        d["datetime_local_iso"] = dt_local.strftime("%Y-%m-%dT%H:%M:%S") if d.get("timestamp") else ""
        off = dt_local.utcoffset()
        total_mins = int(off.total_seconds() // 60) if off else 0
        sign = "+" if total_mins >= 0 else "-"
        hh, mm = divmod(abs(total_mins), 60)
        d["utc_offset_label"] = f"UTC{sign}{hh}" if mm == 0 else f"UTC{sign}{hh}:{mm:02d}"
        d["timezone"] = getattr(tz, "key", str(tz))

        alb_tokens = [a.strip() for a in (d.get("album_name") or "").split(",") if a.strip()]
        albums_info = []
        if alb_tokens:
            albums_table: dict[str, dict] = {}
            try:
                for r in cur.execute("SELECT album_id, name, full_path, cover_path FROM albums").fetchall():
                    albums_table[r["full_path"]] = dict(r)
            except Exception:
                albums_table = {}

            alb_stats = {a: {"count": 0, "cover_path": None, "max_ts": -1} for a in alb_tokens}
            like_clauses = []
            like_params = []
            for alb_fp in alb_tokens:
                esc = alb_fp.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                like_clauses.append("album_name LIKE ? ESCAPE '\\'")
                like_params.append(f"%{esc}%")
            cur.execute(
                f"""
                SELECT album_name, dest_path, timestamp
                FROM processed_files
                WHERE is_duplicate = 0 AND is_trashed = 0 AND album_name IS NOT NULL AND album_name != ''
                  AND ({' OR '.join(like_clauses)})
                """,
                tuple(like_params),
            )
            for r in cur.fetchall():
                row_tokens = [t.strip() for t in (r["album_name"] or "").split(",") if t.strip()]
                ts = r["timestamp"] or 0
                for alb_fp in alb_tokens:
                    prefix = alb_fp + "/"
                    if any(t == alb_fp or t.startswith(prefix) for t in row_tokens):
                        st = alb_stats[alb_fp]
                        st["count"] += 1
                        if ts >= st["max_ts"] or not st["cover_path"]:
                            st["max_ts"] = ts
                            st["cover_path"] = r["dest_path"]

            for alb_fp in alb_tokens:
                ar = albums_table.get(alb_fp)
                st = alb_stats.get(alb_fp, {"count": 0, "cover_path": None})
                cov = (ar.get("cover_path") if ar else None) or st["cover_path"] or d.get("dest_path") or ""
                albums_info.append({
                    "name": alb_fp,
                    "display_name": (ar["name"] if ar and ar.get("name") else alb_fp.split("/")[-1]),
                    "album_id": ar["album_id"] if ar else None,
                    "cover_path": cov,
                    "count": st["count"] or 1,
                })

        d["albums"] = albums_info
        d["album_count"] = albums_info[0]["count"] if albums_info else 0

        cur.execute("""
            SELECT f.face_id, f.thumb_path, f.person_id, COALESCE(p.name, 'Inconnu') as name,
                   COALESCE(pc.thumb_path, f.thumb_path) as person_thumb_path
            FROM faces f
            LEFT JOIN persons p ON f.person_id = p.person_id
            LEFT JOIN faces pc ON p.cover_face_id = pc.face_id
            WHERE f.source_path = ? OR f.dest_path = ?
        """, (src_clean, d.get("dest_path") or ""))
        d["faces"] = [dict(r) for r in cur.fetchall()]
        try:
            d["smart_categories"] = [
                dict(r) for r in cur.execute("""
                    SELECT sc.category_id, sc.name, mc.assigned_by, mc.score
                    FROM media_categories mc
                    JOIN smart_categories sc ON sc.category_id = mc.category_id
                    WHERE mc.source_path = ?
                    ORDER BY mc.score DESC, sc.name ASC
                """, (src_clean,)).fetchall()
            ]
        except Exception:
            d["smart_categories"] = []

        d["location_city"] = ""
        d["location_label"] = ""
        if d.get("latitude") and d.get("longitude") and (d["latitude"] != 0 or d["longitude"] != 0):
            try:
                geo_row = cur.execute(
                    "SELECT city, display_label FROM geocode_cache WHERE lat_key = ? AND lon_key = ?",
                    (round(float(d["latitude"]), 2), round(float(d["longitude"]), 2)),
                ).fetchone()
                if geo_row:
                    d["location_city"] = (geo_row["city"] or "").strip()
                    d["location_label"] = (geo_row["display_label"] or d["location_city"]).strip()
            except Exception:
                pass
    finally:
        conn.close()

    camera_model = ""
    lens_specs = ""
    description = ""
    file_tz = None
    actual_p = resolve_actual_path(d.get("dest_path") or "", restrict_to_library=True)
    if actual_p and actual_p.exists():
        try:
            meta_list = _probe_with_shared_exiftool(actual_p) or []
            if meta_list:
                    m = meta_list[0]
                    raw_off = (
                        m.get("EXIF:OffsetTimeOriginal")
                        or m.get("EXIF:OffsetTime")
                        or m.get("EXIF:OffsetTimeDigitized")
                    )
                    if not raw_off:
                        for dt_key in ("Keys:CreationDate", "QuickTime:CreationDate", "EXIF:DateTimeOriginal"):
                            val = str(m.get(dt_key) or "").strip()
                            off_m = re.search(r'(Z|[+-]\d{2}:?\d{2})$', val)
                            if off_m:
                                raw_off = off_m.group(1)
                                break
                    file_tz = _parse_utc_offset_str(raw_off)
                    make = str(m.get("EXIF:Make") or m.get("QuickTime:Make") or "").strip()
                    model = str(m.get("EXIF:Model") or m.get("QuickTime:Model") or "").strip()
                    if model and make and not model.lower().startswith(make.lower()):
                        camera_model = f"{make} {model}"
                    else:
                        camera_model = model or make

                    fnum = m.get("EXIF:FNumber")
                    exp = m.get("EXIF:ExposureTime")
                    fl = m.get("EXIF:FocalLength")
                    iso = m.get("EXIF:ISO")
                    parts = []
                    if fnum:
                        parts.append(f"f/{round(float(fnum), 1)}".replace(".", ","))
                    if exp:
                        exp_f = float(exp)
                        parts.append(f"1/{int(round(1.0 / exp_f))}" if 0 < exp_f < 1 else f"{exp_f}s")
                    if fl:
                        parts.append(f"{round(float(fl), 1)} mm".replace(".", ","))
                    if iso:
                        parts.append(f"{iso} ISO")
                    lens_specs = " ".join(parts)
                    description = str(m.get("EXIF:ImageDescription") or m.get("XMP:Description") or "").strip()

                    if not d.get("width") or not d.get("height"):
                        w_val = m.get("File:ImageWidth") or m.get("EXIF:ExifImageWidth") or m.get("EXIF:ImageWidth") or m.get("QuickTime:ImageWidth") or m.get("PNG:ImageWidth") or 0
                        h_val = m.get("File:ImageHeight") or m.get("EXIF:ExifImageHeight") or m.get("EXIF:ImageHeight") or m.get("QuickTime:ImageHeight") or m.get("PNG:ImageHeight") or 0
                        if w_val and h_val:
                            d["width"] = int(w_val)
                            d["height"] = int(h_val)
        except Exception:
            pass

        if (not d.get("width") or not d.get("height")):
            try:
                from PIL import Image
                with Image.open(actual_p) as im:
                    d["width"], d["height"] = im.size
            except Exception:
                pass
        if not d.get("file_size"):
            try:
                d["file_size"] = actual_p.stat().st_size
            except Exception:
                pass

    eff_tz = file_tz or tz
    try:
        dt_eff = (
            datetime.fromtimestamp(float(d["timestamp"]), tz=timezone.utc).astimezone(eff_tz)
            if d.get("timestamp") else datetime.now(eff_tz)
        )
    except (OSError, ValueError, OverflowError, TypeError):
        dt_eff = datetime.now(eff_tz)
    d["datetime_local_iso"] = dt_eff.strftime("%Y-%m-%dT%H:%M:%S") if d.get("timestamp") else ""
    off = dt_eff.utcoffset()
    total_mins = int(off.total_seconds() // 60) if off else 0
    sign = "+" if total_mins >= 0 else "-"
    hh, mm = divmod(abs(total_mins), 60)
    d["utc_offset_label"] = f"UTC{sign}{hh}" if mm == 0 else f"UTC{sign}{hh}:{mm:02d}"
    d["file_utc_offset"] = f"{sign}{hh:02d}:{mm:02d}"
    default_tz_time_label = ""
    if d.get("timestamp"):
        try:
            dt_def = datetime.fromtimestamp(float(d["timestamp"]), tz=timezone.utc).astimezone(tz)
            def_off = dt_def.utcoffset()
            if def_off != off:
                d_mins = int(def_off.total_seconds() // 60) if def_off else 0
                d_sgn = "+" if d_mins >= 0 else "-"
                dh, dm = divmod(abs(d_mins), 60)
                def_utc = f"UTC{d_sgn}{dh}" if dm == 0 else f"UTC{d_sgn}{dh}:{dm:02d}"
                time_part = dt_def.strftime("%Hh%M") if dt_def.date() == dt_eff.date() else dt_def.strftime("%d/%m %Hh%M")
                default_tz_time_label = f"({time_part} {def_utc})"
        except (OSError, ValueError, OverflowError, TypeError):
            pass
    d["default_tz_time_label"] = default_tz_time_label
    d["camera_model"] = camera_model or "Appareil standard"
    d["lens_specs"] = lens_specs
    d["description"] = description
    return d


@router.post("/api/metadata/batch_update")
def api_batch_update_metadata(payload: BatchMetadataUpdatePayload):
    if not payload.source_paths:
        return {"status": "updated"}
    tz = get_configured_timezone()
    custom_tz = _parse_utc_offset_str(payload.utc_offset)
    target_tz = custom_tz or tz

    conn = get_db()
    rows_map: dict[str, dict] = {}
    try:
        cur = conn.cursor()
        for i in range(0, len(payload.source_paths), 900):
            chunk = payload.source_paths[i : i + 900]
            ph = ",".join("?" for _ in chunk)
            cur.execute(
                f"SELECT source_path, dest_path, timestamp, latitude, longitude FROM processed_files WHERE source_path IN ({ph})",
                chunk,
            )
            for r in cur.fetchall():
                rows_map[r["source_path"]] = dict(r)
    finally:
        conn.close()

    ordered = [rows_map[s] for s in payload.source_paths if s in rows_map]
    base_new_ts = None
    if payload.start_datetime_iso:
        dt_parsed = datetime.fromisoformat(payload.start_datetime_iso)
        if dt_parsed.tzinfo is None:
            dt_parsed = dt_parsed.replace(tzinfo=target_tz)
        base_new_ts = int(dt_parsed.timestamp())
    first_orig_ts = ordered[0]["timestamp"] if ordered else 0

    updated_meta_files: list[dict] = []
    failed_meta_files: list[dict] = []
    db_updates: list[tuple] = []

    with exiftool.ExifToolHelper(common_args=["-n", "-charset", "utf8", "-charset", "filename=utf8", "-charset", "iptc=utf8"], encoding="utf-8") as et:
        for idx, item in enumerate(ordered):
            raw_dp = item.get("dest_path") or ""
            curr_p = resolve_actual_path(raw_dp, restrict_to_library=True)
            if not curr_p or not curr_p.exists():
                failed_meta_files.append({"path": str(raw_dp).replace("\\", "/"), "name": Path(raw_dp or item["source_path"]).name, "reason": "Fichier introuvable sur le disque"})
                continue
            new_ts = item["timestamp"]
            if base_new_ts is not None:
                if payload.time_sequence_mode == "SAME" or idx == 0:
                    new_ts = base_new_ts
                elif payload.time_sequence_mode == "FIXED_STEP":
                    new_ts = base_new_ts + (idx * max(1, payload.step_seconds))
                else:
                    orig_t = item["timestamp"]
                    new_ts = (base_new_ts + (orig_t - first_orig_ts)) if (orig_t is not None and first_orig_ts is not None and orig_t >= first_orig_ts) else (base_new_ts + idx * max(1, payload.step_seconds))

            new_lat = payload.latitude if payload.latitude is not None else item["latitude"]
            new_lon = payload.longitude if payload.longitude is not None else item["longitude"]
            is_vid = curr_p.suffix.lower() in VIDEO_EXTS
            t_info = None
            if new_ts is not None and new_ts != 0:
                if custom_tz is not None:
                    dt_utc = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=int(new_ts))
                    dt_c = dt_utc.astimezone(custom_tz)
                    off = dt_c.utcoffset()
                    t_mins = int(off.total_seconds() // 60) if off else 0
                    sgn = "+" if t_mins >= 0 else "-"
                    oh, om = divmod(abs(t_mins), 60)
                    off_str = f"{sgn}{oh:02d}:{om:02d}"
                    t_info = {
                        "exif_local_str": dt_c.strftime("%Y:%m:%d %H:%M:%S"),
                        "offset_str": off_str,
                        "exif_utc_str": dt_utc.strftime("%Y:%m:%d %H:%M:%S"),
                        "iso_local_with_tz": dt_c.strftime("%Y-%m-%dT%H:%M:%S") + off_str,
                    }
                else:
                    t_info = fusion.resolve_datetime_with_dst(new_ts, new_lat, new_lon)

            tags = fusion.build_exiftool_tags(
                time_info=t_info,
                is_video=is_vid,
                ext_lower=curr_p.suffix.lower(),
                lat=payload.latitude if (payload.latitude is not None and payload.longitude is not None) else None,
                lon=payload.longitude if (payload.latitude is not None and payload.longitude is not None) else None,
                description=payload.description,
            )

            exif_err = None
            if tags:
                ok_meta, w_err = fusion.write_tags_resilient(et, curr_p, tags, is_video=is_vid)
                if not ok_meta:
                    exif_err = w_err or "Échec écriture métadonnées"
            if new_ts is not None and new_ts != 0:
                try:
                    os.utime(curr_p, (new_ts, new_ts))
                except OSError:
                    pass
            db_updates.append((new_ts, new_lat, new_lon, item["source_path"]))
            if exif_err:
                failed_meta_files.append({"path": str(curr_p).replace("\\", "/"), "name": curr_p.name, "reason": exif_err[:240]})
            else:
                updated_meta_files.append(build_file_entry(str(curr_p)))

    if db_updates:
        conn_w = get_db()
        try:
            conn_w.executemany(
                "UPDATE processed_files SET timestamp=?, latitude=?, longitude=? WHERE source_path=?",
                db_updates,
            )
            conn_w.commit()
        finally:
            conn_w.close()
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass
    if updated_meta_files or failed_meta_files:
        log_library_action(
            "METADATA_EDIT",
            "Métadonnées modifiées",
            f"{len(updated_meta_files)} fichier(s) mis à jour" + (f", {len(failed_meta_files)} échec(s)" if failed_meta_files else ""),
            status="error" if (failed_meta_files and not updated_meta_files) else ("partial" if failed_meta_files else "success"),
            reason=f"{len(failed_meta_files)} erreur(s) ExifTool" if failed_meta_files else "",
            total_items=len(ordered),
            success_count=len(updated_meta_files),
            files=updated_meta_files,
            failed_files=failed_meta_files,
        )
    return {"status": "updated"}


@router.post("/api/metadata/batch_strip")
def api_batch_strip_metadata(payload: BatchMetadataStripPayload):
    if not payload.source_paths:
        return {"status": "stripped"}
    conn = get_db()
    rows = []
    try:
        cur = conn.cursor()
        for i in range(0, len(payload.source_paths), 900):
            chunk = payload.source_paths[i : i + 900]
            ph = ",".join("?" for _ in chunk)
            rows.extend(cur.execute(
                f"SELECT source_path, dest_path, timestamp FROM processed_files WHERE source_path IN ({ph})",
                chunk,
            ).fetchall())
    finally:
        conn.close()

    stripped_files: list[dict] = []
    failed_strip: list[dict] = []
    gps_clear_srcs: list[tuple[str]] = []

    with exiftool.ExifToolHelper(common_args=["-charset", "utf8", "-charset", "filename=utf8", "-charset", "iptc=utf8"], encoding="utf-8") as et:
        for r in rows:
            raw_dp = r["dest_path"] or ""
            p = resolve_actual_path(raw_dp, restrict_to_library=True)
            if not p or not p.exists():
                failed_strip.append({"path": str(raw_dp).replace("\\", "/"), "name": Path(raw_dp or r["source_path"]).name, "reason": "Fichier introuvable"})
                continue
            is_vid = p.suffix.lower() in VIDEO_EXTS
            try:
                if is_vid:
                    strip_tags = (
                        {
                            "GPSLatitude": "", "GPSLongitude": "", "GPSAltitude": "",
                            "QuickTime:GPSCoordinates": "", "Keys:GPSCoordinates": "",
                            "XMP:GPSLatitude": "", "XMP:GPSLongitude": "",
                            "XMP:Description": "", "XMP:Rating": "", "XMP:Subject": "",
                        }
                        if payload.strip_all_exif
                        else {
                            "GPSLatitude": "", "GPSLongitude": "", "GPSAltitude": "",
                            "QuickTime:GPSCoordinates": "", "Keys:GPSCoordinates": "",
                            "XMP:GPSLatitude": "", "XMP:GPSLongitude": "",
                        }
                    )
                    ok_strip, strip_err = fusion.write_tags_resilient(et, p, strip_tags, is_video=True)
                    if not ok_strip:
                        raise RuntimeError(strip_err or "Échec suppression métadonnées vidéo")
                else:
                    params = ["-overwrite_original", "-P", "-q"]
                    if payload.strip_all_exif:
                        params.extend(["-all=", "-tagsFromFile", "@", "-Orientation", "-ICC_Profile"])
                    elif payload.strip_gps:
                        params.extend(["-gps:all=", "-XMP:GPSLatitude=", "-XMP:GPSLongitude="])
                    et.execute(*params, str(p))
                if r["timestamp"]:
                    try:
                        os.utime(p, (r["timestamp"], r["timestamp"]))
                    except OSError:
                        pass
                stripped_files.append(build_file_entry(str(p)))
                if payload.strip_all_exif or payload.strip_gps:
                    gps_clear_srcs.append((r["source_path"],))
            except Exception as e:
                failed_strip.append({"path": str(p).replace("\\", "/"), "name": p.name, "reason": str(e)[:240]})

    if gps_clear_srcs:
        conn_w = get_db()
        try:
            conn_w.executemany(
                "UPDATE processed_files SET latitude=0.0, longitude=0.0 WHERE source_path=?",
                gps_clear_srcs,
            )
            conn_w.commit()
        finally:
            conn_w.close()
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass
    if stripped_files or failed_strip:
        log_library_action(
            "METADATA_STRIP",
            "Métadonnées supprimées",
            f"{len(stripped_files)} fichier(s) nettoyé(s)",
            status="partial" if failed_strip else "success",
            files=stripped_files,
            failed_files=failed_strip,
        )
    return {"status": "stripped"}


class StudioLayerTemplatePayload(BaseModel):
    template_id: str | None = None
    name: str
    category: str = "watermark"
    text_layers: list[dict] = []
    image_overlays: list[dict] = []
    border: dict | None = None


LAYER_TEMPLATES_FILE = Path(__file__).resolve().parents[2] / "config" / "studio_layer_templates.json"

DEFAULT_LAYER_TEMPLATES = [
    {
        "id": "builtin_wm_signature",
        "name": "Watermark © Signature",
        "category": "watermark",
        "builtin": True,
        "text_layers": [
            {"text": "© Phototo Studio", "nx": 0.62, "ny": 0.88, "size": 28, "color": "#ffffff", "bg_color": "transparent", "opacity": 0.55}
        ],
        "image_overlays": [],
    },
    {
        "id": "builtin_wm_pill",
        "name": "Badge Discret Bas-Gauche",
        "category": "watermark",
        "builtin": True,
        "text_layers": [
            {"text": "© Mon Studio", "nx": 0.04, "ny": 0.88, "size": 24, "color": "#ffffff", "bg_color": "dark", "opacity": 0.82}
        ],
        "image_overlays": [],
    },
    {
        "id": "builtin_wm_mosaic",
        "name": "Filigrane Mosaïque (3x)",
        "category": "watermark",
        "builtin": True,
        "text_layers": [
            {"text": "© PROTÉGÉ", "nx": 0.08, "ny": 0.14, "size": 30, "color": "#ffffff", "bg_color": "transparent", "opacity": 0.30},
            {"text": "© PROTÉGÉ", "nx": 0.36, "ny": 0.46, "size": 34, "color": "#ffffff", "bg_color": "transparent", "opacity": 0.34},
            {"text": "© PROTÉGÉ", "nx": 0.64, "ny": 0.80, "size": 30, "color": "#ffffff", "bg_color": "transparent", "opacity": 0.30},
        ],
        "image_overlays": [],
    },
    {
        "id": "builtin_title_banner",
        "name": "Titre Légende Cinéma",
        "category": "titre",
        "builtin": True,
        "text_layers": [
            {"text": "Souvenir", "nx": 0.38, "ny": 0.86, "size": 34, "color": "#fbbf24", "bg_color": "dark", "opacity": 0.92}
        ],
        "image_overlays": [],
    },
]


_LAYER_TEMPLATES_LOCK = threading.RLock()


def _load_custom_layer_templates() -> list[dict]:
    with _LAYER_TEMPLATES_LOCK:
        if not LAYER_TEMPLATES_FILE.exists():
            return []
        try:
            data = json.loads(LAYER_TEMPLATES_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            return []


def _save_custom_layer_templates(items: list[dict]):
    from settings_manager import _atomic_write_json
    with _LAYER_TEMPLATES_LOCK:
        _atomic_write_json(LAYER_TEMPLATES_FILE, items)


@router.get("/api/studio/layer_templates")
def api_list_layer_templates():
    custom = _load_custom_layer_templates()
    return {"templates": custom + DEFAULT_LAYER_TEMPLATES}


@router.post("/api/studio/layer_templates")
def api_save_layer_template(payload: StudioLayerTemplatePayload):
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(400, "Le nom du modèle est requis")
    has_border = bool(payload.border and (payload.border.get("style") or "none") != "none")
    if not payload.text_layers and not payload.image_overlays and not has_border:
        raise HTTPException(400, "Ajoutez au moins un texte, une image/logo ou une bordure au modèle")
    tid = (payload.template_id or "").strip()
    if tid and tid.startswith("builtin_"):
        tid = ""
    tpl = {
        "id": tid or f"tpl_{uuid.uuid4().hex[:10]}",
        "name": name,
        "category": payload.category or "watermark",
        "builtin": False,
        "text_layers": list(payload.text_layers or []),
        "image_overlays": list(payload.image_overlays or []),
        "border": dict(payload.border) if has_border else None,
    }
    with _LAYER_TEMPLATES_LOCK:
        items = _load_custom_layer_templates()
        replaced = False
        for idx, existing in enumerate(items):
            if existing.get("id") == tpl["id"]:
                items[idx] = tpl
                replaced = True
                break
        if not replaced:
            items.insert(0, tpl)
        _save_custom_layer_templates(items)
    return {"status": "ok", "template": tpl, "templates": items + DEFAULT_LAYER_TEMPLATES}


@router.put("/api/studio/layer_templates/{template_id}")
def api_update_layer_template(template_id: str, payload: StudioLayerTemplatePayload):
    payload_copy = payload.model_copy(update={"template_id": template_id})
    return api_save_layer_template(payload_copy)


@router.delete("/api/studio/layer_templates/{template_id}")
def api_delete_layer_template(template_id: str):
    with _LAYER_TEMPLATES_LOCK:
        items = [it for it in _load_custom_layer_templates() if it.get("id") != template_id]
        _save_custom_layer_templates(items)
    return {"status": "ok", "templates": items + DEFAULT_LAYER_TEMPLATES}


_STUDIO_AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus"}
_STUDIO_ALLOWED_UPLOAD_EXTS = IMAGE_EXTS | VIDEO_EXTS | _STUDIO_AUDIO_EXTS


def _probe_uploaded_asset_sync(target_path: Path, kind: str) -> tuple[int, int, float]:
    w, h = (0, 0)
    dur = 0.0
    if kind in ("image", "video"):
        w, h = probe_media_dimensions(target_path)
    if kind == "video":
        try:
            import cv2
            cap = cv2.VideoCapture(str(target_path))
            try:
                fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
                frames = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0)
            finally:
                cap.release()
            if fps > 0 and frames > 0:
                dur = round(frames / fps, 2)
        except Exception:
            dur = 0.0
    elif kind == "image":
        dur = 3.0
    return w, h, dur


def _validate_studio_font_path(font_path: str | None) -> str | None:
    fp_str = str(font_path or "").strip()
    if not fp_str:
        return None
    from engines.media_editor import get_system_font_dirs, FONT_EXTS
    try:
        fp = Path(fp_str).resolve()
    except Exception:
        raise HTTPException(400, "Chemin de police invalide.")
    if not fp.is_file() or fp.suffix.lower() not in FONT_EXTS:
        raise HTTPException(403, "Fichier de police non autorisé.")
    allowed_dirs = [d.resolve() for d in get_system_font_dirs()]
    if not any(fp.is_relative_to(d) for d in allowed_dirs):
        raise HTTPException(403, "Police hors des dossiers système autorisés.")
    return str(fp)


def _validate_studio_ops_paths(ops: dict, conn) -> None:
    import math
    for num_k in ("brightness", "contrast", "saturation", "sharpness", "warmth", "tint", "highlights", "shadows", "fade", "grain", "vignette", "straighten", "speed", "start_sec", "end_sec", "split_time_sec", "audio_volume", "original_audio_volume"):
        val = ops.get(num_k)
        if val is not None and not math.isfinite(float(val)):
            raise HTTPException(400, f"Valeur numérique invalide pour {num_k}.")
    if isinstance(ops.get("text_overlay"), dict) and ops["text_overlay"].get("font_path"):
        ops["text_overlay"]["font_path"] = _validate_studio_font_path(ops["text_overlay"]["font_path"])
    for tl in (ops.get("text_layers") or []):
        if isinstance(tl, dict) and tl.get("font_path"):
            tl["font_path"] = _validate_studio_font_path(tl["font_path"])
    custom_audio = str(ops.get("custom_audio_path") or "").strip()
    if custom_audio:
        resolved = resolve_actual_path(custom_audio, restrict_to_library=True)
        if not resolved or not is_path_in_library(resolved, conn=conn):
            raise HTTPException(403, "Piste audio hors de la bibliothèque active.")
        ops["custom_audio_path"] = str(resolved)
    for key in ("image_overlays", "extra_clips"):
        entries = ops.get(key) or []
        for item in entries:
            if not isinstance(item, dict):
                continue
            p_str = str(item.get("path") or item.get("source_path") or "").strip()
            if not p_str:
                continue
            resolved = resolve_actual_path(p_str, restrict_to_library=True)
            if not resolved or not is_path_in_library(resolved, conn=conn):
                raise HTTPException(403, "Ressource média hors de la bibliothèque active.")
            if item.get("path"):
                item["path"] = str(resolved)


@router.post("/api/studio/upload_asset")
async def api_upload_studio_asset(file: UploadFile = File(...)):
    raw_name = Path(file.filename or "asset.bin").name
    ext = Path(raw_name).suffix.lower()
    if ext not in _STUDIO_ALLOWED_UPLOAD_EXTS:
        raise HTTPException(400, f"Type de fichier non supporté dans le Studio : {ext or 'inconnu'}")

    _, dest_dir = get_active_db_and_dest()
    assets_dir = get_library_tech_dir(dest_dir, "studio")
    assets_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", raw_name) or "asset.bin"
    target_path = assets_dir / f"{uuid.uuid4().hex[:8]}_{safe_name}"
    with open(target_path, "wb") as f:
        while chunk := await file.read(1024 * 512):
            f.write(chunk)
    kind = "audio" if ext in _STUDIO_AUDIO_EXTS else ("video" if ext in VIDEO_EXTS else "image")
    w, h, dur = await run_in_threadpool(_probe_uploaded_asset_sync, target_path, kind)
    return {
        "status": "ok",
        "path": str(target_path),
        "name": raw_name,
        "kind": kind,
        "width": w,
        "height": h,
        "duration_sec": dur,
    }


@router.get("/api/studio/system_fonts")
def api_studio_system_fonts():
    return {"fonts": list_system_fonts()}


@router.get("/api/studio/font_file")
def api_studio_font_file(path: str):
    fp = Path(unquote(path)).resolve()
    if not fp.exists() or not fp.is_file() or fp.suffix.lower() not in FONT_EXTS:
        raise HTTPException(404, "Police introuvable")
    allowed_roots = [d.resolve() for d in get_system_font_dirs()]
    if not any(fp == root or root in fp.parents for root in allowed_roots):
        raise HTTPException(403, "Accès refusé hors dossier polices")
    media_type = "font/otf" if fp.suffix.lower() == ".otf" else "font/ttf"
    return FileResponse(str(fp), media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})


@router.get("/api/studio/ai_inpaint/status")
def api_studio_ai_inpaint_status():
    return get_ai_inpaint_status()


@router.post("/api/studio/ai_inpaint/install")
def api_studio_ai_inpaint_install():
    if not is_online_updates_enabled():
        raise HTTPException(
            status_code=400,
            detail="Téléchargements en ligne désactivés (mode 100 % hors-ligne). Activez « Téléchargements & mises à jour (IA / outils) » dans Paramètres > Options en ligne pour installer le modèle LaMa.",
        )
    return start_lama_install()


@router.get("/api/studio/ai_bg_remove/status")
def api_studio_ai_bg_remove_status():
    return get_ai_bg_remove_status()


@router.post("/api/studio/ai_bg_remove/install")
def api_studio_ai_bg_remove_install():
    if not is_online_updates_enabled():
        raise HTTPException(
            status_code=400,
            detail="Téléchargements en ligne désactivés (mode 100 % hors-ligne). Activez « Téléchargements & mises à jour (IA / outils) » dans Paramètres > Options en ligne pour installer le modèle U2-Netp.",
        )
    return start_bg_remove_install()


@router.post("/api/studio/import_temp")
async def api_studio_import_temp(file: UploadFile = File(...)):
    """Importe un média externe dans le dossier technique studio/imports pour édition."""
    from media_frames import ALL_MEDIA_EXTS, VIDEO_EXTS
    _, dest_dir = get_active_db_and_dest()
    orig_name = Path(file.filename or "media.jpg").name
    safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", orig_name) or f"import_{uuid.uuid4().hex[:8]}.jpg"
    ext = Path(safe_name).suffix.lower()
    if ext not in ALL_MEDIA_EXTS:
        raise HTTPException(400, f"Format de média non pris en charge : {ext or 'inconnu'}")
    imp_dir = get_library_tech_dir(dest_dir, "studio") / "imports"
    imp_dir.mkdir(parents=True, exist_ok=True)
    target = imp_dir / f"{int(time.time())}_{uuid.uuid4().hex[:6]}_{safe_name}"
    with open(target, "wb") as out_f:
        shutil.copyfileobj(file.file, out_f)
    return {
        "status": "ok",
        "source_path": str(target),
        "dest_path": str(target),
        "filename": orig_name,
        "is_video": ext in VIDEO_EXTS,
    }


def _resolve_studio_target(source_path_raw: str, conn) -> tuple[dict | None, Path, bool]:
    """Résout un média Studio soit depuis processed_files, soit depuis studio/imports."""
    clean_sp = unquote(source_path_raw or "")
    cur = conn.cursor()
    cur.execute("SELECT * FROM processed_files WHERE source_path = ?", (clean_sp,))
    row_obj = cur.fetchone()
    if row_obj:
        row = dict(row_obj)
        media_p = resolve_actual_path(row.get("dest_path") or "", restrict_to_library=True)
        if not media_p or not media_p.exists():
            raise HTTPException(404, "Fichier introuvable sur le disque")
        return row, media_p, False
    media_p = resolve_actual_path(clean_sp, restrict_to_library=True)
    _, dest_dir = get_active_db_and_dest()
    imp_dir = (get_library_tech_dir(dest_dir, "studio") / "imports").resolve()
    if not media_p or not media_p.is_file():
        raise HTTPException(404, "Média introuvable")
    try:
        if not media_p.resolve().is_relative_to(imp_dir):
            raise HTTPException(404, "Média introuvable")
    except Exception:
        raise HTTPException(404, "Média introuvable")
    return None, media_p, True


@router.post("/api/studio/preview_eraser")
def api_preview_studio_eraser(payload: MediaStudioEditPayload):
    conn = get_db()
    try:
        _, media_p, _ = _resolve_studio_target(payload.source_path, conn)
        if media_p.suffix.lower() in VIDEO_EXTS:
            raise HTTPException(400, "Aperçu effaceur réservé aux photos existantes")
        ops = payload.model_dump()
        _validate_studio_ops_paths(ops, conn)
    finally:
        conn.close()
    out_bytes, engine = render_inpaint_preview_with_meta(media_p, ops)
    mime = "image/png" if out_bytes[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg"
    return Response(content=out_bytes, media_type=mime, headers={"Cache-Control": "no-store", "X-Inpaint-Engine": engine})


@router.post("/api/studio/apply")
def api_apply_studio_edits(payload: MediaStudioEditPayload):
    conn = get_db()
    try:
        row, media_p, is_external = _resolve_studio_target(payload.source_path, conn)
        is_vid = media_p.suffix.lower() in VIDEO_EXTS
        ops = payload.model_dump()
        _validate_studio_ops_paths(ops, conn)
    finally:
        conn.close()

    # Traitement média hors connexion SQLite pour éviter tout verrou pendant l'export FFmpeg/Pillow
    ts_val = row.get("timestamp") if row else None
    try:
        out_files = [process_image_edits(media_p, ops, overwrite=payload.overwrite, timestamp=ts_val)] if not is_vid else process_video_edits(media_p, ops, overwrite=payload.overwrite, timestamp=ts_val)
    except Exception as e:
        log_library_action("MEDIA_EDIT", "Échec d'édition (Studio)", f"{media_p.name}", status="error", reason=str(e), failed_files=[{"path": str(media_p).replace("\\", "/"), "name": media_p.name, "reason": str(e)}])
        raise HTTPException(500, f"Erreur d'édition : {e}")

    if is_external and out_files:
        _, dest_dir = get_active_db_and_dest()
        studio_out_dir = dest_dir / "Studio"
        studio_out_dir.mkdir(parents=True, exist_ok=True)
        relocated: list[Path] = []
        for op in out_files:
            if not op.resolve().is_relative_to(dest_dir.resolve()) or not payload.overwrite:
                dest_cand = studio_out_dir / op.name
                if dest_cand.exists():
                    dest_cand = studio_out_dir / f"{op.stem}_{int(time.time())}{op.suffix}"
                shutil.move(str(op), str(dest_cand))
                relocated.append(dest_cand)
            else:
                relocated.append(op)
        out_files = relocated
        row = {
            "source_path": str(out_files[0]),
            "timestamp": int(time.time()),
            "is_favorite": 0,
            "album_name": None,
            "latitude": None,
            "longitude": None,
        }

    now_ts = int(time.time())
    computed_outputs: list[tuple[Path, int, int, float, int]] = []
    for out_p in out_files:
        w, h = probe_media_dimensions(out_p)
        dur = 0.0
        if out_p.suffix.lower() in VIDEO_EXTS:
            try:
                import cv2
                cap = cv2.VideoCapture(str(out_p))
                try:
                    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
                    frames = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0)
                finally:
                    cap.release()
                if fps > 0 and frames > 0:
                    dur = round(frames / fps, 2)
            except Exception:
                dur = 0.0
        fsize = out_p.stat().st_size if out_p.exists() else 0
        computed_outputs.append((out_p, w, h, dur, fsize))

    conn_w = get_db()
    orphan_thumbs: list[str] = []
    try:
        cur_w = conn_w.cursor()
        for out_p, w, h, dur, fsize in computed_outputs:
            if out_p != media_p or is_external:
                cur_w.execute("""
                    INSERT OR REPLACE INTO processed_files
                    (source_path, dest_path, original_dest_path, status, timestamp, modified_at, is_favorite, is_trashed, album_name, latitude, longitude, file_size, width, height, duration_sec)
                    VALUES (?, ?, ?, 'edited_copy', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
                """, (str(out_p), str(out_p), str(out_p), row.get("timestamp"), now_ts, row.get("is_favorite"), row.get("album_name"), row.get("latitude"), row.get("longitude"), fsize, w, h, dur))
            else:
                affected_pids = [
                    r[0] for r in cur_w.execute(
                        "SELECT DISTINCT person_id FROM faces WHERE source_path = ? AND person_id IS NOT NULL",
                        (row["source_path"],),
                    ).fetchall()
                ]
                orphan_thumbs.extend(
                    r[0] for r in cur_w.execute(
                        "SELECT thumb_path FROM faces WHERE source_path = ? AND thumb_path IS NOT NULL",
                        (row["source_path"],),
                    ).fetchall()
                )
                cur_w.execute("DELETE FROM faces WHERE source_path = ?", (row["source_path"],))
                cur_w.execute("DELETE FROM ocr_results WHERE source_path = ?", (row["source_path"],))
                try:
                    cur_w.execute("DELETE FROM ocr_fts WHERE source_path = ?", (row["source_path"],))
                except Exception:
                    pass
                for apid in affected_pids:
                    rem = int(cur_w.execute("SELECT COUNT(*) FROM faces WHERE person_id = ?", (apid,)).fetchone()[0] or 0)
                    if rem <= 0:
                        cur_w.execute("DELETE FROM persons WHERE person_id = ?", (apid,))
                    else:
                        cur_w.execute("UPDATE persons SET face_count = ? WHERE person_id = ?", (rem, apid))
                cur_w.execute(
                    """UPDATE processed_files
                       SET file_size=?, width=?, height=?, duration_sec=?, modified_at=?,
                           blake3_hash=NULL, phash=NULL, video_hash=NULL, blur_score=NULL,
                           exposure_score=NULL, suggested_rotation=NULL,
                           clip_scanned=0, clip_embedding=NULL, clip_model=NULL,
                           faces_scanned=0, faces_model=NULL, ocr_scanned=0,
                           visual_suggestions_json=NULL
                       WHERE source_path=?""",
                    (fsize, w, h, dur, now_ts, row["source_path"]),
                )
        conn_w.commit()
    finally:
        conn_w.close()

    for tp in orphan_thumbs:
        try:
            Path(tp).unlink(missing_ok=True)
        except OSError:
            pass
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "MEDIA_EDIT",
        "Média modifié (Studio)",
        f"{media_p.name} enregistré",
        files=[build_file_entry(str(p)) for p in out_files],
    )
    return {"status": "ok", "output_files": [str(p) for p in out_files]}


class RenameMediaPayload(BaseModel):
    source_path: str
    new_name: str


@router.post("/api/media/rename")
def api_rename_media(payload: RenameMediaPayload):
    import re
    clean_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", (payload.new_name or "").strip())
    if not clean_name or clean_name in {".", ".."}:
        raise HTTPException(400, "Nom de fichier invalide")

    conn = get_db()
    try:
        cur = conn.cursor()
        src_clean = unquote(payload.source_path)
        cur.execute("SELECT source_path, dest_path FROM processed_files WHERE source_path = ?", (src_clean,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(404, "Média introuvable")

        old_dest = row["dest_path"] or ""
        actual_p = resolve_actual_path(old_dest, restrict_to_library=True)
        if not actual_p or not actual_p.exists():
            raise HTTPException(404, "Fichier introuvable sur le disque")

        orig_ext = actual_p.suffix
        if orig_ext and not clean_name.lower().endswith(orig_ext.lower()):
            clean_name = f"{clean_name}{orig_ext}"

        new_p = (actual_p.parent / clean_name).resolve()
        if new_p.parent != actual_p.parent.resolve():
            raise HTTPException(400, "Nom de fichier invalide")
        if new_p == actual_p.resolve():
            return {"status": "ok", "dest_path": str(actual_p), "filename": actual_p.name}
        if new_p.exists():
            raise HTTPException(409, "Un fichier portant ce nom existe déjà")

        actual_p.rename(new_p)
        new_dest_str = str(new_p)
        _, active_dest = get_active_db_and_dest()
        try:
            cur.execute("UPDATE processed_files SET dest_path = ? WHERE source_path = ?", (new_dest_str, src_clean))
            cur.execute("UPDATE processed_files SET original_dest_path = ? WHERE original_dest_path = ?", (new_dest_str, old_dest))
            cur.execute("UPDATE processed_files SET master_path = ? WHERE master_path = ?", (new_dest_str, old_dest))
            cur.execute("UPDATE albums SET cover_path = ? WHERE cover_path = ?", (new_dest_str, old_dest))
            cur.execute("UPDATE faces SET dest_path = ? WHERE dest_path = ?", (new_dest_str, old_dest))
            try:
                cur.execute("UPDATE ocr_results SET dest_path = ? WHERE dest_path = ?", (new_dest_str, old_dest))
            except Exception:
                pass
            try:
                cur.execute("UPDATE ocr_fts SET dest_path = ? WHERE dest_path = ?", (new_dest_str, old_dest))
            except Exception:
                pass
            conn.commit()
        except Exception:
            conn.rollback()
            if new_p.exists() and not actual_p.exists():
                try:
                    new_p.rename(actual_p)
                except OSError:
                    pass
            raise
    finally:
        conn.close()

    # Renomme également les hardlinks dans Favoris / Albums / Personnes correspondant au même inode
    try:
        new_st = os.stat(new_p)
        for sub_root in (active_dest / "Favoris", active_dest / "Phototo" / "favoris", active_dest / "Albums", active_dest / "Personnes"):
            if not sub_root.is_dir():
                continue
            for dirpath, _, filenames in os.walk(sub_root):
                if actual_p.name in filenames:
                    old_lnk = Path(dirpath) / actual_p.name
                    try:
                        lst = os.stat(old_lnk)
                        if lst.st_ino == new_st.st_ino and lst.st_dev == new_st.st_dev:
                            target_lnk = Path(dirpath) / new_p.name
                            if not target_lnk.exists():
                                old_lnk.rename(target_lnk)
                    except OSError:
                        pass
    except OSError:
        pass
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "MEDIA_RENAME",
        "Fichier renommé",
        f"{actual_p.name} → {new_p.name}",
        files=[build_file_entry(new_dest_str, f"Ancien nom : {actual_p.name}")],
    )
    return {"status": "ok", "dest_path": new_dest_str, "filename": new_p.name}


class RevealMediaPayload(BaseModel):
    source_path: str


@router.post("/api/media/reveal")
def api_reveal_media(payload: RevealMediaPayload):
    import subprocess
    import sys

    conn = get_db()
    try:
        cur = conn.cursor()
        src_clean = unquote(payload.source_path)
        cur.execute("SELECT dest_path FROM processed_files WHERE source_path = ?", (src_clean,))
        row = cur.fetchone()
    finally:
        conn.close()

    target = resolve_actual_path(row["dest_path"] if row else src_clean, restrict_to_library=True)
    if not target or not target.exists():
        raise HTTPException(404, "Fichier introuvable sur le disque")

    if sys.platform == "win32":
        subprocess.Popen(["explorer", f"/select,{target}"])
    elif sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(target)])
    else:
        subprocess.Popen(["xdg-open", str(target.parent)])

    return {"status": "ok"}


class AnalyzeSingleMediaPayload(BaseModel):
    source_path: str
    run_faces: bool = True
    run_visual: bool = True
    force_faces: bool = False


class ApplyMediaCategoriesPayload(BaseModel):
    source_path: str
    categories: list[dict] = []


@router.post("/api/media/analyze_single")
def api_analyze_single_media(payload: AnalyzeSingleMediaPayload):
    import numpy as np
    from settings_manager import load_settings, get_hardware_runtime_config
    from media_frames import extract_analysis_frames

    db_p, dest_dir = get_active_db_and_dest()
    conn = get_db()
    try:
        cur = conn.cursor()
        row_obj = cur.execute(
            "SELECT source_path, dest_path, timestamp, faces_scanned, faces_model, clip_scanned, clip_model, clip_embedding FROM processed_files WHERE source_path = ?",
            (payload.source_path,),
        ).fetchone()
        if not row_obj:
            src_alt = unquote(payload.source_path)
            row_obj = cur.execute(
                "SELECT source_path, dest_path, timestamp, faces_scanned, faces_model, clip_scanned, clip_model, clip_embedding FROM processed_files WHERE source_path = ?",
                (src_alt,),
            ).fetchone()
        if not row_obj:
            raise HTTPException(404, "Média introuvable")
        row = dict(row_obj)
        src_clean = row["source_path"]
        dest_path = row.get("dest_path") or ""
        actual_p = resolve_actual_path(dest_path, restrict_to_library=True)
        if not actual_p or not actual_p.exists():
            raise HTTPException(404, "Fichier introuvable sur le disque")

        existing_faces = []
        manual_boxes = []
        if payload.run_faces:
            import indexeur_visages as faces_ai
            faces_ai.DB_PATH = db_p
            faces_ai.DEST_DIR = dest_dir
            faces_ai.THUMBS_DIR = get_library_tech_dir(dest_dir, "data/thumbnails/faces")
            faces_ai.init_face_tables(conn)
            if payload.force_faces:
                faces_ai.snapshot_named_face_hints(conn)
                cur.execute(
                    "DELETE FROM faces WHERE (source_path = ? OR dest_path = ?) AND embedding IS NOT NULL",
                    (src_clean, dest_path),
                )
                conn.commit()
            existing_faces = [dict(r) for r in cur.execute("""
                SELECT f.face_id, f.thumb_path, f.person_id, f.bbox, COALESCE(p.name, 'Inconnu') as name
                FROM faces f LEFT JOIN persons p ON f.person_id = p.person_id
                WHERE f.source_path = ? OR f.dest_path = ?
            """, (src_clean, dest_path)).fetchall()]
            manual_boxes = [faces_ai._parse_bbox_coords(r["bbox"]) for r in existing_faces if r.get("bbox")]

        assigned_names: set[str] = set()
        existing_cats: list[dict] = []
        if payload.run_visual:
            import indexeur_semantique_gps as clip_gps_ai
            clip_gps_ai.upgrade_db_for_clip_and_gps(conn)
            assigned_names = {
                r[0].lower() for r in cur.execute(
                    "SELECT sc.name FROM media_categories mc JOIN smart_categories sc ON sc.category_id = mc.category_id WHERE mc.source_path = ?",
                    (src_clean,),
                ).fetchall()
            }
            existing_cats = [dict(r) for r in cur.execute("SELECT category_id, name, prompt, prompt_en FROM smart_categories").fetchall()]
    finally:
        conn.close()

    result = {"status": "ok", "faces": [], "visual_candidates": [], "faces_error": None, "visual_error": None}
    db_changed = bool(payload.run_faces and payload.force_faces)

    # Phase 2 : Inférence Visages hors connexion SQLite
    detected_faces_to_save: list[tuple] = []
    detected_faces_model: str | None = None
    if payload.run_faces:
        try:
            import indexeur_visages as faces_ai
            from pipeline_runner import _assign_unclustered_faces_incremental

            if not existing_faces or payload.force_faces:
                hw = get_hardware_runtime_config()
                faces_model = str(load_settings().get("faces_model", "buffalo_l")).strip()
                if faces_model not in ("buffalo_s", "buffalo_l", "antelopev2"):
                    faces_model = "buffalo_l"
                frames = extract_analysis_frames(str(actual_p))
                if not frames:
                    raise ValueError(f"Impossible de décoder les images du fichier ({actual_p.name})")

                app = faces_ai.get_shared_face_analysis(
                    faces_model=faces_model,
                    providers=hw["onnx_providers"],
                    ctx_id=hw["onnx_ctx_id"],
                    det_size=faces_ai.DET_SIZE,
                    det_thresh=0.45,
                )

                def _collect_face_candidates(min_score: float, min_pixels: int) -> list[dict]:
                    cands = []
                    for f_idx_frame, img in enumerate(frames):
                        for f_idx, face in enumerate(app.get(img)):
                            bbox = face.bbox.astype(int).tolist()
                            if float(face.det_score) < min_score or (bbox[2] - bbox[0]) < min_pixels or (bbox[3] - bbox[1]) < min_pixels:
                                continue
                            b_tup = (bbox[0], bbox[1], bbox[2], bbox[3])
                            if any(mb and faces_ai._bbox_match_score(b_tup, mb) >= 0.40 for mb in manual_boxes):
                                continue
                            cands.append({
                                "img": img, "bbox": bbox, "det_score": float(face.det_score),
                                "emb": face.normed_embedding.astype(np.float32),
                                "uid": f"{abs(hash(src_clean))}_f{f_idx_frame}_{f_idx}",
                            })
                    return cands

                raw_cands = _collect_face_candidates(min_score=0.45, min_pixels=24)
                if not raw_cands:
                    try:
                        app.prepare(ctx_id=hw["onnx_ctx_id"], det_thresh=0.30, det_size=(1024, 1024))
                    except Exception:
                        app.prepare(ctx_id=-1, det_thresh=0.30, det_size=(1024, 1024))
                    raw_cands = _collect_face_candidates(min_score=0.35, min_pixels=20)

                thumbs_dir = get_library_tech_dir(dest_dir, "data/thumbnails/faces")
                for mf in faces_ai.deduplicate_video_faces(raw_cands):
                    thumb = faces_ai.save_face_thumbnail(mf["img"], mf["bbox"], mf["uid"], thumbs_dir=thumbs_dir)
                    b = mf["bbox"]
                    detected_faces_to_save.append((
                        src_clean, dest_path, row.get("timestamp") or 0,
                        f"{b[0]},{b[1]},{b[2]},{b[3]}", mf["det_score"], mf["emb"].tobytes(), thumb,
                    ))
                detected_faces_model = faces_model
            else:
                result["faces"] = [
                    {k: r[k] for k in ("face_id", "thumb_path", "person_id", "name")}
                    for r in existing_faces
                ]
        except Exception as e:
            result["faces_error"] = str(e).strip() or type(e).__name__

    # Phase 2b : Inférence CLIP hors connexion SQLite
    en_updates: list[tuple[str, int]] = []
    new_clip_emb_bytes: bytes | None = None
    new_clip_key: str | None = None
    visual_sugs_json: str | None = None
    if payload.run_visual:
        try:
            import cv2
            from PIL import Image
            import indexeur_semantique_gps as clip_gps_ai
            from gallery_router import _AI_CATEGORY_CATALOG, resolve_clip_category_prompt

            vision_model, text_model = clip_gps_ai.get_clip_models()
            clip_key = str(load_settings().get("clip_model", "vit-b-32")).strip().lower()

            candidates = []
            prompts = []
            seen = set()
            for c in existing_cats:
                seen.add(c["name"].lower())
                fr_p = c["prompt"] or c["name"]
                en_p = resolve_clip_category_prompt(c["name"], fr_p, clip_key, prompt_en=c.get("prompt_en"))
                if clip_key != "vit-b-32" and not c.get("prompt_en"):
                    en_updates.append((en_p, c["category_id"]))
                candidates.append((c["name"], fr_p))
                prompts.append(en_p)
            for c_name, c_prompt in _AI_CATEGORY_CATALOG:
                if c_name.lower() not in seen:
                    seen.add(c_name.lower())
                    candidates.append((c_name, c_prompt))
                    prompts.append(resolve_clip_category_prompt(c_name, c_prompt, clip_key))

            text_embs = np.asarray(text_model.encode(prompts, normalize_embeddings=True, show_progress_bar=False), dtype=np.float32)
            expected_dim = int(text_embs.shape[1]) if text_embs.ndim == 2 else 0

            m_emb = None
            row_clip_model = (row.get("clip_model") or "").strip().lower()
            if row.get("clip_embedding") and (not row_clip_model or row_clip_model == clip_key):
                cached_emb = np.frombuffer(row["clip_embedding"], dtype=np.float16).astype(np.float32)
                if expected_dim == 0 or cached_emb.shape[0] == expected_dim:
                    m_emb = cached_emb

            if m_emb is None:
                frames = extract_analysis_frames(str(actual_p), max_dim=512)
                pil_frames = [Image.fromarray(cv2.cvtColor(f_bgr, cv2.COLOR_BGR2RGB)) for f_bgr in frames]
                if pil_frames:
                    embs = vision_model.encode(pil_frames, batch_size=8, normalize_embeddings=True, show_progress_bar=False)
                    m_emb = np.mean(embs, axis=0).astype(np.float32)
                    norm = np.linalg.norm(m_emb)
                    if norm > 0:
                        m_emb = m_emb / norm
                    new_clip_emb_bytes = m_emb.astype(np.float16).tobytes()
                    new_clip_key = clip_key

            if m_emb is not None:
                norm = np.linalg.norm(m_emb)
                if norm > 0:
                    m_emb = m_emb / norm

                min_thresh = 0.18 if clip_key == "vit-b-32" else 0.16
                sims = np.dot(text_embs, m_emb)
                all_ranked = []
                scored = []
                for (c_name, c_prompt), sc in zip(candidates, sims):
                    score_val = float(sc)
                    is_assigned = c_name.lower() in assigned_names
                    item_dict = {
                        "name": c_name,
                        "prompt": c_prompt,
                        "score": round(score_val, 3),
                        "percent": max(1, min(99, int(round(score_val * 100)))),
                        "already_assigned": is_assigned,
                        "confident": score_val >= min_thresh or is_assigned,
                    }
                    all_ranked.append(item_dict)
                    if item_dict["confident"]:
                        scored.append(item_dict)

                if not scored:
                    all_ranked.sort(key=lambda x: x["score"], reverse=True)
                    scored = all_ranked[:5]
                else:
                    scored.sort(key=lambda x: (x["already_assigned"], x["score"]), reverse=True)
                result["visual_candidates"] = scored[:12]
                visual_sugs_json = json.dumps(result["visual_candidates"], ensure_ascii=False)
        except Exception as e:
            result["visual_error"] = str(e)

    # Phase 3 : commit SQLite court
    if detected_faces_model is not None or en_updates or new_clip_emb_bytes is not None or visual_sugs_json is not None:
        conn_w = get_db()
        try:
            cur_w = conn_w.cursor()
            if detected_faces_model is not None:
                import indexeur_visages as faces_ai
                from pipeline_runner import _assign_unclustered_faces_incremental
                for f_row in detected_faces_to_save:
                    cur_w.execute(
                        "INSERT INTO faces (source_path, dest_path, timestamp, bbox, det_score, embedding, thumb_path) VALUES (?,?,?,?,?,?,?)",
                        f_row,
                    )
                cur_w.execute(
                    "UPDATE processed_files SET faces_scanned = 1, faces_model = ? WHERE source_path = ?",
                    (detected_faces_model, src_clean),
                )
                conn_w.commit()
                faces_ai.apply_face_name_hints(conn_w)
                _assign_unclustered_faces_incremental(conn_w)
                result["faces"] = [
                    dict(r) for r in cur_w.execute("""
                        SELECT f.face_id, f.thumb_path, f.person_id, COALESCE(p.name, 'Inconnu') as name
                        FROM faces f LEFT JOIN persons p ON f.person_id = p.person_id
                        WHERE f.source_path = ? OR f.dest_path = ?
                    """, (src_clean, dest_path)).fetchall()
                ]
                db_changed = True
            if en_updates:
                cur_w.executemany("UPDATE smart_categories SET prompt_en = ? WHERE category_id = ?", en_updates)
                db_changed = True
            if new_clip_emb_bytes is not None and new_clip_key is not None:
                cur_w.execute(
                    "UPDATE processed_files SET clip_embedding = ?, clip_scanned = 1, clip_model = ? WHERE source_path = ?",
                    (new_clip_emb_bytes, new_clip_key, src_clean),
                )
                db_changed = True
            if visual_sugs_json is not None:
                cur_w.execute(
                    "UPDATE processed_files SET visual_suggestions_json = ? WHERE source_path = ?",
                    (visual_sugs_json, src_clean),
                )
                db_changed = True
            conn_w.commit()
        finally:
            conn_w.close()

    if db_changed:
        try:
            from database import invalidate_library_query_caches
            invalidate_library_query_caches()
        except Exception:
            pass
    return result


@router.post("/api/media/apply_categories")
def api_apply_media_categories(payload: ApplyMediaCategoriesPayload):
    from gallery_router import _AI_CATEGORY_EN_PROMPTS
    from prompt_translator import translate_fr_to_en

    conn = get_db()
    try:
        cur = conn.cursor()
        row = cur.execute("SELECT source_path FROM processed_files WHERE source_path = ?", (payload.source_path,)).fetchone()
        src_clean = row["source_path"] if row else unquote(payload.source_path)
        cur.execute("DELETE FROM media_categories WHERE source_path = ?", (src_clean,))
        for cat in payload.categories:
            c_name = str(cat.get("name") or "").strip()
            if not c_name:
                continue
            c_prompt = str(cat.get("prompt") or c_name).strip()
            c_prompt_en = _AI_CATEGORY_EN_PROMPTS.get(c_name) or translate_fr_to_en(c_prompt)
            c_score = float(cat.get("score") or 1.0)
            cur.execute(
                "INSERT OR IGNORE INTO smart_categories (name, prompt, prompt_en, source) VALUES (?, ?, ?, 'AI')",
                (c_name, c_prompt, c_prompt_en),
            )
            row = cur.execute("SELECT category_id FROM smart_categories WHERE name = ?", (c_name,)).fetchone()
            if row:
                cur.execute(
                    "INSERT OR REPLACE INTO media_categories (source_path, category_id, assigned_by, score) VALUES (?, ?, 'USER', ?)",
                    (src_clean, row["category_id"], c_score),
                )
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action(
        "CATEGORY_EDIT",
        "Catégories modifiées",
        f"{Path(src_clean).name} ({len(payload.categories)} catégorie(s))",
        files=[build_file_entry(src_clean)],
    )
    return {"status": "ok"}
