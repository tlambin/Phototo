from datetime import datetime, timedelta
import json
import os
import re
import threading
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path
from fastapi import APIRouter
from fastapi.responses import FileResponse, Response

from database import get_active_db_and_dest, get_db
from offline_geo import (
    get_admin_boundaries,
    get_cached_city_svg_outlines,
    get_cities_in_bbox_offline,
    get_map_tiles_cache_dir,
    load_cached_city_boundaries,
    reverse_geocode_offline,
    save_cached_city_boundary,
    search_places_offline,
)
from settings_manager import is_online_map_enabled, load_settings
from indexeur_semantique_gps import search_photos_by_natural_text

router = APIRouter()

_MONTHS_FR = {
    "janvier": "01", "janv": "01", "jan": "01",
    "fevrier": "02", "fev": "02",
    "mars": "03", "mar": "03",
    "avril": "04", "avr": "04",
    "mai": "05",
    "juin": "06",
    "juillet": "07", "juil": "07",
    "aout": "08",
    "septembre": "09", "sept": "09", "sep": "09",
    "octobre": "10", "oct": "10",
    "novembre": "11", "nov": "11",
    "decembre": "12", "dec": "12",
}

_PLACES_BBOX = {
    # Villes & pays courants (lat_min, lat_max, lon_min, lon_max)
    "paris": (48.70, 48.98, 2.15, 2.55),
    "lyon": (45.65, 45.85, 4.72, 4.95),
    "marseille": (43.18, 43.40, 5.25, 5.55),
    "nice": (43.64, 43.76, 7.18, 7.33),
    "toulouse": (43.52, 43.68, 1.34, 1.54),
    "bordeaux": (44.78, 44.92, -0.68, -0.48),
    "lille": (50.57, 50.69, 2.98, 3.15),
    "nantes": (47.15, 47.30, -1.65, -1.45),
    "strasbourg": (48.52, 48.65, 7.66, 7.83),
    "montpellier": (43.56, 43.66, 3.80, 3.95),
    "rennes": (48.06, 48.16, -1.75, -1.58),
    "londres": (51.35, 51.65, -0.35, 0.15),
    "london": (51.35, 51.65, -0.35, 0.15),
    "rome": (41.78, 42.00, 12.35, 12.62),
    "roma": (41.78, 42.00, 12.35, 12.62),
    "barcelone": (41.32, 41.47, 2.05, 2.25),
    "barcelona": (41.32, 41.47, 2.05, 2.25),
    "madrid": (40.32, 40.52, -3.82, -3.55),
    "new york": (40.55, 40.92, -74.10, -73.70),
    "tokyo": (35.52, 35.82, 139.55, 139.92),
    "france": (41.30, 51.15, -5.20, 9.60),
    "espagne": (35.90, 43.85, -9.35, 3.40),
    "italie": (36.60, 47.10, 6.60, 18.60),
    "suisse": (45.80, 47.85, 5.95, 10.50),
    "belgique": (49.45, 51.55, 2.50, 6.45),
    "portugal": (36.90, 42.20, -9.55, -6.15),
    "allemagne": (47.25, 55.10, 5.85, 15.05),
}


def _norm_txt(s: str) -> str:
    return "".join(
        c for c in unicodedata.normalize("NFD", (s or "").lower())
        if unicodedata.category(c) != "Mn"
    )


def _escape_like_token(tok: str) -> str:
    return str(tok or "").replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _date_bounds_ts(start_dt: datetime, end_dt: datetime) -> tuple[int, int]:
    return int(start_dt.timestamp()), int(end_dt.timestamp()) - 1


