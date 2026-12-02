import os
import re
import json
import time
import math
import hashlib
import shutil
import sqlite3
import atexit
import threading
import unicodedata
from pathlib import Path
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
import exiftool
from settings_manager import get_configured_timezone, load_settings
from media_frames import ALL_MEDIA_EXTS, VIDEO_EXTS, check_video_integrity

try:
    from timezonefinder import TimezoneFinder
    tf_instance = TimezoneFinder(in_memory=True)
except ImportError:
    tf_instance = None

DEST_DIR = Path("./Photos_Triees")
DB_PATH = Path("progression_takeout.db")
try:
    from settings_manager import get_adaptive_tuning as _get_adaptive_tuning
    MAX_WORKERS = int(_get_adaptive_tuning().get("io_workers", 8))
except Exception:
    MAX_WORKERS = min(8, os.cpu_count() or 4)
IGNORED_EXTS = {'.json', '.html', '.htm', '.txt', '.db', '.ini', '.ds_store'}

MOIS_FR = {
    1: "01 - Janvier", 2: "02 - Février", 3: "03 - Mars", 4: "04 - Avril",
    5: "05 - Mai", 6: "06 - Juin", 7: "07 - Juillet", 8: "08 - Août",
    9: "09 - Septembre", 10: "10 - Octobre", 11: "11 - Novembre", 12: "12 - Décembre"
}

GENERIC_FOLDERS = {
    "Google Photos", "Takeout", "Archive", "Corbeille", "Trash", "Bin"
}

worker_et = None
worker_tz: ZoneInfo | None = None
worker_dest_dir = DEST_DIR
worker_is_takeout = True
worker_organize = True
worker_keep_structure = True
worker_wrap_google_album = False
worker_album_copy_mode = "ALBUMS_ONLY"  # "ALBUMS_ONLY" | "YEAR_ONLY" | "BOTH"
worker_fix_metadata = True
worker_tz_mode: str | None = None
worker_takeout_roots: list[Path] = []


