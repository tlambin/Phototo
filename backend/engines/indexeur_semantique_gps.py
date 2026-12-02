import os
import sqlite3
import threading
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from media_frames import ALL_MEDIA_EXTS, extract_analysis_frames
from settings_manager import get_hardware_runtime_config, is_online_updates_enabled, load_settings, CLIP_MODEL_SPECS

DB_PATH = Path("progression_takeout.db")
BATCH_SIZE = 32
IMAGE_EXTS = ALL_MEDIA_EXTS

_vision_model = None
_text_model = None
_loaded_clip_key = None
_CLIP_LOAD_LOCK = threading.Lock()
_MATRIX_LOCK = threading.Lock()
_MATRIX_INVALIDATION_EPOCH = 0
_search_matrix_cache = {"key": None, "rows": [], "matrix": None}


def invalidate_search_matrix_cache() -> None:
    """Invalide proprement le cache de matrice CLIP sous verrou sans supprimer ses clés."""
    global _MATRIX_INVALIDATION_EPOCH
    with _MATRIX_LOCK:
        _MATRIX_INVALIDATION_EPOCH += 1
        _search_matrix_cache["key"] = None
        _search_matrix_cache["rows"] = []
        _search_matrix_cache["matrix"] = None


def upgrade_db_for_clip_and_gps(conn: sqlite3.Connection):
    cur = conn.cursor()
    cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)")}
    for col, ctype in [("latitude", "REAL"), ("longitude", "REAL"), ("clip_embedding", "BLOB"), ("clip_scanned", "INTEGER DEFAULT 0"), ("clip_model", "TEXT DEFAULT NULL")]:
        if col not in cols:
            cur.execute(f"ALTER TABLE processed_files ADD COLUMN {col} {ctype}")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_gps ON processed_files(latitude, longitude)")
    conn.commit()


def get_clip_models():
    global _vision_model, _text_model, _loaded_clip_key
    clip_key = str(load_settings().get("clip_model", "vit-b-32")).strip().lower()
    if clip_key not in CLIP_MODEL_SPECS:
        clip_key = "vit-b-32"
    with _CLIP_LOAD_LOCK:
        if _vision_model is None or _loaded_clip_key != clip_key:
            from sentence_transformers import SentenceTransformer
            import torch
            hw = get_hardware_runtime_config()
            dev = hw["torch_device"]
            if dev == "cuda" and not torch.cuda.is_available():
                dev = "cpu"
            elif dev == "xpu" and not (hasattr(torch, "xpu") and torch.xpu.is_available()):
                dev = "cpu"
            spec = CLIP_MODEL_SPECS[clip_key]
            offline = not is_online_updates_enabled()
            if offline:
                os.environ["HF_HUB_OFFLINE"] = "1"
                os.environ["TRANSFORMERS_OFFLINE"] = "1"
            else:
                os.environ.pop("HF_HUB_OFFLINE", None)
                os.environ.pop("TRANSFORMERS_OFFLINE", None)

            def _load_st(model_id: str):
                try:
                    return SentenceTransformer(model_id, device=dev, local_files_only=offline)
                except TypeError:
                    return SentenceTransformer(model_id, device=dev)

            _vision_model = _load_st(spec["vision_model"])
            _text_model = _vision_model if spec["text_model"] == spec["vision_model"] else _load_st(spec["text_model"])
            _loaded_clip_key = clip_key
        return _vision_model, _text_model


