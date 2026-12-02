from __future__ import annotations

import shutil
import sqlite3
import threading
from pathlib import Path
from typing import TYPE_CHECKING
import cv2
import numpy as np
from media_frames import ALL_MEDIA_EXTS, extract_analysis_frames
from settings_manager import get_hardware_runtime_config

if TYPE_CHECKING:
    from insightface.app import FaceAnalysis

DB_PATH = Path("progression_takeout.db")
DEST_DIR = Path("Photos_Propres")
THUMBS_DIR = DEST_DIR / "data" / "thumbnails" / "faces"
DET_SIZE = (640, 640)
MIN_FACE_SCORE = 0.65
MIN_FACE_PIXELS = 45
_MODEL_PATH_LOCK = threading.Lock()


def resolve_insightface_model_arg(faces_model: str, root: Path | None = None) -> str:
    """Corrige les archives InsightFace imbriquées (ex. antelopev2/antelopev2/*.onnx) et retourne le nom ou chemin du modèle."""
    base_root = root or (Path.home() / ".insightface")
    model_dir = base_root / "models" / faces_model
    nested_dir = model_dir / faces_model
    with _MODEL_PATH_LOCK:
        try:
            top_onnx = list(model_dir.glob("*.onnx")) if model_dir.is_dir() else []
            nested_onnx = list(nested_dir.glob("*.onnx")) if nested_dir.is_dir() else []
            if not top_onnx and nested_onnx:
                try:
                    for f in nested_onnx:
                        shutil.move(str(f), str(model_dir / f.name))
                    try:
                        nested_dir.rmdir()
                    except OSError:
                        pass
                    return faces_model
                except OSError:
                    return str(nested_dir)
        except OSError:
            pass
    return faces_model


def create_face_analysis(
    faces_model: str,
    providers: list[str] | None = None,
    ctx_id: int = 0,
    det_size: tuple[int, int] = DET_SIZE,
    det_thresh: float = 0.5,
) -> FaceAnalysis:
    """Initialise FaceAnalysis avec gestion des dossiers imbriqués (antelopev2) et repli CPU si CUDA échoue."""
    resolved_arg = resolve_insightface_model_arg(faces_model)
    prov_list = list(providers or ["CPUExecutionProvider"])

    try:
        from settings_manager import is_online_updates_enabled
        if not is_online_updates_enabled():
            cand_dir = Path(resolved_arg) if Path(resolved_arg).is_dir() else (Path.home() / ".insightface" / "models" / faces_model)
            has_local_onnx = cand_dir.is_dir() and any(cand_dir.rglob("*.onnx"))
            if not has_local_onnx:
                raise RuntimeError(f"Modèle de visages '{faces_model}' absent localement (activez les téléchargements en ligne dans Paramètres pour le télécharger).")
    except RuntimeError:
        raise
    except Exception:
        pass

    def _build(arg: str, provs: list[str], cid: int):
        from insightface.app import FaceAnalysis as _FA
        app = _FA(name=arg, allowed_modules=["detection", "recognition"], providers=provs)
        app.prepare(ctx_id=cid, det_thresh=det_thresh, det_size=det_size)
        return app

    try:
        return _build(resolved_arg, prov_list, ctx_id)
    except AssertionError:
        retry_arg = resolve_insightface_model_arg(faces_model)
        model_dir = Path.home() / ".insightface" / "models" / faces_model
        try:
            has_onnx = bool(list(model_dir.glob("*.onnx")))
        except OSError:
            has_onnx = False
        if retry_arg != resolved_arg or has_onnx:
            return _build(retry_arg, prov_list, ctx_id)
        raise
    except Exception:
        if prov_list != ["CPUExecutionProvider"]:
            return _build(resolve_insightface_model_arg(faces_model), ["CPUExecutionProvider"], -1)
        raise


_ORIG_CREATE_FACE_ANALYSIS = create_face_analysis
_SHARED_FACE_LOCK = threading.Lock()
_SHARED_FACE_APPS: dict[tuple, FaceAnalysis] = {}


def invalidate_face_analysis_cache() -> None:
    with _SHARED_FACE_LOCK:
        _SHARED_FACE_APPS.clear()