def _search_photos_metadata(conn, query: str, limit: int = 60) -> list[dict]:
    q_raw = (query or "").strip()
    if not q_raw:
        return []

    conn.create_function("BASENAME", 1, lambda p: Path(p).name.lower() if p else "")
    cur = conn.cursor()
    tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    has_faces = "faces" in tables and "persons" in tables
    has_ocr = "ocr_results" in tables
    has_ocr_fts = "ocr_fts" in tables

    q_norm = _norm_txt(q_raw)
    tokens = [t for t in re.split(r"[\s,;]+", q_norm) if t]
    if not tokens:
        return []

    where_clauses = ["pf.is_duplicate = 0", "pf.is_trashed = 0", "pf.dest_path IS NOT NULL"]
    params = []

    matched_place_bbox = None
    for place_name, bbox in _PLACES_BBOX.items():
        if place_name in q_norm:
            matched_place_bbox = bbox
            break

    for tok in tokens:
        like_val = f"%{_escape_like_token(tok)}%"
        or_parts = [
            "BASENAME(COALESCE(pf.dest_path, '')) LIKE ? ESCAPE '\\'",
            "BASENAME(COALESCE(pf.source_path, '')) LIKE ? ESCAPE '\\'",
            "LOWER(COALESCE(pf.album_name, '')) LIKE ? ESCAPE '\\'",
        ]
        tok_params = [like_val, like_val, like_val]

        if has_faces:
            or_parts.append(
                "EXISTS (SELECT 1 FROM faces f JOIN persons p ON f.person_id = p.person_id "
                "WHERE (f.dest_path = pf.dest_path OR f.source_path = pf.source_path) "
                "AND LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\')"
            )
            tok_params.append(like_val)

        if has_ocr_fts:
            fts_tok = re.sub(r'["*]+', "", tok).strip()
            if fts_tok:
                or_parts.append(
                    "EXISTS (SELECT 1 FROM ocr_fts ofts "
                    "WHERE (ofts.dest_path = pf.dest_path OR ofts.source_path = pf.source_path) "
                    "AND ocr_fts MATCH ?)"
                )
                tok_params.append(f'"{fts_tok}"*')
        elif has_ocr:
            or_parts.append(
                "EXISTS (SELECT 1 FROM ocr_results o "
                "WHERE (o.dest_path = pf.dest_path OR o.source_path = pf.source_path) "
                "AND LOWER(COALESCE(o.full_text, '')) LIKE ? ESCAPE '\\')"
            )
            tok_params.append(like_val)

        # Dates SARGables via plages timestamp quand possibles
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", tok):
            d0 = datetime.strptime(tok, "%Y-%m-%d")
            s_ts, e_ts = _date_bounds_ts(d0, d0 + timedelta(days=1))
            or_parts.append("(pf.timestamp BETWEEN ? AND ?)")
            tok_params.extend([s_ts, e_ts])
        elif re.fullmatch(r"\d{2}/\d{2}/\d{4}", tok):
            d0 = datetime.strptime(tok, "%d/%m/%Y")
            s_ts, e_ts = _date_bounds_ts(d0, d0 + timedelta(days=1))
            or_parts.append("(pf.timestamp BETWEEN ? AND ?)")
            tok_params.extend([s_ts, e_ts])
        elif re.fullmatch(r"\d{2}/\d{4}", tok):
            mm, yyyy = tok.split("/")
            y_i, m_i = int(yyyy), int(mm)
            if 1 <= m_i <= 12:
                d0 = datetime(y_i, m_i, 1)
                d1 = datetime(y_i + (1 if m_i == 12 else 0), 1 if m_i == 12 else m_i + 1, 1)
                s_ts, e_ts = _date_bounds_ts(d0, d1)
                or_parts.append("(pf.timestamp BETWEEN ? AND ?)")
                tok_params.extend([s_ts, e_ts])
        elif re.fullmatch(r"\d{4}-\d{2}", tok):
            yyyy, mm = tok.split("-")
            y_i, m_i = int(yyyy), int(mm)
            if 1 <= m_i <= 12:
                d0 = datetime(y_i, m_i, 1)
                d1 = datetime(y_i + (1 if m_i == 12 else 0), 1 if m_i == 12 else m_i + 1, 1)
                s_ts, e_ts = _date_bounds_ts(d0, d1)
                or_parts.append("(pf.timestamp BETWEEN ? AND ?)")
                tok_params.extend([s_ts, e_ts])
        elif re.fullmatch(r"(19|20)\d{2}", tok):
            y_i = int(tok)
            s_ts, e_ts = _date_bounds_ts(datetime(y_i, 1, 1), datetime(y_i + 1, 1, 1))
            or_parts.append("(pf.timestamp BETWEEN ? AND ?)")
            tok_params.extend([s_ts, e_ts])
        elif tok in _MONTHS_FR:
            or_parts.append("(pf.timestamp > 0 AND strftime('%m', datetime(pf.timestamp, 'unixepoch', 'localtime')) = ?)")
            tok_params.append(_MONTHS_FR[tok])

        # Lieu GPS
        bbox = _PLACES_BBOX.get(tok) or matched_place_bbox
        if bbox:
            lat_min, lat_max, lon_min, lon_max = bbox
            or_parts.append(
                "(pf.latitude IS NOT NULL AND pf.longitude IS NOT NULL "
                "AND pf.latitude BETWEEN ? AND ? AND pf.longitude BETWEEN ? AND ?)"
            )
            tok_params.extend([lat_min, lat_max, lon_min, lon_max])

        where_clauses.append("(" + " OR ".join(or_parts) + ")")
        params.extend(tok_params)

    sql = f"""
        SELECT pf.source_path, pf.dest_path, pf.timestamp, pf.album_name, pf.is_favorite
        FROM processed_files pf
        WHERE {" AND ".join(where_clauses)}
        ORDER BY COALESCE(pf.timestamp, 0) DESC
        LIMIT ?
    """
    params.append(limit)
    cur.execute(sql, params)
    rows = cur.fetchall()
    return [
        {
            "source_path": r["source_path"],
            "dest_path": r["dest_path"],
            "timestamp": r["timestamp"],
            "album_name": r["album_name"],
            "is_favorite": r["is_favorite"],
            "similarity": 100,
            "match_label": "Métadonnées",
        }
        for r in rows
    ]