def search_photos_by_natural_text(db_path: Path, query_fr: str, top_k: int = 60, min_score: float = 0.21, already_english: bool = False) -> list[dict]:
    if not query_fr.strip():
        return []

    conn = sqlite3.connect(db_path, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        cur = conn.cursor()
        row_stat = cur.execute("""
            SELECT COUNT(*) AS cnt, COALESCE(MAX(rowid), 0) AS max_id
            FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND clip_embedding IS NOT NULL
        """).fetchone()
        total_emb = int(row_stat["cnt"] or 0) if row_stat else 0
        max_rowid = int(row_stat["max_id"] or 0) if row_stat else 0
        if total_emb == 0:
            return []

        file_sig: list[tuple[int, int]] = []
        for cand in (Path(db_path), Path(f"{db_path}-wal"), Path(f"{db_path}-shm")):
            try:
                st = cand.stat()
                file_sig.append((int(st.st_mtime_ns), int(st.st_size)))
            except OSError:
                file_sig.append((0, 0))

        _, text_model = get_clip_models()
        clip_key = str(load_settings().get("clip_model", "vit-b-32")).strip().lower()
        effective_query = query_fr.strip()
        if clip_key != "vit-b-32" and not already_english:
            from prompt_translator import translate_fr_to_en
            effective_query = translate_fr_to_en(effective_query) or effective_query
        text_emb = text_model.encode([effective_query], normalize_embeddings=True, show_progress_bar=False)[0].astype(np.float32)
        expected_dim = int(text_emb.shape[0])

        with _MATRIX_LOCK:
            epoch_snap = _MATRIX_INVALIDATION_EPOCH
            cache_key = (str(Path(db_path).resolve()), total_emb, max_rowid, tuple(file_sig), expected_dim, clip_key, epoch_snap)
            if _search_matrix_cache.get("key") == cache_key and _search_matrix_cache.get("matrix") is not None:
                valid_rows = _search_matrix_cache["rows"]
                matrix = _search_matrix_cache["matrix"]
            else:
                valid_rows = None
                matrix = None

        if matrix is None:
            pf_cols = {r[1] for r in cur.execute("PRAGMA table_info(processed_files)").fetchall()}
            has_cm = "clip_model" in pf_cols
            cm_select = ", clip_model" if has_cm else ", NULL AS clip_model"
            cur.execute(f"""
                SELECT source_path, dest_path, timestamp, album_name, is_favorite, clip_embedding{cm_select}
                FROM processed_files
                WHERE is_duplicate = 0 AND is_trashed = 0 AND clip_embedding IS NOT NULL
            """)
            valid_rows = []
            vectors = []
            while True:
                chunk = cur.fetchmany(4000)
                if not chunk:
                    break
                for r in chunk:
                    row_cm = (r["clip_model"] or "").strip().lower()
                    if row_cm and row_cm != clip_key:
                        continue
                    blob = r["clip_embedding"]
                    if not blob:
                        continue
                    vec = np.frombuffer(blob, dtype=np.float16).astype(np.float32)
                    if vec.shape[0] == expected_dim and np.all(np.isfinite(vec)):
                        valid_rows.append({
                            "source_path": r["source_path"],
                            "dest_path": r["dest_path"],
                            "timestamp": r["timestamp"],
                            "album_name": r["album_name"],
                            "is_favorite": r["is_favorite"],
                        })
                        vectors.append(vec)
            if not vectors:
                return []
            matrix = np.empty((len(vectors), expected_dim), dtype=np.float32)
            for idx_v, v in enumerate(vectors):
                matrix[idx_v] = v
            vectors.clear()
            with _MATRIX_LOCK:
                if _MATRIX_INVALIDATION_EPOCH == epoch_snap:
                    _search_matrix_cache["key"] = cache_key
                    _search_matrix_cache["rows"] = valid_rows
                    _search_matrix_cache["matrix"] = matrix
    finally:
        conn.close()

    scores = np.dot(matrix, text_emb)
    n_total = len(scores)
    if n_total > top_k:
        part_idx = np.argpartition(scores, -top_k)[-top_k:]
        best_indices = part_idx[np.argsort(scores[part_idx])[::-1]]
    else:
        best_indices = np.argsort(scores)[::-1]

    results = []
    for idx in best_indices:
        sc = float(scores[idx])
        if sc < min_score:
            break
        r = valid_rows[int(idx)]
        results.append({
            "source_path": r["source_path"],
            "dest_path": r["dest_path"],
            "timestamp": r["timestamp"],
            "album_name": r["album_name"],
            "is_favorite": r["is_favorite"],
            "similarity": round(sc * 100, 1)
        })
    return results