def get_shared_face_analysis(
    faces_model: str,
    providers: list[str] | None = None,
    ctx_id: int = 0,
    det_size: tuple[int, int] = DET_SIZE,
    det_thresh: float = 0.5,
) -> FaceAnalysis:
    """Retourne un singleton FaceAnalysis en cache tout en préservant d'éventuels mocks unitaires."""
    if create_face_analysis is not _ORIG_CREATE_FACE_ANALYSIS:
        return create_face_analysis(
            faces_model=faces_model,
            providers=providers,
            ctx_id=ctx_id,
            det_size=det_size,
            det_thresh=det_thresh,
        )
    prov_tuple = tuple(providers or ["CPUExecutionProvider"])
    fa_cls_id = 0
    try:
        import insightface.app as _if_app
        fa_cls_id = id(getattr(_if_app, "FaceAnalysis", None))
    except Exception:
        pass
    cache_key = (faces_model, prov_tuple, int(ctx_id), tuple(det_size), fa_cls_id)
    with _SHARED_FACE_LOCK:
        cached = _SHARED_FACE_APPS.get(cache_key)
        if cached is not None:
            cached_app, cached_thresh = cached
            if abs(float(cached_thresh) - float(det_thresh)) > 1e-6:
                try:
                    cached_app.prepare(ctx_id=ctx_id, det_thresh=det_thresh, det_size=det_size)
                except Exception:
                    pass
                _SHARED_FACE_APPS[cache_key] = (cached_app, det_thresh)
            return cached_app
        app = create_face_analysis(
            faces_model=faces_model,
            providers=list(prov_tuple),
            ctx_id=ctx_id,
            det_size=det_size,
            det_thresh=det_thresh,
        )
        if len(_SHARED_FACE_APPS) >= 3:
            _SHARED_FACE_APPS.clear()
        _SHARED_FACE_APPS[cache_key] = (app, det_thresh)
        return app