@router.get("/api/ocr/search")
def api_ocr_search(q: str = ""):
    conn = get_db()
    try:
        cur = conn.cursor()
        if not q.strip():
            cur.execute("""
                SELECT r.* FROM ocr_results r
                LEFT JOIN processed_files pf ON pf.source_path = r.source_path
                WHERE COALESCE(pf.is_duplicate, 0) = 0 AND COALESCE(pf.is_trashed, 0) = 0
                ORDER BY COALESCE(r.timestamp, 0) DESC LIMIT 48
            """)
            results = [dict(r) for r in cur.fetchall()]
        else:
            safe_q = re.sub(r'[^\w\s-]', " ", q.replace('"', " ")).strip()
            if not safe_q:
                return {"results": []}
            cur.execute("""
                SELECT r.* FROM ocr_fts f
                JOIN ocr_results r ON f.source_path = r.source_path
                LEFT JOIN processed_files pf ON pf.source_path = r.source_path
                WHERE ocr_fts MATCH ?
                  AND COALESCE(pf.is_duplicate, 0) = 0 AND COALESCE(pf.is_trashed, 0) = 0
                ORDER BY rank LIMIT 60
            """, (f'"{safe_q}"*',))
            results = [dict(r) for r in cur.fetchall()]
        return {"results": results}
    finally:
        conn.close()


@router.get("/api/semantic/search")
def api_semantic_search(q: str = ""):
    db_p, _ = get_active_db_and_dest()
    conn = get_db()
    try:
        meta_results = _search_photos_metadata(conn, q, limit=60)
    finally:
        conn.close()

    ai_results = []
    ai_warning = None
    try:
        ai_results = search_photos_by_natural_text(db_p, q)
    except Exception as exc:
        import logging
        logging.getLogger("phototo.semantic").warning("Erreur recherche sémantique CLIP : %s", exc)
        ai_results = []
        ai_warning = str(exc)

    seen = set()
    merged = []
    for item in meta_results + ai_results:
        key = item.get("source_path") or item.get("dest_path")
        if not key or key in seen:
            continue
        seen.add(key)
        merged.append(item)
    out = {"results": merged[:60]}
    if ai_warning:
        out["ai_warning"] = ai_warning
    return out


_MAP_POINTS_CACHE_LOCK = threading.Lock()
_MAP_POINTS_CACHE: dict[tuple, dict] = {}
_MAP_POINTS_JSON_CACHE: dict[tuple, bytes] = {}
_EMPTY_GEO_META = {
    "city": "",
    "region": "",
    "country": "",
    "is_foreign": False,
    "place_subtitle": "",
    "place_label": "",
    "city_key": "",
}


def _map_db_file_sig(db_path: Path) -> tuple[str, tuple]:
    norm = os.path.normcase(os.path.abspath(str(db_path)))
    sigs: list[tuple[int, int]] = []
    for cand in (db_path, Path(f"{db_path}-wal")):
        try:
            st = cand.stat()
            if cand.name.endswith("-wal") and st.st_size == 0:
                sigs.append((0, 0))
            else:
                sigs.append((int(st.st_mtime_ns), int(st.st_size)))
        except OSError:
            sigs.append((0, 0))
    return norm, tuple(sigs)


