import gzip
import json
import math
import re
import threading
import unicodedata
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
CITIES_DATA_FILE = ROOT_DIR / "backend" / "data" / "cities_offline.tsv.gz"
FR_REGIONS_FILE = ROOT_DIR / "backend" / "data" / "fr_regions.geojson.gz"
FR_DEPS_FILE = ROOT_DIR / "backend" / "data" / "fr_departements.geojson.gz"
WORLD_ADMIN1_FILE = ROOT_DIR / "backend" / "data" / "world_admin1.geojson.gz"
WORLD_COUNTRIES_FILE = ROOT_DIR / "frontend" / "static" / "vendor" / "map" / "world_countries.geojson"
MAP_TILES_CACHE_DIR = ROOT_DIR / "config" / "map_tiles_cache"

_LOAD_LOCK = threading.Lock()
_CITIES: list[tuple[str, str, str, str, float, float, str, str, int]] | None = None
_GRID: dict[tuple[int, int], list[int]] | None = None
_BOUNDARY_CACHE: dict[str, list[dict]] = {}

_FR_PLACE_EXONYMS: dict[str, str] = {
    "londres": "london",
    "bruxelles": "brussels",
    "anvers": "antwerp",
    "gand": "ghent",
    "pekin": "beijing",
    "moscou": "moscow",
    "saint petersbourg": "saint petersburg",
    "varsovie": "warsaw",
    "cracovie": "krakow",
    "vienne": "vienna",
    "francfort": "frankfurt",
    "geneve": "geneva",
    "bale": "basel",
    "berne": "bern",
    "venise": "venice",
    "barcelone": "barcelona",
    "seville": "seville",
    "valence": "valencia",
    "lisbonne": "lisbon",
    "athenes": "athens",
    "le caire": "cairo",
    "copenhague": "copenhagen",
    "edimbourg": "edinburgh",
    "bucarest": "bucharest",
    "alger": "algiers",
    "tanger": "tangier",
    "fes": "fez",
    "marrakech": "marrakesh",
    "nouvelle orleans": "new orleans",
    "la havane": "havana",
    "new york": "new york city",
    "etats unis": "etats unis",
    "angleterre": "england",
    "ecosse": "scotland",
    "pays de galles": "wales",
    "hollande": "pays bas",
    "bretagne": "brittany",
    "nouvelle aquitaine": "new aquitaine",
    "normandie": "normandy",
    "corse": "corsica",
    "californie": "california",
    "baviere": "bavaria",
    "catalogne": "catalonia",
    "andalousie": "andalusia",
    "lombardie": "lombardy",
    "toscane": "tuscany",
    "sicile": "sicily",
    "sardaigne": "sardinia",
}

_COUNTRY_CENTERS: list[tuple[str, float, float]] = [
    ("France", 46.6034, 1.8883),
    ("Belgique", 50.5039, 4.4699),
    ("Suisse", 46.8182, 8.2275),
    ("Canada", 56.1304, -106.3468),
    ("Luxembourg", 49.8153, 6.1296),
    ("Espagne", 40.4637, -3.7492),
    ("Italie", 41.8719, 12.5674),
    ("Portugal", 39.3999, -8.2245),
    ("Allemagne", 51.1657, 10.4515),
    ("Royaume-Uni", 55.3781, -3.4360),
    ("États-Unis", 39.8283, -98.5795),
    ("Maroc", 31.7917, -7.0926),
    ("Algérie", 28.0339, 1.6596),
    ("Tunisie", 33.8869, 9.5375),
    ("Japon", 36.2048, 138.2529),
]