def init_face_tables(conn: sqlite3.Connection):
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS persons (
            person_id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT DEFAULT 'Inconnu',
            cover_face_id INTEGER,
            face_count INTEGER DEFAULT 0,
            min_timestamp INTEGER,
            max_timestamp INTEGER,
            centroid_embedding BLOB
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS faces (
            face_id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_path TEXT,
            dest_path TEXT,
            timestamp INTEGER,
            bbox TEXT,
            det_score REAL,
            embedding BLOB,
            thumb_path TEXT,
            person_id INTEGER,
            exif_synced_name TEXT,
            FOREIGN KEY(person_id) REFERENCES persons(person_id)
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS face_name_hints (
            source_path TEXT NOT NULL,
            bbox TEXT,
            person_name TEXT NOT NULL
        )
    """)

    p_cols = {r[1] for r in cur.execute("PRAGMA table_info(persons)")}
    if "centroid_embedding" not in p_cols:
        cur.execute("ALTER TABLE persons ADD COLUMN centroid_embedding BLOB")

    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
    if "faces_scanned" not in cols:
        cur.execute("ALTER TABLE processed_files ADD COLUMN faces_scanned INTEGER DEFAULT 0")

    cur.execute("CREATE INDEX IF NOT EXISTS idx_faces_person ON faces(person_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_faces_ts ON faces(timestamp)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_faces_dest ON faces(dest_path)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_faces_src ON faces(source_path)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_face_hints_src ON face_name_hints(source_path)")
    conn.commit()


def _parse_bbox_coords(bbox_str: str | None) -> tuple[int, int, int, int] | None:
    if not bbox_str:
        return None
    parts = [p.strip() for p in str(bbox_str).split(",")]
    if len(parts) != 4:
        return None
    try:
        x1, y1, x2, y2 = (int(float(v)) for v in parts)
        return (x1, y1, x2, y2) if x2 > x1 and y2 > y1 else None
    except ValueError:
        return None


def _bbox_match_score(b1: tuple[int, int, int, int], b2: tuple[int, int, int, int]) -> float:
    ix1, iy1 = max(b1[0], b2[0]), max(b1[1], b2[1])
    ix2, iy2 = min(b1[2], b2[2]), min(b1[3], b2[3])
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = (ix2 - ix1) * (iy2 - iy1)
    a1 = (b1[2] - b1[0]) * (b1[3] - b1[1])
    a2 = (b2[2] - b2[0]) * (b2[3] - b2[1])
    union = a1 + a2 - inter
    iou = (inter / union) if union > 0 else 0.0
    cx1, cy1 = (b1[0] + b1[2]) / 2.0, (b1[1] + b1[3]) / 2.0
    if b2[0] <= cx1 <= b2[2] and b2[1] <= cy1 <= b2[3]:
        return max(iou, 0.25)
    return iou


def snapshot_named_face_hints(conn: sqlite3.Connection):
    """Sauvegarde les noms attribués aux visages (source_path + bbox + person_name) avant ré-indexation."""
    init_face_tables(conn)
    cur = conn.cursor()
    rows = cur.execute("""
        SELECT f.source_path, f.bbox, p.name
        FROM faces f
        JOIN persons p ON f.person_id = p.person_id
        WHERE f.embedding IS NOT NULL
          AND f.source_path IS NOT NULL
          AND p.name IS NOT NULL
          AND p.name != 'Inconnu'
    """).fetchall()
    if not rows:
        return 0
    existing = set(cur.execute("SELECT source_path, bbox, person_name FROM face_name_hints").fetchall())
    to_insert = [(r[0], r[1] or "", r[2]) for r in rows if (r[0], r[1] or "", r[2]) not in existing]
    if to_insert:
        cur.executemany("INSERT INTO face_name_hints (source_path, bbox, person_name) VALUES (?, ?, ?)", to_insert)
        conn.commit()
    return len(to_insert)


def apply_face_name_hints(conn: sqlite3.Connection) -> int:
    """Ré-associe les noms sauvegardés aux nouveaux visages détectés par chevauchement sur chaque photo."""
    cur = conn.cursor()
    hints = cur.execute("SELECT source_path, bbox, person_name FROM face_name_hints").fetchall()
    if not hints:
        return 0

    by_src: dict[str, list[tuple[tuple[int, int, int, int] | None, str]]] = {}
    for src, b_str, pname in hints:
        by_src.setdefault(src, []).append((_parse_bbox_coords(b_str), pname))

    faces_rows = cur.execute("""
        SELECT f.face_id, f.source_path, f.bbox, COALESCE(p.name, 'Inconnu')
        FROM faces f
        LEFT JOIN persons p ON f.person_id = p.person_id
        WHERE f.embedding IS NOT NULL AND f.source_path IS NOT NULL
    """).fetchall()

    name_to_pid = dict(cur.execute("SELECT name, person_id FROM persons WHERE name != 'Inconnu'").fetchall())
    restored = 0
    for fid, src, fb_str, cur_name in faces_rows:
        if cur_name != "Inconnu" or src not in by_src:
            continue
        fb = _parse_bbox_coords(fb_str)
        if not fb:
            continue
        best_score = 0.0
        best_name = None
        for hb, pname in by_src[src]:
            if not hb:
                continue
            sc = _bbox_match_score(fb, hb)
            if sc > best_score:
                best_score = sc
                best_name = pname
        if best_name and best_score >= 0.20:
            pid = name_to_pid.get(best_name)
            if pid is None:
                cur.execute("INSERT INTO persons (name, cover_face_id, face_count) VALUES (?, ?, 0)", (best_name, fid))
                pid = cur.lastrowid
                name_to_pid[best_name] = pid
            cur.execute("UPDATE faces SET person_id = ? WHERE face_id = ?", (pid, fid))
            restored += 1
    if restored:
        conn.commit()
    return restored


def save_face_thumbnail(img: np.ndarray, bbox: list[int], face_uid: str, thumbs_dir: Path | None = None) -> str:
    t_dir = thumbs_dir or THUMBS_DIR
    t_dir.mkdir(parents=True, exist_ok=True)
    h, w = img.shape[:2]
    x1, y1, x2, y2 = bbox
    bw, bh = x2 - x1, y2 - y1
    pad_x, pad_y = int(bw * 0.3), int(bh * 0.3)
    cx1, cy1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
    cx2, cy2 = min(w, x2 + pad_x), min(h, y2 + pad_y)
    crop = img[cy1:cy2, cx1:cx2]
    if crop.size == 0:
        return ""
    crop_resized = cv2.resize(crop, (160, 160), interpolation=cv2.INTER_AREA)
    thumb_file = t_dir / f"{face_uid}.jpg"
    ok, buf = cv2.imencode(".jpg", crop_resized, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    if ok:
        thumb_file.write_bytes(bytes(buf))
    else:
        cv2.imwrite(str(thumb_file), crop_resized, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    return str(thumb_file)


def deduplicate_video_faces(candidates: list[dict], sim_threshold: float = 0.65) -> list[dict]:
    if len(candidates) <= 1:
        return candidates
    sorted_cands = sorted(candidates, key=lambda c: c["det_score"], reverse=True)
    kept = []
    for cand in sorted_cands:
        if not any(float(np.dot(cand["emb"], k["emb"])) >= sim_threshold for k in kept):
            kept.append(cand)
    return kept


def run_face_clustering(conn: sqlite3.Connection):
    cur = conn.cursor()
    cur.execute("SELECT face_id, timestamp, det_score, embedding, person_id FROM faces WHERE embedding IS NOT NULL")
    raw_rows = cur.fetchall()
    if len(raw_rows) < 2:
        return

    parsed = []
    dim_counts: dict[int, int] = {}
    for r in raw_rows:
        vec = np.frombuffer(r[3], dtype=np.float32)
        if vec.size == 0 or not np.all(np.isfinite(vec)):
            continue
        parsed.append((r, vec))
        dim_counts[vec.shape[0]] = dim_counts.get(vec.shape[0], 0) + 1
    if not dim_counts:
        return
    dom_dim = max(dim_counts.items(), key=lambda x: x[1])[0]
    filtered = [(r, v) for (r, v) in parsed if v.shape[0] == dom_dim]
    if len(filtered) < 2:
        return

    rows = [r for r, _ in filtered]
    face_ids = [r[0] for r in rows]
    embeddings = np.vstack([v for _, v in filtered])

    # Préservation stricte des personnes nommées et de leurs cover_face_id manuelles
    canon_by_key: dict[str, tuple[int, str, int | None]] = {}
    old_pid_to_canon_key: dict[int, str] = {}
    for pid_row, pname_row, cov_row in cur.execute(
        "SELECT person_id, name, cover_face_id FROM persons "
        "WHERE name IS NOT NULL AND TRIM(name) != '' AND LOWER(TRIM(name)) != 'inconnu' "
        "ORDER BY person_id ASC"
    ).fetchall():
        clean_name = str(pname_row).strip()
        ckey = clean_name.lower()
        old_pid_to_canon_key[int(pid_row)] = ckey
        if ckey not in canon_by_key:
            canon_by_key[ckey] = (int(pid_row), clean_name, int(cov_row) if cov_row is not None else None)
        elif canon_by_key[ckey][2] is None and cov_row is not None:
            ep, en, _ = canon_by_key[ckey]
            canon_by_key[ckey] = (ep, en, int(cov_row))

    manual_face_to_key: dict[int, str] = {}
    for r in rows:
        if r[4] is not None and int(r[4]) in old_pid_to_canon_key:
            manual_face_to_key[r[0]] = old_pid_to_canon_key[int(r[4])]

    from sklearn.cluster import HDBSCAN

    clusterer = HDBSCAN(min_cluster_size=2, min_samples=2, metric='euclidean', cluster_selection_epsilon=0.82)
    labels = clusterer.fit_predict(embeddings)

    clusters: dict[int, list[int]] = {}
    singleton_named_idxs: list[int] = []
    for idx, lbl in enumerate(labels):
        if lbl != -1:
            clusters.setdefault(int(lbl), []).append(idx)
        elif face_ids[idx] in manual_face_to_key:
            singleton_named_idxs.append(idx)

    # Ne réinitialise que les visages inclus dans un cluster ou sans nom manuel
    cur.execute("UPDATE faces SET person_id = NULL WHERE embedding IS NOT NULL")

    def _get_or_create_named_pid(ckey: str, fallback_fid: int) -> int:
        if ckey in canon_by_key:
            return canon_by_key[ckey][0]
        cur.execute("INSERT INTO persons (name, cover_face_id, face_count) VALUES (?, ?, 0)", (ckey, fallback_fid))
        npid = int(cur.lastrowid)
        canon_by_key[ckey] = (npid, ckey, fallback_fid)
        return npid

    for _, idxs in clusters.items():
        canon_keys = {manual_face_to_key[face_ids[i]] for i in idxs if face_ids[i] in manual_face_to_key}
        if len(canon_keys) == 1:
            ckey = next(iter(canon_keys))
            pid = _get_or_create_named_pid(ckey, face_ids[idxs[0]])
            cur.executemany("UPDATE faces SET person_id = ? WHERE face_id = ?", [(pid, face_ids[i]) for i in idxs])
        elif len(canon_keys) >= 2:
            # Conflit de noms distincts : ne jamais fusionner deux personnes nommées différentes
            unnamed_fids: list[int] = []
            for i in idxs:
                fid = face_ids[i]
                if fid in manual_face_to_key:
                    pid = _get_or_create_named_pid(manual_face_to_key[fid], fid)
                    cur.execute("UPDATE faces SET person_id = ? WHERE face_id = ?", (pid, fid))
                else:
                    unnamed_fids.append(fid)
            if unnamed_fids:
                cur.execute("INSERT INTO persons (name, cover_face_id, face_count) VALUES ('Inconnu', ?, 0)", (unnamed_fids[0],))
                unk_pid = int(cur.lastrowid)
                cur.executemany("UPDATE faces SET person_id = ? WHERE face_id = ?", [(unk_pid, uf) for uf in unnamed_fids])
        else:
            cur.execute("INSERT INTO persons (name, cover_face_id, face_count) VALUES ('Inconnu', ?, 0)", (face_ids[idxs[0]],))
            unk_pid = int(cur.lastrowid)
            cur.executemany("UPDATE faces SET person_id = ? WHERE face_id = ?", [(unk_pid, face_ids[i]) for i in idxs])

    for i in singleton_named_idxs:
        fid = face_ids[i]
        pid = _get_or_create_named_pid(manual_face_to_key[fid], fid)
        cur.execute("UPDATE faces SET person_id = ? WHERE face_id = ?", (pid, fid))

    # Nettoie uniquement les fiches vides
    cur.execute("DELETE FROM persons WHERE person_id NOT IN (SELECT DISTINCT person_id FROM faces WHERE person_id IS NOT NULL)")

    # Recalcule compteurs, bornes, centroïdes et préserve la photo de couverture si toujours assignée
    emb_by_fid = {face_ids[i]: embeddings[i] for i in range(len(face_ids))}
    all_persons = cur.execute("SELECT person_id, cover_face_id FROM persons").fetchall()
    for p_id, cur_cover_fid in all_persons:
        p_faces = cur.execute(
            "SELECT face_id, timestamp, COALESCE(det_score, 0.0) FROM faces WHERE person_id = ?",
            (p_id,),
        ).fetchall()
        if not p_faces:
            continue
        p_fids = {int(pf[0]) for pf in p_faces}
        if cur_cover_fid is not None and int(cur_cover_fid) in p_fids:
            next_cover = int(cur_cover_fid)
        else:
            next_cover = int(max(p_faces, key=lambda pf: float(pf[2] or 0.0))[0])

        valid_ts = [int(pf[1]) for pf in p_faces if pf[1] and int(pf[1]) > 0]
        min_t = min(valid_ts) if valid_ts else 0
        max_t = max(valid_ts) if valid_ts else 0
        vecs = [emb_by_fid[int(pf[0])] for pf in p_faces if int(pf[0]) in emb_by_fid]
        cent_bytes = None
        if vecs:
            centroid = np.mean(np.vstack(vecs), axis=0)
            norm = float(np.linalg.norm(centroid))
            if norm > 0:
                cent_bytes = (centroid / norm).astype(np.float32).tobytes()

        cur.execute(
            """
            UPDATE persons
            SET cover_face_id = ?, face_count = ?, min_timestamp = ?, max_timestamp = ?, centroid_embedding = ?
            WHERE person_id = ?
            """,
            (next_cover, len(p_faces), min_t, max_t, cent_bytes, p_id),
        )

    conn.commit()


def cleanup_orphan_face_thumbs(conn: sqlite3.Connection, thumbs_dir: Path | None = None) -> int:
    """Supprime les vignettes de visages sur disque qui ne sont plus référencées en base."""
    t_dir = thumbs_dir or THUMBS_DIR
    if not t_dir.is_dir():
        return 0
    referenced: set[str] = set()
    try:
        for (tp,) in conn.execute("SELECT thumb_path FROM faces WHERE thumb_path IS NOT NULL AND thumb_path != ''").fetchall():
            referenced.add(Path(tp).name.lower())
    except Exception:
        return 0
    removed = 0
    try:
        for fp in t_dir.iterdir():
            if fp.is_file() and fp.suffix.lower() in {".jpg", ".jpeg", ".webp", ".png"}:
                if fp.name.lower() not in referenced:
                    try:
                        fp.unlink()
                        removed += 1
                    except OSError:
                        pass
    except OSError:
        pass
    return removed