@router.get("/api/map/points")
def api_map_points_http(
    min_lat: float | None = None,
    max_lat: float | None = None,
    min_lon: float | None = None,
    max_lon: float | None = None,
    limit: int = 50000,
):
    safe_limit = max(1, min(100000, int(limit or 50000)))
    map_online_now = is_online_map_enabled()
    try:
        home_country = str(load_settings().get("home_country", "France") or "").strip()
    except Exception:
        home_country = "France"
    db_p, _ = get_active_db_and_dest()
    db_norm, file_sigs = _map_db_file_sig(db_p)
    cache_key = (db_norm, file_sigs, min_lat, max_lat, min_lon, max_lon, safe_limit, home_country, map_online_now)
    with _MAP_POINTS_CACHE_LOCK:
        cached_bytes = _MAP_POINTS_JSON_CACHE.get(cache_key)
    if cached_bytes is not None:
        return Response(content=cached_bytes, media_type="application/json")
    res = api_map_points(min_lat=min_lat, max_lat=max_lat, min_lon=min_lon, max_lon=max_lon, limit=limit)
    payload_bytes = json.dumps(res, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with _MAP_POINTS_CACHE_LOCK:
        if len(_MAP_POINTS_JSON_CACHE) >= 8:
            _MAP_POINTS_JSON_CACHE.clear()
        _MAP_POINTS_JSON_CACHE[cache_key] = payload_bytes
    return Response(content=payload_bytes, media_type="application/json")


def api_map_points(
    min_lat: float | None = None,
    max_lat: float | None = None,
    min_lon: float | None = None,
    max_lon: float | None = None,
    limit: int = 50000,
):
    safe_limit = max(1, min(100000, int(limit or 50000)))
    map_online_now = is_online_map_enabled()
    try:
        home_country = str(load_settings().get("home_country", "France") or "").strip()
    except Exception:
        home_country = "France"

    db_p, _ = get_active_db_and_dest()
    db_norm, file_sigs = _map_db_file_sig(db_p)
    cache_key = (db_norm, file_sigs, min_lat, max_lat, min_lon, max_lon, safe_limit, home_country, map_online_now)
    with _MAP_POINTS_CACHE_LOCK:
        cached_res = _MAP_POINTS_CACHE.get(cache_key)
        if cached_res is not None:
            return cached_res

    conn = get_db()
    geo_map: dict[tuple[float, float], dict] = {}
    total_geo = 0
    raw_rows: list[tuple] = []
    try:
        cur = conn.cursor()
        where_sql = """
            is_duplicate = 0 AND is_trashed = 0
            AND latitude IS NOT NULL AND longitude IS NOT NULL AND (latitude != 0.0 OR longitude != 0.0)
        """
        params: list = []
        if None not in (min_lat, max_lat, min_lon, max_lon):
            where_sql += " AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?"
            params.extend([float(min_lat), float(max_lat), float(min_lon), float(max_lon)])
        total_geo = int(cur.execute(f"SELECT COUNT(*) FROM processed_files WHERE {where_sql}", params).fetchone()[0] or 0)

        conn.row_factory = None
        raw_cur = conn.cursor()
        raw_cur.execute(
            f"""
            SELECT source_path, dest_path, timestamp, modified_at,
                   file_size, width, height, duration_sec,
                   latitude, longitude, album_name, is_favorite, rowid
            FROM processed_files
            WHERE {where_sql}
            ORDER BY COALESCE(timestamp, 0) DESC
            LIMIT ?
            """,
            [*params, safe_limit],
        )
        raw_rows = raw_cur.fetchall()

        home_cmp = _normalize_country_cmp(home_country)
        try:
            cols = {r[1] for r in conn.execute("PRAGMA table_info(geocode_cache)").fetchall()}
            sel_region = "region" if "region" in cols else "''"
            sel_source = "source" if "source" in cols else "'nominatim'"
            for gr in raw_cur.execute(
                f"SELECT lat_key, lon_key, city, {sel_region}, country, display_label, {sel_source} FROM geocode_cache"
            ).fetchall():
                row_source = (gr[6] or "nominatim").strip().lower()
                if map_online_now and row_source == "offline":
                    continue
                city = (gr[2] or "").strip()
                disp = (gr[5] or city).strip()
                if city or disp:
                    region = (gr[3] or "").strip()
                    country = (gr[4] or "").strip()
                    is_foreign = bool(country and home_cmp and _normalize_country_cmp(country) != home_cmp)
                    foreign_parts = [p for p in (region, country) if p and p.lower() != city.lower()]
                    geo_map[(round(float(gr[0]), 2), round(float(gr[1]), 2))] = {
                        "city": city,
                        "region": region,
                        "country": country,
                        "is_foreign": is_foreign,
                        "place_subtitle": ", ".join(foreign_parts) if is_foreign else "",
                        "place_label": disp or city,
                        "city_key": f"{_normalize_country_cmp(city)}|{_normalize_country_cmp(country)}" if city else "",
                    }
        except Exception:
            geo_map = {}
    finally:
        conn.close()

    points = []
    for (src, dst, ts, mod_at, fsize, w, h, dur, lat, lon, alb, fav, rid) in raw_rows:
        lk = round(float(lat), 2)
        lo = round(float(lon), 2)
        meta = geo_map.get((lk, lo)) or _EMPTY_GEO_META
        points.append({
            "source_path": src,
            "dest_path": dst,
            "timestamp": ts,
            "modified_at": mod_at,
            "modified_ts": mod_at,
            "file_size": fsize,
            "width": w,
            "height": h,
            "duration_sec": dur,
            "latitude": lat,
            "longitude": lon,
            "album_name": alb,
            "is_favorite": fav,
            "added_id": rid,
            "coord_key": f"{lk:.2f}, {lo:.2f}",
            **meta,
        })

    result = {
        "points": points,
        "count": len(points),
        "total_geotagged": total_geo,
        "truncated": total_geo > len(points),
        "city_outlines": get_cached_city_svg_outlines(),
    }
    with _MAP_POINTS_CACHE_LOCK:
        if len(_MAP_POINTS_CACHE) >= 8:
            _MAP_POINTS_CACHE.clear()
        _MAP_POINTS_CACHE[cache_key] = result
    return result


def _normalize_country_cmp(name: str) -> str:
    txt = unicodedata.normalize("NFKD", str(name or "").strip().lower())
    return "".join(ch for ch in txt if not unicodedata.combining(ch))


def _extract_place_details_from_nominatim(data: dict) -> tuple[str, str, str, str]:
    addr = data.get("address") or {}
    city = (
        addr.get("city")
        or addr.get("town")
        or addr.get("village")
        or addr.get("municipality")
        or addr.get("hamlet")
        or addr.get("suburb")
        or addr.get("city_district")
        or addr.get("county")
        or addr.get("state")
        or addr.get("region")
        or ""
    ).strip()
    region = (
        addr.get("state")
        or addr.get("region")
        or addr.get("province")
        or addr.get("county")
        or ""
    ).strip()
    country = (addr.get("country") or "").strip()
    if region and region.lower() == city.lower():
        region = ""
    if not city and country:
        city = country
    display_label = f"{city}, {country}" if (city and country and city != country) else (city or country or "")
    return city, region, country, display_label


def _extract_city_from_nominatim(data: dict) -> tuple[str, str, str]:
    city, _region, country, display_label = _extract_place_details_from_nominatim(data)
    return city, country, display_label


def _build_place_payload(city: str, region: str, country: str, display_label: str, cached: bool) -> dict:
    home_country = ""
    try:
        home_country = str(load_settings().get("home_country", "France") or "").strip()
    except Exception:
        home_country = "France"

    is_foreign = bool(
        country
        and home_country
        and _normalize_country_cmp(country) != _normalize_country_cmp(home_country)
    )
    foreign_parts = [p for p in (region, country) if p and p.lower() != (city or "").lower()]
    place_subtitle = ", ".join(foreign_parts) if is_foreign else ""
    place_title = f"{city} · {place_subtitle}" if (city and place_subtitle) else (city or display_label or "Lieu inconnu")
    return {
        "city": city,
        "region": region,
        "country": country,
        "is_foreign": is_foreign,
        "place_subtitle": place_subtitle,
        "place_title": place_title,
        "label": display_label or city or "Lieu inconnu",
        "cached": cached,
    }


def _reverse_geocode_offline_city(lat: float, lon: float) -> str:
    """Offline fallback matching city bounding boxes (excluding broad country boxes)."""
    candidates = []
    for place_name, (lat_min, lat_max, lon_min, lon_max) in _PLACES_BBOX.items():
        area = (lat_max - lat_min) * (lon_max - lon_min)
        if area < 2.0 and lat_min <= lat <= lat_max and lon_min <= lon <= lon_max:
            candidates.append((area, place_name.title()))
    if not candidates:
        return ""
    candidates.sort(key=lambda x: x[0])
    return candidates[0][1]


def _fetch_nominatim_city(lat: float, lon: float) -> tuple:
    query = urllib.parse.urlencode({
        "format": "jsonv2",
        "lat": f"{lat:.6f}",
        "lon": f"{lon:.6f}",
        "zoom": "12",
        "addressdetails": "1",
        "accept-language": "fr",
    })
    url = f"https://nominatim.openstreetmap.org/reverse?{query}"
    req = urllib.request.Request(url, headers={"User-Agent": "Phototo/1.0 (local photo library)"})
    with urllib.request.urlopen(req, timeout=3.5) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return _extract_place_details_from_nominatim(data)


def _search_nominatim_places(query: str, limit: int = 5) -> list[dict]:
    req_url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({
        "format": "jsonv2",
        "addressdetails": "1",
        "accept-language": "fr",
        "limit": str(max(1, min(10, int(limit or 5)))),
        "q": query,
    })
    req = urllib.request.Request(req_url, headers={"User-Agent": "Phototo/1.0 (local photo library)"})
    with urllib.request.urlopen(req, timeout=3.5) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    out: list[dict] = []
    for item in (raw if isinstance(raw, list) else []):
        try:
            lat = float(item.get("lat"))
            lon = float(item.get("lon"))
        except (TypeError, ValueError):
            continue
        city, region, country, disp = _extract_place_details_from_nominatim(item)
        out.append({
            "name": city or item.get("name") or query,
            "region": region,
            "country": country,
            "display_name": item.get("display_name") or disp or query,
            "lat": lat,
            "lon": lon,
            "source": "nominatim",
        })
    return out


@router.get("/api/map/search")
def api_search_place(q: str = "", limit: int = 5):
    clean_q = (q or "").strip()
    offline = not is_online_map_enabled()
    if not clean_q:
        return {"results": [], "offline": offline}

    lim = max(1, min(10, int(limit or 5)))
    if not offline:
        try:
            results = _search_nominatim_places(clean_q, limit=lim)
            return {"results": results, "offline": False, "source": "nominatim"}
        except Exception:
            pass

    results = search_places_offline(clean_q, limit=lim)
    return {"results": results, "offline": offline, "source": "offline"}


def _parse_bbox_str(bbox: str) -> tuple[float, float, float, float] | None:
    if bbox and bbox.strip():
        parts = [p.strip() for p in bbox.split(",")]
        if len(parts) == 4:
            try:
                return (float(parts[0]), float(parts[1]), float(parts[2]), float(parts[3]))
            except ValueError:
                return None
    return None


@router.get("/api/map/boundaries")
def api_map_boundaries(level: str = "regions", iso: str = "", bbox: str = ""):
    parsed_bbox = _parse_bbox_str(bbox)
    return get_admin_boundaries(level=level, iso=iso, bbox=parsed_bbox)


@router.get("/api/map/cities")
def api_map_cities(bbox: str = "", limit: int = 45):
    parsed_bbox = _parse_bbox_str(bbox)
    if parsed_bbox is None:
        return {"cities": []}
    return {"cities": get_cities_in_bbox_offline(parsed_bbox, limit=limit)}


@router.get("/api/map/tiles/{z}/{x}/{y}.png")
def api_map_tile(z: int, x: int, y: int):
    if z < 0 or z > 19:
        return Response(status_code=404)
    max_idx = 1 << z
    if x < 0 or y < 0 or x >= max_idx or y >= max_idx:
        return Response(status_code=404)

    cache_dir = get_map_tiles_cache_dir()
    tile_path = cache_dir / str(z) / str(x) / f"{y}.png"
    if tile_path.is_file() and tile_path.stat().st_size > 0:
        return FileResponse(tile_path, media_type="image/png", headers={"Cache-Control": "public, max-age=2592000"})

    if not is_online_map_enabled():
        return Response(status_code=204)

    url = f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
    req = urllib.request.Request(url, headers={"User-Agent": "Phototo/1.0 (local photo library)"})
    try:
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            data = resp.read()
        if data:
            import threading
            tile_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = tile_path.with_name(f".{tile_path.stem}.{threading.get_ident()}.png.tmp")
            try:
                tmp_path.write_bytes(data)
                tmp_path.replace(tile_path)
            finally:
                tmp_path.unlink(missing_ok=True)
            return Response(content=data, media_type="image/png", headers={"Cache-Control": "public, max-age=2592000"})
    except Exception:
        pass
    return Response(status_code=204)


@router.get("/api/map/reverse")
def api_reverse_geocode(lat: float, lon: float):
    import math
    from fastapi import HTTPException
    lat_f = float(lat)
    lon_f = float(lon)
    if not (math.isfinite(lat_f) and math.isfinite(lon_f)) or not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
        raise HTTPException(status_code=400, detail="Coordonnées GPS invalides.")
    lat_key = round(lat_f, 2)
    lon_key = round(lon_f, 2)
    offline = not is_online_map_enabled()

    conn = get_db()
    try:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(geocode_cache)").fetchall()}
        if "region" not in cols:
            conn.execute("ALTER TABLE geocode_cache ADD COLUMN region TEXT DEFAULT ''")
        if "source" not in cols:
            conn.execute("ALTER TABLE geocode_cache ADD COLUMN source TEXT DEFAULT 'nominatim'")

        row = conn.execute(
            "SELECT city, region, country, display_label, source FROM geocode_cache WHERE lat_key = ? AND lon_key = ?",
            (lat_key, lon_key),
        ).fetchone()
        row_source = (row["source"] or "nominatim") if row else ""
        if row and (row["city"] or row["display_label"]) and (offline or row_source != "offline"):
            city = (row["city"] or "").strip()
            region = (row["region"] or "").strip()
            country = (row["country"] or "").strip()
            label = (row["display_label"] or city).strip()
            return _build_place_payload(city, region, country, label, cached=True)

        city, region, country, display_label = "", "", "", ""
        resolved_source = "nominatim"
        if not offline:
            try:
                res_nom = _fetch_nominatim_city(float(lat), float(lon))
                if isinstance(res_nom, (list, tuple)):
                    if len(res_nom) >= 4:
                        city, region, country, display_label = res_nom[:4]
                    elif len(res_nom) == 3:
                        city, country, display_label = res_nom
            except Exception:
                city, region, country, display_label = "", "", "", ""

        if not city:
            geo_off = reverse_geocode_offline(float(lat), float(lon))
            if geo_off:
                city, region, country, display_label = geo_off
                resolved_source = "offline"

        if city:
            conn.execute(
                """
                INSERT OR REPLACE INTO geocode_cache (lat_key, lon_key, city, region, country, display_label, source, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))
                """,
                (lat_key, lon_key, city, region, country, display_label, resolved_source),
            )
            conn.commit()
            return _build_place_payload(city, region, country, display_label, cached=False)

        if row and (row["city"] or row["display_label"]):
            return _build_place_payload(
                (row["city"] or "").strip(),
                (row["region"] or "").strip(),
                (row["country"] or "").strip(),
                (row["display_label"] or row["city"] or "").strip(),
                cached=True,
            )

        fallback_city = _reverse_geocode_offline_city(float(lat), float(lon))
        if fallback_city:
            return _build_place_payload(fallback_city, "", "", fallback_city, cached=False)

        return _build_place_payload("", "", "", "Lieu inconnu", cached=False)
    finally:
        conn.close()


_IMPROVE_LOC_LOCK = threading.Lock()
_IMPROVE_LOC_STATE: dict = {
    "running": False,
    "processed": 0,
    "total": 0,
    "updated_cities": 0,
    "saved_boundaries": 0,
    "error": "",
}


def _compute_geojson_bbox(geom: dict | None) -> list[float] | None:
    if not geom or not isinstance(geom, dict):
        return None
    pts: list = []
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    if gtype == "Polygon":
        for r in coords:
            pts.extend(r)
    elif gtype == "MultiPolygon":
        for p in coords:
            for r in p:
                pts.extend(r)
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return [round(min(xs), 4), round(min(ys), 4), round(max(xs), 4), round(max(ys), 4)]


def _fetch_nominatim_city_polygon(city: str, country: str) -> dict | None:
    params = {
        "format": "jsonv2",
        "city": city,
        "polygon_geojson": "1",
        "limit": "1",
        "accept-language": "fr",
    }
    if country:
        params["country"] = country
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "Phototo/1.0 (local photo library)"})
    with urllib.request.urlopen(req, timeout=8.0) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    if not isinstance(raw, list) or not raw:
        return None
    item = raw[0]
    geom = item.get("geojson")
    if not isinstance(geom, dict) or geom.get("type") not in ("Polygon", "MultiPolygon"):
        return None
    bb = _compute_geojson_bbox(geom)
    if not bb:
        return None
    return {
        "type": "Feature",
        "properties": {
            "id": f"nom_city:{city.lower()}:{country.lower()}",
            "name": city,
            "short_name": city,
            "level": "city",
            "country": country,
            "bbox": bb,
        },
        "geometry": geom,
    }