def _norm_text(s: str) -> str:
    txt = unicodedata.normalize("NFD", str(s or "").strip().lower())
    no_acc = "".join(ch for ch in txt if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", no_acc).strip()


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def _ensure_cities_loaded() -> tuple[list[tuple[str, str, str, str, float, float, str, str, int]], dict[tuple[int, int], list[int]]]:
    global _CITIES, _GRID
    if _CITIES is not None and _GRID is not None:
        return _CITIES, _GRID

    with _LOAD_LOCK:
        if _CITIES is not None and _GRID is not None:
            return _CITIES, _GRID

        cities: list[tuple[str, str, str, str, float, float, str, str, int]] = []
        grid: dict[tuple[int, int], list[int]] = {}
        if CITIES_DATA_FILE.is_file():
            with gzip.open(CITIES_DATA_FILE, "rt", encoding="utf-8") as fh:
                for line in fh:
                    parts = line.rstrip("\r\n").split("\t")
                    if len(parts) < 7:
                        continue
                    name, asciiname, lat_s, lon_s, region, country, pop_s = parts[:7]
                    try:
                        lat = float(lat_s)
                        lon = float(lon_s)
                        pop = int(pop_s or 0)
                    except ValueError:
                        continue
                    norm_n = _norm_text(name)
                    norm_asc = _norm_text(asciiname)
                    search_key = norm_n if norm_n == norm_asc else f"{norm_n} {norm_asc}".strip()
                    idx = len(cities)
                    cities.append((name, search_key, _norm_text(region), _norm_text(country), lat, lon, region, country, pop))
                    cell = (math.floor(lat), math.floor(lon))
                    grid.setdefault(cell, []).append(idx)

        _CITIES = cities
        _GRID = grid
        return _CITIES, _GRID


def reverse_geocode_offline(lat: float, lon: float, max_km: float = 65.0) -> tuple[str, str, str, str] | None:
    """Résout (ville, région, pays, libellé) hors-ligne via l'index GeoNames embarqué."""
    if not (math.isfinite(lat) and math.isfinite(lon) and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    cities, grid = _ensure_cities_loaded()
    if not cities:
        return None

    clat = math.floor(lat)
    clon = math.floor(lon)
    best_score = max_km + 1e-6
    best_city: tuple[str, str, str, str, float, float, str, str, int] | None = None
    lon_span = max(1, min(10, int(math.ceil(1.0 / max(0.15, math.cos(math.radians(lat)))))))

    for dlat in (-1, 0, 1):
        lat_cell = clat + dlat
        if lat_cell < -90 or lat_cell > 90:
            continue
        for dlon in range(-lon_span, lon_span + 1):
            lon_cell = ((clon + dlon + 180) % 360) - 180
            idxs = grid.get((lat_cell, lon_cell))
            if not idxs:
                continue
            for idx in idxs:
                item = cities[idx]
                d = _haversine_km(lat, lon, item[4], item[5])
                if d > max_km:
                    continue
                pop = max(1, item[8])
                # Privilégie légèrement les grandes métropoles face à leurs quartiers proches tout en préservant les communes voisines
                metro_bonus = min(2.5, max(0.0, math.log10(pop) - 5.0) * 1.2)
                score = d - metro_bonus
                if score < best_score:
                    best_score = score
                    best_city = item

    if best_city is None:
        return None

    city = best_city[0]
    region = best_city[6]
    country = best_city[7]
    if region and region.lower() == city.lower():
        region = ""
    display_label = f"{city}, {country}" if (city and country and city != country) else (city or country)
    return city, region, country, display_label


def _build_geo_query_variants(q_norm: str) -> list[str]:
    variants = [q_norm]
    if q_norm in _FR_PLACE_EXONYMS:
        alt = _FR_PLACE_EXONYMS[q_norm]
        if alt != q_norm:
            variants.append(alt)
    else:
        tokens = q_norm.split()
        rewritten = [_FR_PLACE_EXONYMS.get(t, t) for t in tokens]
        rw = " ".join(rewritten).strip()
        if rw and rw != q_norm:
            variants.append(rw)
    return variants


def search_places_offline(query: str, limit: int = 8) -> list[dict]:
    """Recherche hors-ligne de villes/régions/pays par nom normalisé et exonymes FR (sans appel Nominatim)."""
    q_norm = _norm_text(query)
    if not q_norm:
        return []

    variants = _build_geo_query_variants(q_norm)
    q_terms = q_norm.split()
    variant_terms = [v.split() for v in variants]

    cities, _ = _ensure_cities_loaded()
    scored: list[tuple[int, int, dict]] = []

    for name, search_key, region_norm, country_norm, lat, lon, region, country, pop in cities:
        name_norm = _norm_text(name)
        name_tokens = search_key.split()
        reg_tokens = region_norm.split() if region_norm else []
        ctry_tokens = country_norm.split() if country_norm else []
        all_field_str = f"{search_key} {region_norm} {country_norm}".strip()

        best_rank: int | None = None
        for q_v, v_terms in zip(variants, variant_terms):
            exact_name = (q_v == name_norm) or any(t == q_v for t in name_tokens)
            all_terms_city_plus_ctx = (
                len(v_terms) > 1
                and any(t in name_tokens for t in v_terms)
                and all(t in all_field_str for t in v_terms)
            )
            prefix_name = any(t.startswith(q_v) for t in name_tokens)
            substr_name = q_v in search_key
            reg_match = bool(region_norm and (q_v == region_norm or q_v in reg_tokens or q_v in region_norm))
            country_match = bool(
                country_norm and (
                    q_v == country_norm
                    or country_norm.startswith(q_v)
                    or any(t == q_v for t in ctry_tokens)
                    or (len(q_v) >= 4 and q_v in country_norm)
                )
            )

            if exact_name or all_terms_city_plus_ctx:
                r = 0
            elif prefix_name:
                r = 1
            elif substr_name:
                r = 2
            elif reg_match:
                r = 3
            elif country_match:
                r = 4
            else:
                continue

            if best_rank is None or r < best_rank:
                best_rank = r

        if best_rank is None:
            continue

        display = f"{name}, {region}, {country}" if (region and region.lower() != name.lower() and country) else (
            f"{name}, {country}" if (country and country != name) else name
        )
        scored.append((best_rank, -pop, {
            "name": name,
            "region": region,
            "country": country,
            "display_name": display,
            "lat": lat,
            "lon": lon,
            "source": "offline",
        }))

    if not scored:
        for cname, clat, clon in _COUNTRY_CENTERS:
            cn = _norm_text(cname)
            if any(q_v in cn or cn.startswith(q_v) for q_v in variants):
                scored.append((5, 0, {
                    "name": cname,
                    "region": "",
                    "country": cname,
                    "display_name": cname,
                    "lat": clat,
                    "lon": clon,
                    "source": "offline",
                }))

    scored.sort(key=lambda x: (x[0], x[1]))
    seen: set[tuple[str, str]] = set()
    out: list[dict] = []
    for _, _, item in scored:
        key = (_norm_text(item["name"]), _norm_text(item["country"]))
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
        if len(out) >= limit:
            break
    return out


def get_cities_in_bbox_offline(
    bbox: tuple[float, float, float, float],
    limit: int = 45,
) -> list[dict]:
    """Retourne les principales villes GeoNames visibles dans une bbox (pour repères carte hors-ligne)."""
    cities, grid = _ensure_cities_loaded()
    if not cities:
        return []
    min_lon, min_lat, max_lon, max_lat = bbox
    if not all(math.isfinite(float(v)) for v in (min_lon, min_lat, max_lon, max_lat)):
        return []
    lat_start = max(-90, math.floor(min_lat))
    lat_end = min(90, math.floor(max_lat))
    lon_start = math.floor(min_lon)
    lon_end = math.floor(max_lon)

    # Évite de scanner la planète entière sur un dézoom extrême
    if (lat_end - lat_start) * (lon_end - lon_start) > 2500:
        return []

    found: list[tuple[int, tuple[str, str, str, str, float, float, str, str, int]]] = []
    for clat in range(lat_start, lat_end + 1):
        for clon in range(lon_start, lon_end + 1):
            norm_lon = ((clon + 180) % 360) - 180
            for idx in grid.get((clat, norm_lon), ()):
                c = cities[idx]
                lat, lon = c[4], c[5]
                if min_lat <= lat <= max_lat and min_lon <= lon <= max_lon:
                    found.append((c[8], c))

    found.sort(key=lambda pair: pair[0], reverse=True)
    return [
        {
            "name": c[0],
            "region": c[6],
            "country": c[7],
            "lat": c[4],
            "lon": c[5],
            "pop": c[8],
        }
        for _, c in found[: max(1, min(100, int(limit or 45)))]
    ]


def get_map_tiles_cache_dir() -> Path:
    MAP_TILES_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return MAP_TILES_CACHE_DIR


def _load_geojson_features(cache_key: str, file_path: Path) -> list[dict]:
    with _LOAD_LOCK:
        cached = _BOUNDARY_CACHE.get(cache_key)
        if cached is not None:
            return cached
        if not file_path.is_file():
            _BOUNDARY_CACHE[cache_key] = []
            return []
        try:
            if file_path.suffix == ".gz":
                with gzip.open(file_path, "rt", encoding="utf-8") as fh:
                    data = json.load(fh)
            else:
                data = json.loads(file_path.read_text(encoding="utf-8"))
            feats = data.get("features") if isinstance(data, dict) else []
            _BOUNDARY_CACHE[cache_key] = feats if isinstance(feats, list) else []
        except Exception:
            _BOUNDARY_CACHE[cache_key] = []
        return _BOUNDARY_CACHE[cache_key]


def _get_regions_partitions() -> tuple[list[dict], list[dict]]:
    """Pré-indexe (regions_fr_completes, world_admin1_hors_fr) une seule fois en mémoire."""
    all_key = "regions_fr_all"
    non_fr_key = "world_admin1_no_fr"
    with _LOAD_LOCK:
        if all_key in _BOUNDARY_CACHE and non_fr_key in _BOUNDARY_CACHE:
            return _BOUNDARY_CACHE[all_key], _BOUNDARY_CACHE[non_fr_key]

    fr_regs = _load_geojson_features("fr_regions", FR_REGIONS_FILE)
    admin1 = _load_geojson_features("world_admin1", WORLD_ADMIN1_FILE)
    with _LOAD_LOCK:
        if all_key in _BOUNDARY_CACHE and non_fr_key in _BOUNDARY_CACHE:
            return _BOUNDARY_CACHE[all_key], _BOUNDARY_CACHE[non_fr_key]
        fr_overseas = [
            {
                **f,
                "properties": {
                    **(f.get("properties") or {}),
                    "level": "region",
                    "country": "France",
                },
            }
            for f in admin1
            if (f.get("properties") or {}).get("iso") == "FR"
            and ((f.get("properties") or {}).get("bbox") or [0, 90])[1] < 40
        ]
        world_non_fr = [f for f in admin1 if (f.get("properties") or {}).get("iso") != "FR"]
        _BOUNDARY_CACHE[all_key] = fr_regs + fr_overseas
        _BOUNDARY_CACHE[non_fr_key] = world_non_fr
        return _BOUNDARY_CACHE[all_key], _BOUNDARY_CACHE[non_fr_key]


def _bboxes_intersect(b1: list[float] | None, b2: tuple[float, float, float, float]) -> bool:
    if not b1 or len(b1) < 4:
        return True
    return not (b1[2] < b2[0] or b1[0] > b2[2] or b1[3] < b2[1] or b1[1] > b2[3])


def get_admin_boundaries(
    level: str = "regions",
    iso: str = "",
    bbox: tuple[float, float, float, float] | None = None,
) -> dict:
    """Retourne un FeatureCollection GeoJSON pour pays, régions/états ou départements français."""
    lvl = str(level or "regions").strip().lower()
    iso_clean = str(iso or "").strip().upper()

    if lvl == "countries":
        feats = _load_geojson_features("countries", WORLD_COUNTRIES_FILE)
        if iso_clean:
            feats = [f for f in feats if (f.get("properties") or {}).get("iso") == iso_clean]
        if bbox is not None:
            feats = [f for f in feats if _bboxes_intersect((f.get("properties") or {}).get("bbox"), bbox)]
        return {"type": "FeatureCollection", "features": feats}

    if lvl == "departements":
        feats = _load_geojson_features("fr_departements", FR_DEPS_FILE)
        if bbox is not None:
            feats = [f for f in feats if _bboxes_intersect((f.get("properties") or {}).get("bbox"), bbox)]
        return {"type": "FeatureCollection", "features": feats}

    # Niveau "regions" (Régions FR + États / Provinces mondiales) pré-partitionné
    fr_regs_all, world_non_fr = _get_regions_partitions()
    if iso_clean == "FR":
        feats = fr_regs_all
    elif iso_clean:
        feats = [f for f in world_non_fr if (f.get("properties") or {}).get("iso") == iso_clean]
    else:
        feats = fr_regs_all + world_non_fr

    if bbox is not None:
        feats = [f for f in feats if _bboxes_intersect((f.get("properties") or {}).get("bbox"), bbox)]

    return {"type": "FeatureCollection", "features": feats}