def init_db(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30.0)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS processed_files (
            source_path TEXT PRIMARY KEY,
            dest_path TEXT,
            original_dest_path TEXT,
            status TEXT,
            timestamp INTEGER,
            trashed_at INTEGER,
            is_favorite INTEGER DEFAULT 0,
            is_trashed INTEGER DEFAULT 0,
            is_archived INTEGER DEFAULT 0,
            album_name TEXT,
            latitude REAL,
            longitude REAL,
            file_size INTEGER,
            blake3_hash TEXT,
            phash TEXT,
            width INTEGER,
            height INTEGER,
            is_duplicate INTEGER DEFAULT 0,
            duplicate_of TEXT,
            faces_scanned INTEGER DEFAULT 0,
            ocr_scanned INTEGER DEFAULT 0,
            clip_scanned INTEGER DEFAULT 0,
            clip_embedding BLOB,
            video_hash TEXT,
            duration_sec REAL,
            error_msg TEXT,
            processed_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.commit()
    return conn


def get_already_processed(conn: sqlite3.Connection) -> set[str]:
    cur = conn.cursor()
    cur.execute("SELECT source_path FROM processed_files WHERE status != 'error'")
    return {row[0] for row in cur.fetchall()}


def save_batch_to_db(conn: sqlite3.Connection, batch: list[tuple]):
    conn.executemany("""
        INSERT INTO processed_files
        (source_path, dest_path, original_dest_path, status, timestamp, trashed_at,
         is_favorite, is_trashed, is_archived, album_name, latitude, longitude,
         file_size, duration_sec, error_msg)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_path) DO UPDATE SET
            dest_path = excluded.dest_path,
            original_dest_path = COALESCE(processed_files.original_dest_path, excluded.original_dest_path),
            status = excluded.status,
            timestamp = excluded.timestamp,
            trashed_at = excluded.trashed_at,
            is_favorite = excluded.is_favorite,
            is_trashed = excluded.is_trashed,
            is_archived = excluded.is_archived,
            album_name = excluded.album_name,
            latitude = excluded.latitude,
            longitude = excluded.longitude,
            file_size = excluded.file_size,
            duration_sec = excluded.duration_sec,
            error_msg = excluded.error_msg
    """, batch)
    conn.commit()


EDITED_SUFFIX_RE = re.compile(
    r'-(modifi[ée]|edited|effects|smile|collage|animations?|cinematic|enhanced|hdr|portrait|'
    r'bearbeitet|modificato|editado|bewerkt|edytowane|redigerad|muokattu|d[üu]zenlendi|измененный)$',
    re.IGNORECASE,
)

QUICKTIME_VIDEO_EXTS = {".mp4", ".mov", ".m4v", ".3gp"}


_FUSION_ATEXIT_REGISTERED = False


def _create_exiftool_helper() -> exiftool.ExifToolHelper:
    global _FUSION_ATEXIT_REGISTERED
    et = exiftool.ExifToolHelper(
        common_args=["-G", "-n", "-charset", "utf8", "-charset", "filename=utf8", "-charset", "iptc=utf8"],
        encoding="utf-8",
    )
    et.run()
    if not _FUSION_ATEXIT_REGISTERED:
        atexit.register(lambda: worker_et.terminate() if worker_et is not None else None)
        _FUSION_ATEXIT_REGISTERED = True
    return et


def _reset_worker_et() -> None:
    global worker_et
    if worker_et is not None:
        try:
            worker_et.terminate()
        except Exception:
            pass
        worker_et = None


def _ensure_worker_et() -> exiftool.ExifToolHelper:
    global worker_et
    if worker_et is None or not getattr(worker_et, "running", False):
        _reset_worker_et()
        worker_et = _create_exiftool_helper()
    return worker_et


def _resolve_configured_tz_mode() -> str:
    if worker_tz_mode in ("GPS_OR_SETTINGS", "SETTINGS_ONLY", "UTC"):
        return worker_tz_mode
    cfg = load_settings()
    mode = str(cfg.get("takeout_timezone_mode") or "").strip().upper()
    if mode in ("GPS_OR_SETTINGS", "SETTINGS_ONLY", "UTC"):
        return mode
    return "GPS_OR_SETTINGS" if cfg.get("takeout_use_gps_timezone", True) else "SETTINGS_ONLY"


def init_worker(
    dest_dir_str: str = "",
    is_takeout: bool = True,
    organize: bool = True,
    keep_structure: bool = True,
    wrap_google_album: bool = False,
    fix_metadata: bool = True,
    takeout_roots: list[str] | None = None,
    album_copy_mode: str = "ALBUMS_ONLY",
):
    global worker_et, worker_tz, worker_dest_dir, worker_is_takeout, worker_organize, worker_keep_structure, worker_wrap_google_album, worker_album_copy_mode, worker_fix_metadata, worker_tz_mode, worker_takeout_roots
    if worker_et is not None:
        try:
            worker_et.terminate()
        except Exception:
            pass
        worker_et = None
    worker_tz = get_configured_timezone()
    worker_dest_dir = Path(dest_dir_str) if dest_dir_str else DEST_DIR
    worker_is_takeout = is_takeout
    worker_organize = organize
    worker_keep_structure = bool(keep_structure)
    worker_wrap_google_album = bool(wrap_google_album)
    clean_acm = str(album_copy_mode or "ALBUMS_ONLY").strip().upper()
    worker_album_copy_mode = clean_acm if clean_acm in ("ALBUMS_ONLY", "YEAR_ONLY", "BOTH") else "ALBUMS_ONLY"
    worker_fix_metadata = bool(fix_metadata)
    worker_tz_mode = None
    worker_tz_mode = _resolve_configured_tz_mode()
    worker_takeout_roots = [Path(r) for r in (takeout_roots or []) if r and Path(r).exists()]
    _DIR_JSON_CACHE.clear()
    _MIRROR_DIRS_CACHE.clear()
    _GLOBAL_JSON_INDEX_CACHE.clear()
    _GLOBAL_JSON_PREFIX_INDEX_CACHE.clear()
    _JSON_FIELDS_CACHE.clear()
    worker_et = None


def _win_long_path(p: Path | str) -> str:
    s = os.path.abspath(str(p))
    if os.name == "nt" and len(s) >= 240 and not s.startswith("\\\\?\\"):
        if s.startswith("\\\\"):
            return "\\\\?\\UNC\\" + s.lstrip("\\")
        return "\\\\?\\" + s
    return s


_DIR_JSON_CACHE: dict[str, tuple[int, list[Path]]] = {}
_DIR_JSON_CACHE_MAX = 4096
_MIRROR_DIRS_CACHE: dict[tuple[str, ...], dict[str, list[Path]]] = {}
_GLOBAL_JSON_INDEX_CACHE: dict[tuple[str, ...], tuple[dict[str, list[Path]], list[Path]]] = {}
_GLOBAL_JSON_PREFIX_INDEX_CACHE: dict[tuple[str, ...], dict[str, list[Path]]] = {}
_JSON_FIELDS_CACHE: dict[str, tuple[int, dict | None]] = {}
_JSON_FIELDS_CACHE_MAX = 4096


def _get_sibling_json_files(parent: Path) -> list[Path]:
    lp_parent = _win_long_path(parent)
    try:
        dir_mtime = os.stat(lp_parent).st_mtime_ns
    except Exception:
        return []
    key = str(parent)
    cached = _DIR_JSON_CACHE.get(key)
    if cached is not None and cached[0] == dir_mtime:
        return cached[1]
    if not os.path.isdir(lp_parent):
        return []
    try:
        jsons = sorted(
            (Path(entry.path) for entry in os.scandir(lp_parent) if entry.is_file() and entry.name.lower().endswith(".json")),
            key=lambda p: p.name,
        )
    except Exception:
        jsons = []
    if len(_DIR_JSON_CACHE) >= _DIR_JSON_CACHE_MAX:
        _DIR_JSON_CACHE.pop(next(iter(_DIR_JSON_CACHE)), None)
    _DIR_JSON_CACHE[key] = (dir_mtime, jsons)
    return jsons


def _get_mirror_dirs_map(roots: list[Path]) -> dict[str, list[Path]]:
    cache_key = tuple(str(r) for r in roots)
    cached = _MIRROR_DIRS_CACHE.get(cache_key)
    if cached is not None:
        return cached
    by_name: dict[str, list[Path]] = {}
    for root in roots:
        if not root.is_dir():
            continue
        for dirpath, _, _ in os.walk(root):
            dp = Path(dirpath)
            norm_name = dp.name.replace("\xa0", " ").strip().lower()
            if norm_name:
                by_name.setdefault(norm_name, []).append(dp)
    if len(_MIRROR_DIRS_CACHE) >= 8:
        _MIRROR_DIRS_CACHE.clear()
    _MIRROR_DIRS_CACHE[cache_key] = by_name
    return by_name


def _get_global_json_index(roots: list[Path]) -> tuple[dict[str, list[Path]], list[Path]]:
    cache_key = tuple(str(r) for r in roots)
    cached = _GLOBAL_JSON_INDEX_CACHE.get(cache_key)
    if cached is not None:
        return cached
    by_name: dict[str, list[Path]] = {}
    all_jsons: list[Path] = []
    seen: set[str] = set()
    for root in roots:
        if not root.is_dir():
            continue
        for dirpath, _, filenames in os.walk(root):
            for fn in filenames:
                if fn.lower().endswith(".json"):
                    jp = Path(dirpath) / fn
                    sjp = str(jp)
                    if sjp not in seen:
                        seen.add(sjp)
                        all_jsons.append(jp)
                        by_name.setdefault(fn.lower(), []).append(jp)
    if len(_GLOBAL_JSON_INDEX_CACHE) >= 8:
        _GLOBAL_JSON_INDEX_CACHE.clear()
        _GLOBAL_JSON_PREFIX_INDEX_CACHE.clear()
    _GLOBAL_JSON_INDEX_CACHE[cache_key] = (by_name, all_jsons)
    return (by_name, all_jsons)


def _get_global_json_prefix_index(roots: list[Path]) -> dict[str, list[Path]]:
    cache_key = tuple(str(r) for r in roots)
    cached = _GLOBAL_JSON_PREFIX_INDEX_CACHE.get(cache_key)
    if cached is not None:
        return cached
    _, all_jsons = _get_global_json_index(roots)
    by_pref: dict[str, list[Path]] = {}
    for jp in all_jsons:
        jnorm = _norm_nfc_lower(jp.stem)
        if len(jnorm) >= 12:
            by_pref.setdefault(jnorm[:12], []).append(jp)
        if len(jnorm) >= 6:
            by_pref.setdefault(jnorm[:6], []).append(jp)
    _GLOBAL_JSON_PREFIX_INDEX_CACHE[cache_key] = by_pref
    return by_pref


def _json_has_takeout_fields(json_path: Path) -> dict | None:
    try:
        mtime_ns = json_path.stat().st_mtime_ns
    except Exception:
        return None
    cache_key = str(json_path)
    cached = _JSON_FIELDS_CACHE.get(cache_key)
    if cached is not None and cached[0] == mtime_ns:
        return cached[1]
    parsed = None
    try:
        data = json.loads(json_path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and ("photoTakenTime" in data or "creationTime" in data or "geoData" in data or "title" in data):
            parsed = data
    except Exception:
        parsed = None
    if len(_JSON_FIELDS_CACHE) >= _JSON_FIELDS_CACHE_MAX:
        _JSON_FIELDS_CACHE.clear()
    _JSON_FIELDS_CACHE[cache_key] = (mtime_ns, parsed)
    return parsed


def _build_json_candidate_filenames(media_path: Path) -> tuple[list[str], str, str, str, str, str]:
    ext = media_path.suffix
    stem = unicodedata.normalize("NFC", media_path.stem)
    name = f"{stem}{ext}"

    dup_match = re.search(r'(\(\d+\))$', stem)
    num = dup_match.group(1) if dup_match else ""
    base_stem = stem[:dup_match.start()] if dup_match else stem
    clean_base = EDITED_SUFFIX_RE.sub('', base_stem)
    clean_stem = EDITED_SUFFIX_RE.sub('', stem)

    cand_filenames: list[str] = []
    for cand_name in dict.fromkeys([name, f"{clean_stem}{ext}"]):
        cand_filenames.append(f"{cand_name}.supplemental-metadata.json")
        cand_filenames.append(f"{cand_name}.json")
    cand_filenames.append(f"{stem}.supplemental-metadata.json")
    cand_filenames.append(f"{stem}.json")
    if clean_stem != stem:
        cand_filenames.append(f"{clean_stem}.supplemental-metadata.json")
        cand_filenames.append(f"{clean_stem}.json")

    if num:
        for b in dict.fromkeys([base_stem, clean_base]):
            for suffix in (".supplemental-metadata", ""):
                cand_filenames.append(f"{b}{ext}{suffix}{num}.json")
                cand_filenames.append(f"{b}{ext}{num}{suffix}.json")
                cand_filenames.append(f"{b}{num}{ext}{suffix}.json")
            cand_filenames.append(f"{b}{num}.json")

    return (list(dict.fromkeys(cand_filenames)), num, stem, clean_stem, base_stem, clean_base)


def _norm_nfc_lower(s: str) -> str:
    return unicodedata.normalize("NFC", s or "").lower()


def _norm_title_for_fs(s: str) -> str:
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', unicodedata.normalize("NFC", str(s or "").strip()))
    return clean.lower()


def _match_json_in_list(
    json_files: list[Path],
    ext: str,
    num: str,
    stem: str,
    clean_stem: str,
    base_stem: str,
    clean_base: str,
    check_title: bool = True,
) -> Path | None:
    if not json_files:
        return None

    cand_names = list(dict.fromkeys(
        f"{b}{ext}" for b in (stem, clean_stem, base_stem, clean_base) if b
    ))
    cand_names_lower = [_norm_nfc_lower(c) for c in cand_names]

    # 1. Troncature de ".supplemental-metadata" (fréquente dès ~25-46 caractères)
    for jf in json_files:
        jstem = jf.stem
        m_jnum = re.search(r'(\(\d+\))(?=$|\.)', jstem)
        jnum = m_jnum.group(1) if m_jnum else ""
        if num and jnum != num:
            continue
        if not num and jnum:
            continue
        jstem_no_num = re.sub(r'\(\d+\)$', '', jstem)
        jlower = _norm_nfc_lower(jstem_no_num)
        for cl in cand_names_lower:
            if jlower.startswith(cl + ".") and ".supplemental-metadata".startswith("." + jlower[len(cl) + 1:].split(".")[0]):
                return jf
            if jlower.startswith(cl + ".s"):
                return jf

    # 2. Troncature du nom de fichier long (>= 40 caractères)
    for jf in json_files:
        jstem = jf.stem
        m_jnum = re.search(r'(\(\d+\))(?=$|\.)', jstem)
        jnum = m_jnum.group(1) if m_jnum else ""
        if num and jnum != num:
            continue
        if not num and jnum:
            continue
        jstem_no_num = re.sub(r'\(\d+\)$', '', jstem)
        jlower = _norm_nfc_lower(jstem_no_num)
        for cl in cand_names_lower:
            if len(cl) >= 40 and len(jlower) >= 38 and (cl.startswith(jlower) or jlower.startswith(cl[:40])):
                return jf

    # 3. Correspondance par champ "title" dans les JSON du dossier (avec normalisation NFC + caractères Windows)
    if check_title:
        cand_set_lower = {_norm_title_for_fs(c) for c in cand_names} | set(cand_names_lower)
        for jf in json_files:
            data = _json_has_takeout_fields(jf)
            if not data:
                continue
            raw_title = str(data.get("title") or "").strip()
            if not raw_title:
                continue
            if _norm_nfc_lower(raw_title) in cand_set_lower or _norm_title_for_fs(raw_title) in cand_set_lower:
                return jf

    # 4. Paire Live Photo / changement d'extension (ex: IMG_001.MP4 -> IMG_001.HEIC.json)
    stem_prefixes = [f"{_norm_nfc_lower(b)}." for b in dict.fromkeys([clean_base, clean_stem, base_stem, stem]) if b]
    for jf in json_files:
        jstem = jf.stem
        if num and not jstem.endswith(num):
            continue
        if not num and re.search(r'\(\d+\)$', jstem):
            continue
        jlower = _norm_nfc_lower(jstem)
        if any(jlower.startswith(pref) for pref in stem_prefixes):
            if _json_has_takeout_fields(jf):
                return jf

    return None


def _find_matching_json_in_dir(media_path: Path, search_dir: Path) -> Path | None:
    cand_filenames, num, stem, clean_stem, base_stem, clean_base = _build_json_candidate_filenames(media_path)
    for fn in cand_filenames:
        cand = search_dir / fn
        if cand.exists() and cand.is_file():
            return cand

    json_files = _get_sibling_json_files(search_dir)
    return _match_json_in_list(
        json_files, media_path.suffix, num, stem, clean_stem, base_stem, clean_base, check_title=True
    )


def find_matching_json(
    media_path: Path,
    extra_roots: list[Path | str] | None = None,
) -> Path | None:
    # 1. Dossier immédiat du média
    direct = _find_matching_json_in_dir(media_path, media_path.parent)
    if direct:
        return direct

    roots = [Path(r) for r in extra_roots if r] if extra_roots is not None else list(worker_takeout_roots)
    roots = [r for r in roots if r.is_dir()]
    if not roots:
        return None

    # 2. Dossiers miroirs dans les autres archives Takeout décompressées (ex: autre "Photos from 2022" ou même album)
    folder_norm = media_path.parent.name.replace("\xa0", " ").strip().lower()
    if folder_norm:
        mirror_map = _get_mirror_dirs_map(roots)
        parent_str = os.path.normcase(str(media_path.parent))
        for mirror_dir in mirror_map.get(folder_norm, []):
            if os.path.normcase(str(mirror_dir)) == parent_str:
                continue
            hit = _find_matching_json_in_dir(media_path, mirror_dir)
            if hit:
                return hit

    # 3. Repli global sur l'ensemble des racines Takeout sélectionnées via index par préfixe O(1)
    src_year_m = re.match(r'^(?:photos from |photos de )?(\d{4})$', folder_norm, re.IGNORECASE)
    src_year = src_year_m.group(1) if src_year_m else None

    def _same_year_scope(jp: Path) -> bool:
        if not src_year:
            return True
        p_norm = jp.parent.name.replace("\xa0", " ").strip()
        ym = re.match(r'^(?:photos from |photos de )?(\d{4})$', p_norm, re.IGNORECASE)
        return (ym is None) or (ym.group(1) == src_year)

    cand_filenames, num, stem, clean_stem, base_stem, clean_base = _build_json_candidate_filenames(media_path)
    by_name, _all_jsons = _get_global_json_index(roots)
    for fn in cand_filenames:
        hits = [h for h in by_name.get(fn.lower(), ()) if _same_year_scope(h)]
        if hits:
            return hits[0]

    by_pref = _get_global_json_prefix_index(roots)
    pref_cands: list[Path] = []
    seen_p: set[str] = set()
    for base_tok in dict.fromkeys([stem, clean_stem, base_stem, clean_base]):
        bnorm = _norm_nfc_lower(base_tok)
        for pkey in (bnorm[:12], bnorm[:6]):
            if len(pkey) >= 6:
                for jp in by_pref.get(pkey, ()):
                    if not _same_year_scope(jp):
                        continue
                    sjp = str(jp)
                    if sjp not in seen_p:
                        seen_p.add(sjp)
                        pref_cands.append(jp)
    if not pref_cands:
        return None
    return _match_json_in_list(
        pref_cands, media_path.suffix, num, stem, clean_stem, base_stem, clean_base, check_title=False
    )


def extract_takeout_json_metadata(json_path: Path) -> dict:
    out = {
        "timestamp": None,
        "lat": None,
        "lon": None,
        "alt": None,
        "description": None,
        "is_favorite": False,
        "is_trashed": False,
        "is_archived": False,
    }
    try:
        with open(_win_long_path(json_path), "r", encoding="utf-8") as jf:
            data = json.load(jf)
    except Exception:
        return out
    if not isinstance(data, dict):
        return out

    for key in ("photoTakenTime", "creationTime"):
        block = data.get(key)
        if isinstance(block, dict) and block.get("timestamp") not in (None, ""):
            try:
                ts_val = int(float(str(block["timestamp"]).strip()))
                if ts_val != 0:
                    out["timestamp"] = ts_val
                    break
            except (ValueError, TypeError):
                pass

    for geo_key in ("geoData", "geoDataExif"):
        geo = data.get(geo_key)
        if not isinstance(geo, dict):
            continue
        try:
            lat = float(geo.get("latitude", 0.0) or 0.0)
            lon = float(geo.get("longitude", 0.0) or 0.0)
            alt_raw = geo.get("altitude", None)
            alt = float(alt_raw) if alt_raw is not None else None
        except (ValueError, TypeError):
            continue
        if (
            math.isfinite(lat) and math.isfinite(lon)
            and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0
            and (abs(lat) > 1e-7 or abs(lon) > 1e-7)
        ):
            out["lat"] = lat
            out["lon"] = lon
            if alt is not None and math.isfinite(alt) and abs(alt) > 1e-4:
                out["alt"] = alt
            break

    desc = str(data.get("description") or "").strip()
    out["description"] = desc or None
    out["is_favorite"] = bool(data.get("favorited", False))
    out["is_trashed"] = bool(data.get("trashed", False))
    out["is_archived"] = bool(data.get("archived", False))
    return out


def resolve_datetime_with_dst(
    utc_timestamp: int,
    lat: float | None = None,
    lon: float | None = None,
    tz_mode: str | None = None,
    default_tz: ZoneInfo | None = None,
) -> dict:
    global worker_tz
    dt_utc = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=int(utc_timestamp))
    eff_mode = tz_mode or _resolve_configured_tz_mode()

    if eff_mode == "UTC":
        target_tz = timezone.utc
    else:
        target_tz = default_tz or worker_tz or get_configured_timezone()
        if eff_mode == "GPS_OR_SETTINGS" and tf_instance and lat is not None and lon is not None and (abs(lat) > 1e-7 or abs(lon) > 1e-7):
            try:
                tz_name = tf_instance.timezone_at(lng=lon, lat=lat)
                if tz_name:
                    target_tz = ZoneInfo(tz_name)
            except Exception:
                target_tz = default_tz or worker_tz or get_configured_timezone()

    dt_local = dt_utc.astimezone(target_tz)
    raw_offset = dt_local.strftime("%z")
    exif_offset = f"{raw_offset[:3]}:{raw_offset[3:]}" if len(raw_offset) == 5 else "+01:00"

    return {
        "dt_local": dt_local,
        "dt_utc": dt_utc,
        "exif_local_str": dt_local.strftime("%Y:%m:%d %H:%M:%S"),
        "exif_utc_str": dt_utc.strftime("%Y:%m:%d %H:%M:%S"),
        "iso_local_with_tz": dt_local.strftime("%Y-%m-%dT%H:%M:%S") + exif_offset,
        "offset_str": exif_offset
    }


_WIN_RESERVED_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def sanitize_fs_component(raw_name: str, allow_comma: bool = True, max_chars: int = 120, fallback: str = "media") -> str:
    pattern = r'[<>:"/\\|?*\x00-\x1f]' if allow_comma else r'[<>:"/\\|?*,\x00-\x1f]'
    clean = re.sub(pattern, '_', unicodedata.normalize("NFC", str(raw_name or ""))).strip('. ')
    if not clean:
        clean = fallback
    if clean.upper() in _WIN_RESERVED_NAMES:
        clean = f"_{clean}"
    if max_chars > 12 and len(clean) > max_chars:
        h = hashlib.blake2b(clean.encode("utf-8"), digest_size=4).hexdigest()
        clean = f"{clean[:max_chars - 9].rstrip('. ')}_{h}"
    return clean


_GENERIC_FOLDERS_LOWER = {g.lower() for g in GENERIC_FOLDERS} | {"favoris", "favorites", "starred"}


def detect_custom_album(media_path: Path) -> str | None:
    folder_name = media_path.parent.name.replace("\xa0", " ").strip()
    if folder_name.lower() in _GENERIC_FOLDERS_LOWER:
        return None
    if re.match(r'^Photos from \d{4}$', folder_name, re.IGNORECASE):
        return None
    if re.match(r'^Photos de \d{4}$', folder_name, re.IGNORECASE):
        return None
    if re.match(r'^\d{4}$', folder_name):
        return None
    clean_name = re.sub(r'[<>:"/\\|?*,\x00-\x1f]', '_', unicodedata.normalize("NFC", folder_name)).strip('. ')
    if not clean_name or clean_name in {".", ".."}:
        return None
    return clean_name


def detect_takeout_year_label(media_path: Path, time_info: dict | None = None) -> str | None:
    folder_name = media_path.parent.name.replace("\xa0", " ").strip()
    for pat in (
        r'^Photos from (\d{4})$',
        r'^Photos de (\d{4})$',
        r'^(\d{4})$',
    ):
        m = re.match(pat, folder_name, re.IGNORECASE)
        if m:
            return m.group(1)
    if time_info and time_info.get("dt_local"):
        return str(time_info["dt_local"].year)
    return None


def resolve_takeout_album_name(
    media_path: Path,
    time_info: dict | None = None,
    keep_structure: bool = True,
    wrap_google_album: bool = False,
    is_favorite: bool = False,
    is_trashed: bool = False,
) -> str | None:
    if not wrap_google_album:
        return detect_custom_album(media_path) if keep_structure else None

    if is_trashed:
        return "Google Photos/Corbeille"

    tokens: list[str] = []
    year_lbl = detect_takeout_year_label(media_path, time_info)
    if year_lbl:
        tokens.append(f"Google Photos/{year_lbl}")
    custom = detect_custom_album(media_path)
    if custom:
        tokens.append(f"Google Photos/Albums/{custom}")
    if is_favorite:
        tokens.append("Google Photos/Favoris")
    if not tokens:
        tokens.append("Google Photos")
    return ", ".join(dict.fromkeys(tokens))


def atomic_transfer(src: Path, target_dir: Path, new_stem: str, ext: str) -> Path:
    os.makedirs(_win_long_path(target_dir), exist_ok=True)
    # Garde une marge sûre sous la limite Windows MAX_PATH (260) y compris avec suffixe _123 et liens Albums/Favoris
    avail_for_stem = max(24, min(140, 232 - len(str(target_dir)) - len(ext) - 8))
    clean_stem = sanitize_fs_component(new_stem, allow_comma=True, max_chars=avail_for_stem, fallback="media")
    lp_src = _win_long_path(src)
    src_resolved = src.resolve()
    candidate = target_dir / f"{clean_stem}{ext}"
    counter = 1
    while True:
        lp_cand = _win_long_path(candidate)
        try:
            if os.path.exists(lp_cand) and candidate.resolve() == src_resolved:
                return candidate
        except OSError:
            pass
        try:
            fd = os.open(lp_cand, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.close(fd)
            tmp_cand = candidate.with_name(f".{candidate.stem}.{threading.get_ident()}.tmp{ext}")
            lp_tmp = _win_long_path(tmp_cand)
            try:
                shutil.copy2(lp_src, lp_tmp)
                os.replace(lp_tmp, lp_cand)
                return candidate
            except Exception:
                try:
                    if os.path.exists(lp_tmp):
                        os.unlink(lp_tmp)
                except OSError:
                    pass
                try:
                    if os.path.exists(lp_cand):
                        os.unlink(lp_cand)
                except OSError:
                    pass
                raise
        except FileExistsError:
            candidate = target_dir / f"{clean_stem}_{counter}{ext}"
            counter += 1


def extract_date_from_filename(filename: str) -> int | None:
    clean = re.sub(r'^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_', '', filename)
    tz = timezone.utc if _resolve_configured_tz_mode() == "UTC" else (worker_tz or get_configured_timezone())

    m = re.search(r'(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])[-_.\sT]+([01]\d|2[0-3])[-_.]?([0-5]\d)[-_.]?([0-5]\d)', clean)
    if m:
        try:
            y, mo, d, h, mi, s = map(int, m.groups())
            return int(datetime(y, mo, d, h, mi, s, tzinfo=tz).timestamp())
        except Exception:
            pass

    m_hm = re.search(r'(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])[-_.\sT]+([01]\d|2[0-3])[-_.]?([0-5]\d)(?:[^\d]|$)', clean)
    if m_hm:
        try:
            y, mo, d, h, mi = map(int, m_hm.groups())
            return int(datetime(y, mo, d, h, mi, 0, tzinfo=tz).timestamp())
        except Exception:
            pass

    m2 = re.search(r'(?:^|[^\d])(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[^\d]|$)', clean)
    if m2:
        try:
            y, mo, d = map(int, m2.groups())
            return int(datetime(y, mo, d, 12, 0, 0, tzinfo=tz).timestamp())
        except Exception:
            pass

    m_ms = re.search(r'(?:^|[^\d])(1[0-9]{12})(?:[^\d]|$)', clean)
    if m_ms:
        try:
            ts_sec = int(m_ms.group(1)) // 1000
            if 946684800 <= ts_sec <= 2082758400:
                return ts_sec
        except Exception:
            pass

    return None


_PILLOW_EXIF_EXTS = {".jpg", ".jpeg", ".tif", ".tiff", ".webp"}


def _dms_to_deg(vals, ref: str | None) -> float | None:
    try:
        d, m, s = (float(vals[0]), float(vals[1]), float(vals[2]))
        deg = d + (m / 60.0) + (s / 3600.0)
        if ref and str(ref).strip().upper() in ("S", "W"):
            deg = -deg
        return deg if math.isfinite(deg) else None
    except Exception:
        return None


def _extract_exif_pillow_fast(media_path: Path) -> tuple[int | None, float | None, float | None, float | None]:
    """Lit rapidement date EXIF et GPS via Pillow sans appeler ExifTool."""
    try:
        from PIL import Image
        with Image.open(media_path) as im:
            exif = im.getexif()
            if not exif:
                return (None, None, None, None)
            sub_ifd = exif.get_ifd(34665) if hasattr(exif, "get_ifd") else {}
            off_str = (
                sub_ifd.get(36881)
                or sub_ifd.get(36880)
                or exif.get(36881)
                or exif.get(36880)
            )
            ts = None
            for raw_dt in (
                sub_ifd.get(36867),  # DateTimeOriginal
                sub_ifd.get(36868),  # DateTimeDigitized
                exif.get(36867),
                exif.get(36868),
                exif.get(306),       # DateTime
            ):
                if raw_dt:
                    ts = _parse_exif_datetime_str(str(raw_dt), is_utc_tag=False, offset_str=str(off_str) if off_str else None)
                    if ts:
                        break
            lat = lon = alt = None
            gps_ifd = exif.get_ifd(34853) if hasattr(exif, "get_ifd") else {}
            if gps_ifd and gps_ifd.get(2) is not None and gps_ifd.get(4) is not None:
                glat = _dms_to_deg(gps_ifd.get(2), gps_ifd.get(1))
                glon = _dms_to_deg(gps_ifd.get(4), gps_ifd.get(3))
                if glat is not None and glon is not None and (abs(glat) > 1e-7 or abs(glon) > 1e-7):
                    lat, lon = glat, glon
                    if gps_ifd.get(6) is not None:
                        try:
                            galt = float(gps_ifd.get(6))
                            if math.isfinite(galt):
                                alt = -abs(galt) if gps_ifd.get(5) in (1, b"\x01") else galt
                        except Exception:
                            pass
            return (ts, lat, lon, alt)
    except Exception:
        return (None, None, None, None)


def _parse_exif_datetime_str(raw_val: str, is_utc_tag: bool = False, offset_str: str | None = None) -> int | None:
    s = str(raw_val or "").strip()
    if not s or s.startswith("0000"):
        return None
    m_tz = re.match(r'^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?\s*([+-]\d{2}:?\d{2}|Z)?', s)
    if not m_tz:
        return None
    try:
        y, mo, d, h, mi, sec = map(int, m_tz.groups()[:6])
        tz_tok = (m_tz.group(7) or offset_str or "").strip().rstrip("\x00")
        tz_obj = None
        if tz_tok:
            if tz_tok == "Z":
                tz_obj = timezone.utc
            else:
                off = tz_tok.replace(":", "")
                if len(off) == 5 and off[0] in ("+", "-"):
                    sign = 1 if off[0] == "+" else -1
                    oh, om = int(off[1:3]), int(off[3:5])
                    tz_obj = timezone(sign * timedelta(hours=oh, minutes=om))
        if tz_obj is None:
            if is_utc_tag or _resolve_configured_tz_mode() == "UTC":
                tz_obj = timezone.utc
            else:
                tz_obj = worker_tz or get_configured_timezone()
        ts = int(datetime(y, mo, d, h, mi, sec, tzinfo=tz_obj).timestamp())
        return ts
    except Exception:
        return None


READONLY_EXIF_EXTS = {".bmp", ".ico", ".svg", ".avi", ".wmv", ".flv", ".mkv", ".webm", ".mts", ".m2ts", ".3g2", ".mpg", ".mpeg"}


def detect_real_media_extension(file_path: Path) -> str | None:
    try:
        with open(_win_long_path(file_path), "rb") as f:
            hdr = f.read(16)
    except Exception:
        return None
    if len(hdr) < 4:
        return None
    if hdr.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if hdr.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if hdr.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if hdr.startswith(b"BM"):
        return ".bmp"
    if hdr[:4] == b"RIFF" and hdr[8:12] == b"WEBP":
        return ".webp"
    if hdr[4:8] == b"ftyp":
        brand = hdr[8:12]
        if brand in (b"heic", b"heix", b"mif1", b"msf1"):
            return ".heic"
        if brand in (b"heif",):
            return ".heif"
        if brand in (b"avif", b"avis"):
            return ".avif"
        if brand in (b"qt  ",):
            return ".mov"
        return ".mp4"
    return None


def _sanitize_exiftool_tag_value(val: str) -> str:
    # Les retours à la ligne cassent le format stdin -@ argfile d'ExifTool ; on les normalise en espace.
    return re.sub(r'[\r\n\x00-\x1f]+', ' ', unicodedata.normalize("NFC", str(val))).strip()


def build_exiftool_tags(
    time_info: dict | None,
    is_video: bool,
    ext_lower: str = "",
    lat: float | None = None,
    lon: float | None = None,
    alt: float | None = None,
    description: str | None = None,
    is_favorite: bool = False,
    album_name: str | None = None,
) -> dict:
    tags: dict = {}
    if time_info:
        if not is_video:
            tags["DateTimeOriginal"] = time_info["exif_local_str"]
            tags["CreateDate"] = time_info["exif_local_str"]
            tags["ModifyDate"] = time_info["exif_local_str"]
            tags["OffsetTime"] = time_info["offset_str"]
            tags["OffsetTimeOriginal"] = time_info["offset_str"]
            tags["OffsetTimeDigitized"] = time_info["offset_str"]
            tags["XMP:DateTimeOriginal"] = time_info["iso_local_with_tz"]
            tags["XMP:CreateDate"] = time_info["iso_local_with_tz"]
        else:
            if not ext_lower or ext_lower in QUICKTIME_VIDEO_EXTS:
                tags["QuickTime:CreateDate"] = time_info["exif_utc_str"]
                tags["QuickTime:ModifyDate"] = time_info["exif_utc_str"]
                tags["QuickTime:TrackCreateDate"] = time_info["exif_utc_str"]
                tags["QuickTime:MediaCreateDate"] = time_info["exif_utc_str"]
                tags["Keys:CreationDate"] = time_info["iso_local_with_tz"]
            tags["XMP:CreateDate"] = time_info["iso_local_with_tz"]
            tags["XMP:DateTimeOriginal"] = time_info["iso_local_with_tz"]

    if lat is not None and lon is not None and (abs(lat) > 1e-7 or abs(lon) > 1e-7):
        tags["GPSLatitude"] = abs(lat)
        tags["GPSLatitudeRef"] = "N" if lat >= 0 else "S"
        tags["GPSLongitude"] = abs(lon)
        tags["GPSLongitudeRef"] = "E" if lon >= 0 else "W"
        if alt is not None and math.isfinite(alt):
            tags["GPSAltitude"] = abs(alt)
            tags["GPSAltitudeRef"] = 0 if alt >= 0 else 1

    if description:
        safe_desc = _sanitize_exiftool_tag_value(description)
        if safe_desc:
            if not is_video:
                tags["ImageDescription"] = safe_desc
            tags["XMP:Description"] = safe_desc
    if is_favorite:
        if not is_video:
            tags["Rating"] = 5
        tags["XMP:Rating"] = 5
    if album_name:
        safe_alb = _sanitize_exiftool_tag_value(album_name)
        if safe_alb:
            if not is_video:
                tags["Keywords"] = safe_alb
            tags["XMP:Subject"] = safe_alb
    return tags


def _extract_exiftool_error_detail(et: exiftool.ExifToolHelper, exc: Exception) -> str:
    raw_stderr = str(getattr(exc, "stderr", "") or getattr(et, "last_stderr", "") or "").strip()
    if raw_stderr:
        lines = [ln.strip() for ln in raw_stderr.splitlines() if ln.strip()]
        if lines:
            return lines[-1][:260]
    return str(exc)[:260]


def _write_video_tags_safely(
    et: exiftool.ExifToolHelper,
    file_path: Path,
    tags: dict,
    ext_lower: str,
    real_ext: str | None,
) -> tuple[bool, str | None]:
    """Écrit les métadonnées vidéo sur une copie temporaire et vérifie l'intégrité avant remplacement."""
    try:
        orig_size = file_path.stat().st_size
    except OSError as exc:
        return (False, str(exc)[:260])

    # Ne pas utiliser -m (IgnoreMinorErrors) ni -F sur les vidéos car cela peut supprimer/tronquer des atomes de fin
    video_params = ["-overwrite_original", "-P", "-q", "-api", "QuickTimeUTC=0"]
    target_ext = real_ext if (real_ext and real_ext in VIDEO_EXTS) else (ext_lower or ".mp4")
    tmp_vid = file_path.with_name(f".{file_path.stem}.{threading.get_ident()}.exif{target_ext}")
    write_tags = build_exiftool_tags_for_xmp_or_ext(tags, target_ext)
    if not write_tags:
        return (True, None)

    try:
        shutil.copy2(_win_long_path(file_path), _win_long_path(tmp_vid))
        et.set_tags([str(tmp_vid)], tags=write_tags, params=video_params)
        new_size = tmp_vid.stat().st_size if tmp_vid.exists() else 0
        if new_size <= 0 or (orig_size >= 1024 and new_size < int(orig_size * 0.8)):
            return (False, f"Écriture métadonnées vidéo refusée : taille anormale ({new_size}/{orig_size} octets), original conservé")
        post_ok, post_reason = check_video_integrity(tmp_vid, deep=True)
        if not post_ok:
            pre_ok, _ = check_video_integrity(file_path, deep=True)
            if pre_ok:
                return (False, f"Écriture métadonnées vidéo annulée ({post_reason or 'flux tronqué'}), original conservé")
        os.replace(_win_long_path(tmp_vid), _win_long_path(file_path))
        return (True, None)
    except Exception as exc:
        return (False, _extract_exiftool_error_detail(et, exc))
    finally:
        try:
            if tmp_vid.exists():
                tmp_vid.unlink()
        except OSError:
            pass


def write_tags_resilient(
    et: exiftool.ExifToolHelper,
    file_path: Path,
    tags: dict,
    is_video: bool = False,
) -> tuple[bool, str | None]:
    if not tags or not file_path.exists():
        return (True, None)

    ext_lower = file_path.suffix.lower()
    real_ext = detect_real_media_extension(file_path)
    if ext_lower in READONLY_EXIF_EXTS or real_ext in READONLY_EXIF_EXTS:
        return (True, None)

    effective_video = bool(is_video or ext_lower in VIDEO_EXTS or (real_ext in VIDEO_EXTS if real_ext else False))
    if effective_video:
        return _write_video_tags_safely(et, file_path, tags, ext_lower, real_ext)

    base_params = ["-overwrite_original", "-P", "-m", "-q", "-api", "QuickTimeUTC=0"]
    try:
        et.set_tags([str(file_path)], tags=tags, params=base_params)
        return (True, None)
    except Exception as first_err:
        err_msg = _extract_exiftool_error_detail(et, first_err)

    # Tentative 2 : extension trompeuse fréquente sur Google Takeout (ex: PNG ou WebP nommé .jpg)
    if real_ext and real_ext != ext_lower:
        alias_path = file_path.with_name(f"{file_path.stem}_exifalias_{int(time.time() * 1000)}{real_ext}")
        try:
            shutil.copy2(file_path, alias_path)
            alias_tags = build_exiftool_tags_for_xmp_or_ext(tags, real_ext)
            et.set_tags([str(alias_path)], tags=alias_tags, params=base_params)
            os.replace(alias_path, file_path)
            return (True, None)
        except Exception as alias_err:
            err_msg = _extract_exiftool_error_detail(et, alias_err)
            if alias_path.exists():
                try:
                    alias_path.unlink()
                except Exception:
                    pass

    # Tentative 3 : repli tags XMP + GPS essentiels avec -F (ignore IFD corrompus pour images)
    xmp_tags = {
        k: v for k, v in tags.items()
        if k.startswith(("XMP:", "GPS"))
    }
    if xmp_tags:
        try:
            et.set_tags([str(file_path)], tags=xmp_tags, params=["-overwrite_original", "-P", "-m", "-F", "-q"])
            return (True, None)
        except Exception as xmp_err:
            err_msg = _extract_exiftool_error_detail(et, xmp_err)

    return (False, err_msg)


def build_exiftool_tags_for_xmp_or_ext(tags: dict, real_ext: str) -> dict:
    if real_ext in QUICKTIME_VIDEO_EXTS or real_ext not in VIDEO_EXTS:
        return dict(tags)
    return {k: v for k, v in tags.items() if not k.startswith(("QuickTime:", "Keys:"))}


def _extract_primary_album_folder(album_name: str | None) -> str | None:
    for raw_tok in str(album_name or "").split(","):
        tok = raw_tok.strip()
        if not tok:
            continue
        low = tok.lower()
        if low in ("google photos", "google photos/favoris", "google photos/corbeille", "favoris", "corbeille"):
            continue
        if re.fullmatch(r"google photos/(19|20)\d{2}", low):
            continue
        if low.startswith("google photos/albums/"):
            tok = tok[len("google photos/albums/"):].strip()
        safe = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", tok).strip(" .")
        if safe:
            return safe
    return None


def _create_album_copy_or_link(src_dest_path: Path, target_folder: Path, base_name: str, ext: str) -> None:
    """Crée un lien matériel (ou copie si volume différent) dans Albums/<Album> pour le mode BOTH."""
    if not src_dest_path.exists():
        return
    try:
        target_folder.mkdir(parents=True, exist_ok=True)
        src_st = os.stat(_win_long_path(src_dest_path))
        clean_base = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", base_name).strip(" .") or "media"
        candidate = target_folder / f"{clean_base}{ext}"
        counter = 1
        while candidate.exists():
            try:
                cst = os.stat(_win_long_path(candidate))
                if cst.st_ino == src_st.st_ino and cst.st_dev == src_st.st_dev:
                    return
            except OSError:
                pass
            candidate = target_folder / f"{clean_base}_{counter}{ext}"
            counter += 1
        try:
            os.link(_win_long_path(src_dest_path), _win_long_path(candidate))
        except OSError:
            shutil.copy2(_win_long_path(src_dest_path), _win_long_path(candidate))
    except Exception:
        pass


def process_single_file(media_item: Path | tuple) -> tuple:
    global worker_et, worker_dest_dir, worker_is_takeout, worker_organize, worker_keep_structure, worker_wrap_google_album, worker_album_copy_mode, worker_fix_metadata
    prematched_json: str | None = None
    has_prematch = False
    extra_meta: dict | None = None
    if isinstance(media_item, tuple):
        media_path = Path(media_item[0])
        prematched_json = media_item[1] if len(media_item) > 1 else None
        extra_meta = media_item[2] if len(media_item) > 2 and isinstance(media_item[2], dict) else None
        has_prematch = True
    else:
        media_path = Path(media_item)
    try:
        ext_lower = media_path.suffix.lower()
        if ext_lower not in ALL_MEDIA_EXTS:
            return (str(media_path), None, None, "unsupported", None, None, 0, 0, 0, None, None, None, 0, None, None)

        et = None
        timestamp = None
        lat, lon, alt = None, None, None
        duration_sec = None
        description = None
        is_favorite = 0
        is_trashed = 0
        is_archived = 0
        status = "no_metadata"
        is_video = ext_lower in VIDEO_EXTS
        meta_warn: str | None = None
        emb_ts: int | None = None
        emb_lat: float | None = None
        emb_lon: float | None = None

        if worker_is_takeout:
            parent_low = media_path.parent.name.replace("\xa0", " ").strip().lower()
            if parent_low in ("corbeille", "trash", "bin"):
                is_trashed = 1
            elif parent_low in ("favoris", "favorites", "starred"):
                is_favorite = 1
            if has_prematch:
                json_path = Path(prematched_json) if prematched_json else None
            else:
                json_path = find_matching_json(media_path)
            if json_path:
                jmeta = extract_takeout_json_metadata(json_path)
                if worker_fix_metadata:
                    if jmeta["timestamp"] is not None:
                        timestamp = jmeta["timestamp"]
                        status = "json_matched"
                    if jmeta["lat"] is not None and jmeta["lon"] is not None:
                        lat, lon, alt = jmeta["lat"], jmeta["lon"], jmeta["alt"]
                    description = jmeta["description"]
                if jmeta["is_favorite"]:
                    is_favorite = 1
                if jmeta["is_trashed"]:
                    is_trashed = 1
                if jmeta["is_archived"]:
                    is_archived = 1

        if (timestamp is None or lat is None or (worker_fix_metadata and not is_trashed)) and ext_lower in _PILLOW_EXIF_EXTS:
            pil_ts, pil_lat, pil_lon, pil_alt = _extract_exif_pillow_fast(media_path)
            if pil_ts is not None:
                emb_ts = pil_ts
                if timestamp is None:
                    timestamp = pil_ts
                    status = "exif_fallback"
            if pil_lat is not None and pil_lon is not None:
                emb_lat, emb_lon = pil_lat, pil_lon
                if lat is None:
                    lat, lon = pil_lat, pil_lon
                    if alt is None:
                        alt = pil_alt

        if timestamp is None or lat is None or is_video:
            for _et_attempt in range(2):
                try:
                    et = _ensure_worker_et()
                    meta = et.get_tags(
                        [_win_long_path(media_path)],
                        tags=[
                            "DateTimeOriginal", "CreateDate", "MediaCreateDate", "TrackCreateDate",
                            "Keys:CreationDate", "OffsetTimeOriginal", "OffsetTime",
                            "XMP:DateTimeOriginal", "XMP:CreateDate",
                            "GPSLatitude", "GPSLongitude", "GPSAltitude", "Duration",
                            "Composite:GPSLatitude", "Composite:GPSLongitude", "Composite:GPSAltitude",
                            "XMP:GPSLatitude", "XMP:GPSLongitude", "QuickTime:GPSCoordinates", "Keys:GPSCoordinates",
                        ]
                    )[0]
                    break
                except Exception:
                    meta = None
                    _reset_worker_et()
            if meta:
                try:
                    off_str = meta.get("EXIF:OffsetTimeOriginal") or meta.get("EXIF:OffsetTime")
                    for tag_name, is_utc in (
                        ("EXIF:DateTimeOriginal", False),
                        ("EXIF:CreateDate", False),
                        ("Keys:CreationDate", False),
                        ("XMP:DateTimeOriginal", False),
                        ("XMP:CreateDate", False),
                        ("QuickTime:CreateDate", True),
                        ("QuickTime:MediaCreateDate", True),
                        ("QuickTime:TrackCreateDate", True),
                    ):
                        if meta.get(tag_name):
                            parsed_ts = _parse_exif_datetime_str(meta[tag_name], is_utc_tag=is_utc, offset_str=off_str)
                            if parsed_ts is not None:
                                emb_ts = parsed_ts
                                if timestamp is None:
                                    timestamp = parsed_ts
                                    status = "exif_fallback"
                                break
                    gps_cand: tuple[float, float, float | None] | None = None
                    for lat_k, lon_k, alt_k in (
                        ("EXIF:GPSLatitude", "EXIF:GPSLongitude", "EXIF:GPSAltitude"),
                        ("Composite:GPSLatitude", "Composite:GPSLongitude", "Composite:GPSAltitude"),
                        ("XMP:GPSLatitude", "XMP:GPSLongitude", "XMP:GPSAltitude"),
                    ):
                        if lat_k in meta and lon_k in meta and meta[lat_k] is not None and meta[lon_k] is not None:
                            try:
                                elat = float(meta[lat_k])
                                elon = float(meta[lon_k])
                                if math.isfinite(elat) and math.isfinite(elon) and (abs(elat) > 1e-7 or abs(elon) > 1e-7):
                                    ealt = None
                                    if meta.get(alt_k) is not None:
                                        av = float(meta[alt_k])
                                        if math.isfinite(av):
                                            ealt = av
                                    gps_cand = (elat, elon, ealt)
                                    break
                            except (ValueError, TypeError):
                                pass
                    if gps_cand is None:
                        raw_coords = meta.get("QuickTime:GPSCoordinates") or meta.get("Keys:GPSCoordinates")
                        if raw_coords is not None:
                            try:
                                parts_c = (
                                    list(raw_coords)
                                    if isinstance(raw_coords, (list, tuple))
                                    else re.split(r"[\s,;]+", str(raw_coords).strip())
                                )
                                if len(parts_c) >= 2:
                                    elat = float(parts_c[0])
                                    elon = float(parts_c[1])
                                    if math.isfinite(elat) and math.isfinite(elon) and (abs(elat) > 1e-7 or abs(elon) > 1e-7):
                                        ealt = float(parts_c[2]) if len(parts_c) >= 3 else None
                                        if ealt is not None and not math.isfinite(ealt):
                                            ealt = None
                                        gps_cand = (elat, elon, ealt)
                            except (ValueError, TypeError):
                                pass
                    if gps_cand is not None:
                        emb_lat, emb_lon, cand_alt = gps_cand
                        if lat is None:
                            lat, lon = emb_lat, emb_lon
                            if alt is None and cand_alt is not None:
                                alt = cand_alt
                    if is_video:
                        dur_val = meta.get("QuickTime:Duration") or meta.get("Composite:Duration")
                        if dur_val is not None:
                            duration_sec = float(dur_val)
                except Exception:
                    pass

        if not timestamp:
            fn_ts = extract_date_from_filename(media_path.name)
            if fn_ts:
                timestamp = fn_ts
                status = "filename_date"

        if not timestamp:
            mtime = int(media_path.stat().st_mtime)
            is_today = (abs(time.time() - mtime) < 86400 * 2)
            if not (worker_is_takeout and worker_fix_metadata) and not is_today:
                timestamp = mtime
                status = "mtime_fallback"
            else:
                status = "no_metadata"
                timestamp = 0

        if extra_meta and extra_meta.get("force_favorite"):
            is_favorite = 1
        if extra_meta and extra_meta.get("force_archived"):
            is_archived = 1
        time_info = resolve_datetime_with_dst(timestamp, lat, lon) if (timestamp is not None and timestamp != 0) else None
        album_name = (
            resolve_takeout_album_name(
                media_path,
                time_info,
                worker_keep_structure,
                worker_wrap_google_album,
                is_favorite=bool(is_favorite),
                is_trashed=bool(is_trashed),
            )
            if worker_is_takeout
            else detect_custom_album(media_path)
        )
        if extra_meta and extra_meta.get("extra_albums") and (not worker_is_takeout or worker_keep_structure or worker_wrap_google_album):
            existing_toks = [t.strip() for t in str(album_name or "").split(",") if t.strip()]
            for ea in extra_meta["extra_albums"]:
                clean_ea = sanitize_fs_component(str(ea or "").strip(), allow_comma=False, max_chars=120, fallback="")
                if not clean_ea:
                    continue
                if worker_is_takeout and worker_wrap_google_album and not clean_ea.lower().startswith("google photos/"):
                    clean_ea = f"Google Photos/Albums/{clean_ea}"
                if clean_ea not in existing_toks:
                    existing_toks.append(clean_ea)
            album_name = ", ".join(existing_toks) if existing_toks else None
        trashed_at = int(time.time()) if is_trashed else None

        primary_album = _extract_primary_album_folder(album_name)
        copy_mode = worker_album_copy_mode if worker_is_takeout else "ALBUMS_ONLY"
        pending_album_link: tuple[Path, str] | None = None
        if is_trashed:
            target_folder = worker_dest_dir / "Phototo" / "corbeille"
            dest_path = atomic_transfer(media_path, target_folder, media_path.stem, media_path.suffix)
            status = "trashed"
        elif not worker_organize and not worker_is_takeout:
            dest_path = media_path
        elif primary_album and copy_mode == "ALBUMS_ONLY":
            target_folder = worker_dest_dir / "Albums" / primary_album
            stem_out = f"{time_info['dt_local'].strftime('%Y-%m-%d_%H-%M-%S')}_{media_path.stem}" if time_info else media_path.stem
            dest_path = atomic_transfer(media_path, target_folder, stem_out, media_path.suffix)
        elif time_info:
            dt_local = time_info["dt_local"]
            target_folder = worker_dest_dir / str(dt_local.year) / MOIS_FR[dt_local.month]
            file_prefix = dt_local.strftime("%Y-%m-%d_%H-%M-%S")
            stem_out = f"{file_prefix}_{media_path.stem}"
            dest_path = atomic_transfer(media_path, target_folder, stem_out, media_path.suffix)
            if primary_album and copy_mode == "BOTH":
                pending_album_link = (worker_dest_dir / "Albums" / primary_album, stem_out)
        elif primary_album and copy_mode == "BOTH":
            target_folder = worker_dest_dir / "Albums" / primary_album
            dest_path = atomic_transfer(media_path, target_folder, media_path.stem, media_path.suffix)
        else:
            target_folder = worker_dest_dir / "Phototo" / "quarantaine" / "inclassables"
            dest_path = atomic_transfer(media_path, target_folder, media_path.stem, media_path.suffix)
            if primary_album and copy_mode == "BOTH":
                pending_album_link = (worker_dest_dir / "Albums" / primary_album, media_path.stem)

        if not is_trashed and worker_is_takeout and worker_fix_metadata and os.path.exists(_win_long_path(dest_path)):
            ts_already_matches = (
                (timestamp is None or timestamp == 0)
                or (emb_ts is not None and abs(int(emb_ts) - int(timestamp)) <= 2)
            )
            gps_already_matches = (
                (lat is None or lon is None)
                or (
                    emb_lat is not None and emb_lon is not None
                    and abs(emb_lat - lat) <= 1e-5 and abs(emb_lon - lon) <= 1e-5
                )
            )
            can_skip_exif_write = (
                ts_already_matches
                and gps_already_matches
                and not description
                and not is_favorite
                and not primary_album
            )
            if not can_skip_exif_write:
                tags = build_exiftool_tags(
                    time_info=time_info,
                    is_video=is_video,
                    ext_lower=ext_lower,
                    lat=lat,
                    lon=lon,
                    alt=alt,
                    description=description,
                    is_favorite=bool(is_favorite),
                    album_name=album_name,
                )
                if tags:
                    if et is None:
                        et = _ensure_worker_et()
                    ok_write, write_err = write_tags_resilient(et, dest_path, tags, is_video=is_video)
                    if not ok_write:
                        _reset_worker_et()
                        et = _ensure_worker_et()
                        ok_write, write_err = write_tags_resilient(et, dest_path, tags, is_video=is_video)
                    if not ok_write and write_err:
                        meta_warn = write_err[:240]

            if timestamp is not None and timestamp != 0:
                try:
                    os.utime(_win_long_path(dest_path), (timestamp, timestamp))
                except Exception:
                    pass

        if pending_album_link is not None and os.path.exists(_win_long_path(dest_path)):
            _create_album_copy_or_link(dest_path, pending_album_link[0], pending_album_link[1], media_path.suffix)

        if not is_trashed and os.path.exists(_win_long_path(dest_path)) and is_favorite:
            _create_album_copy_or_link(dest_path, worker_dest_dir / "Phototo" / "favoris", dest_path.stem, dest_path.suffix)

        f_size = os.stat(_win_long_path(dest_path)).st_size if os.path.exists(_win_long_path(dest_path)) else 0
        return (
            str(media_path), str(dest_path), str(dest_path), status, timestamp, trashed_at,
            is_favorite, is_trashed, is_archived, album_name, lat, lon,
            f_size, duration_sec, meta_warn
        )
    except Exception as e:
        return (str(media_path), None, None, "error", None, None, 0, 0, 0, None, None, None, 0, None, str(e))