def _run_improve_locations_worker():
    import time
    conn = get_db()
    try:
        rows = conn.execute(
            """
            SELECT ROUND(latitude, 2) AS lat_k, ROUND(longitude, 2) AS lon_k
            FROM processed_files
            WHERE is_trashed = 0 AND latitude IS NOT NULL AND longitude IS NOT NULL
            GROUP BY ROUND(latitude, 2), ROUND(longitude, 2)
            """
        ).fetchall()
    finally:
        conn.close()

    coords = [(float(r["lat_k"]), float(r["lon_k"])) for r in rows]
    with _IMPROVE_LOC_LOCK:
        _IMPROVE_LOC_STATE.update({
            "running": True,
            "processed": 0,
            "total": len(coords),
            "updated_cities": 0,
            "saved_boundaries": 0,
            "error": "",
        })

    cached_boundaries = load_cached_city_boundaries()
    try:
        for idx, (lat_k, lon_k) in enumerate(coords, start=1):
            city, region, country, display_label = "", "", "", ""
            try:
                res_nom = _fetch_nominatim_city(lat_k, lon_k)
                if isinstance(res_nom, (list, tuple)) and len(res_nom) >= 4:
                    city, region, country, display_label = res_nom[:4]
            except Exception as exc:
                if idx == 1:
                    with _IMPROVE_LOC_LOCK:
                        _IMPROVE_LOC_STATE["error"] = f"Connexion internet requise ({exc})"
                    break
            if city:
                c_db = get_db()
                try:
                    c_db.execute(
                        """
                        INSERT OR REPLACE INTO geocode_cache (lat_key, lon_key, city, region, country, display_label, source, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, 'nominatim', strftime('%s','now'))
                        """,
                        (lat_k, lon_k, city, region, country, display_label),
                    )
                    c_db.commit()
                finally:
                    c_db.close()
                with _IMPROVE_LOC_LOCK:
                    _IMPROVE_LOC_STATE["updated_cities"] += 1

                city_key = f"{city.strip().lower()}|{country.strip().lower()}"
                if city_key not in cached_boundaries:
                    time.sleep(1.05)
                    try:
                        feat = _fetch_nominatim_city_polygon(city, country)
                        if feat:
                            save_cached_city_boundary(city_key, feat)
                            cached_boundaries[city_key] = feat
                            with _IMPROVE_LOC_LOCK:
                                _IMPROVE_LOC_STATE["saved_boundaries"] += 1
                    except Exception:
                        pass

            with _IMPROVE_LOC_LOCK:
                _IMPROVE_LOC_STATE["processed"] = idx
            if idx < len(coords):
                time.sleep(1.05)
    finally:
        with _IMPROVE_LOC_LOCK:
            _IMPROVE_LOC_STATE["running"] = False


@router.post("/api/map/improve_location")
def api_improve_location_start():
    with _IMPROVE_LOC_LOCK:
        if _IMPROVE_LOC_STATE["running"]:
            return dict(_IMPROVE_LOC_STATE)
        _IMPROVE_LOC_STATE["running"] = True
        _IMPROVE_LOC_STATE["error"] = ""
    threading.Thread(target=_run_improve_locations_worker, daemon=True).start()
    return dict(_IMPROVE_LOC_STATE)


@router.get("/api/map/improve_location/status")
def api_improve_location_status():
    with _IMPROVE_LOC_LOCK:
        return dict(_IMPROVE_LOC_STATE)
