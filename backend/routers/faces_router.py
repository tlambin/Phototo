import time
import sqlite3
from urllib.parse import unquote

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from database import get_active_db_and_dest, get_db, resolve_actual_path, log_library_action, build_file_entry
from library_manager import get_library_tech_dir
from indexeur_visages import save_face_thumbnail
from sync_visages_exif import sync_all_named_faces_to_exif

router = APIRouter()


class MergeMultiplePersonsPayload(BaseModel):
    person_ids: list[int]
    target_name: str | None = None


class RenamePersonPayload(BaseModel):
    person_id: int
    new_name: str


class ReassignFacesPayload(BaseModel):
    face_ids: list[int]
    action: str
    target_person_id: int | None = None
    new_group_name: str | None = None


class ManualFacePayload(BaseModel):
    dest_path: str
    norm_x1: float
    norm_y1: float
    norm_x2: float
    norm_y2: float
    target_person_id: int | None = None
    new_person_name: str | None = None


def _recompute_person_stats(cur: sqlite3.Cursor, person_id: int):
    cur.execute("SELECT face_id, det_score, embedding FROM faces WHERE person_id = ?", (person_id,))
    rows = cur.fetchall()
    if not rows:
        cur.execute("DELETE FROM persons WHERE person_id = ?", (person_id,))
        return
    best = max(rows, key=lambda r: r["det_score"] or 0.0)
    embs = [np.frombuffer(r["embedding"], dtype=np.float32) for r in rows if r["embedding"]]
    centroid_blob = None
    if embs:
        c = np.mean(np.vstack(embs), axis=0)
        norm = np.linalg.norm(c)
        if norm > 0:
            centroid_blob = (c / norm).astype(np.float32).tobytes()
    cur.execute("UPDATE persons SET cover_face_id=?, face_count=?, centroid_embedding=? WHERE person_id=?", (best["face_id"], len(rows), centroid_blob, person_id))


@router.get("/api/persons")
def api_get_persons():
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT p.person_id, p.name, p.face_count, f.thumb_path,
                   COALESCE(mc.media_count, 0) AS media_count,
                   COALESCE(mc.recent_ts, 0) AS recent_ts,
                   COALESCE(mc.added_ts, 0) AS added_ts,
                   COALESCE(mc.max_face_id, 0) AS max_face_id
            FROM persons p
            LEFT JOIN faces f ON p.cover_face_id = f.face_id
            LEFT JOIN (
                SELECT fc.person_id,
                       COUNT(DISTINCT COALESCE(pf.source_path, fc.source_path)) AS media_count,
                       MAX(COALESCE(pf.timestamp, fc.timestamp, 0)) AS recent_ts,
                       MAX(COALESCE(CAST(strftime('%s', pf.processed_at) AS INTEGER), pf.timestamp, fc.timestamp, 0)) AS added_ts,
                       MAX(fc.face_id) AS max_face_id
                FROM faces fc
                LEFT JOIN processed_files pf ON pf.source_path = fc.source_path
                WHERE COALESCE(pf.is_duplicate, 0) = 0
                  AND COALESCE(pf.is_trashed, 0) = 0
                GROUP BY fc.person_id
            ) mc ON mc.person_id = p.person_id
            ORDER BY (p.name != 'Inconnu') DESC, COALESCE(mc.media_count, 0) DESC, p.face_count DESC
        """)
        persons = [dict(r) for r in cur.fetchall()]
        return {"persons": persons}
    finally:
        conn.close()


@router.post("/api/person/rename")
def api_rename_person(payload: RenamePersonPayload):
    new_n = payload.new_name.strip() or "Inconnu"
    conn = get_db()
    try:
        cur = conn.cursor()
        curr_p = cur.execute("SELECT person_id FROM persons WHERE person_id = ?", (payload.person_id,)).fetchone()
        if not curr_p:
            raise HTTPException(404, "Personne introuvable")
        target_id = payload.person_id
        if new_n.lower() != "inconnu":
            existing = cur.execute(
                "SELECT person_id FROM persons WHERE LOWER(TRIM(name)) = LOWER(?) AND person_id != ? ORDER BY face_count DESC LIMIT 1",
                (new_n, payload.person_id),
            ).fetchone()
            if existing:
                target_id = existing["person_id"]
                cur.execute("UPDATE faces SET person_id = ?, exif_synced_name = NULL WHERE person_id = ?", (target_id, payload.person_id))
                cur.execute("DELETE FROM persons WHERE person_id = ?", (payload.person_id,))
                _recompute_person_stats(cur, target_id)
                conn.commit()
                try:
                    from database import invalidate_library_query_caches
                    invalidate_library_query_caches()
                except Exception:
                    pass
                log_library_action("PERSON_MERGE", "Personnes fusionnées", f"Personne #{payload.person_id} fusionnée dans « {new_n} » (#{target_id})")
                return {"status": "merged", "person_id": target_id}
        cur.execute("UPDATE persons SET name = ? WHERE person_id = ?", (new_n, payload.person_id))
        cur.execute("UPDATE faces SET exif_synced_name = NULL WHERE person_id = ?", (payload.person_id,))
        conn.commit()
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action("PERSON_RENAME", "Personne renommée", f"Personne #{payload.person_id} → « {new_n} »")
    return {"status": "renamed", "person_id": target_id}


@router.get("/api/person/{person_id}/timeline")
def api_person_timeline(person_id: int, sort_by: str = "date", sort_order: str = "desc"):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT person_id, name, face_count FROM persons WHERE person_id = ?", (person_id,))
        person = cur.fetchone()
        if not person:
            raise HTTPException(404, "Personne introuvable")
        cur.execute("""
            SELECT f.face_id, f.source_path, f.dest_path, f.timestamp, f.thumb_path
            FROM faces f
            LEFT JOIN processed_files pf ON pf.source_path = f.source_path
            WHERE f.person_id = ?
              AND COALESCE(pf.is_duplicate, 0) = 0
              AND COALESCE(pf.is_trashed, 0) = 0
            ORDER BY COALESCE(f.timestamp, 0) ASC
        """, (person_id,))
        faces = [dict(r) for r in cur.fetchall()]

        direction = "ASC" if str(sort_order).lower() == "asc" else "DESC"
        if sort_by == "name":
            order_expr = f"LOWER(COALESCE(pf.dest_path, f.dest_path)) {direction}"
        elif sort_by == "modified":
            order_expr = f"COALESCE(pf.modified_at, pf.timestamp, f.timestamp, 0) {direction}"
        elif sort_by == "added":
            order_expr = f"COALESCE(pf.rowid, f.face_id) {direction}"
        else:
            order_expr = f"COALESCE(pf.timestamp, f.timestamp, 0) {direction}"

        cur.execute(
            f"""
            SELECT COALESCE(pf.source_path, f.source_path) AS source_path,
                   COALESCE(pf.dest_path, f.dest_path) AS dest_path,
                   COALESCE(pf.timestamp, f.timestamp, 0) AS timestamp,
                   pf.modified_at, pf.file_size, pf.width, pf.height,
                   pf.duration_sec, COALESCE(pf.is_favorite, 0) AS is_favorite,
                   pf.album_name,
                   MIN(f.face_id) AS face_id, MIN(f.thumb_path) AS face_thumb_path
            FROM faces f
            LEFT JOIN processed_files pf ON pf.source_path = f.source_path
            WHERE f.person_id = ?
              AND COALESCE(pf.is_duplicate, 0) = 0
              AND COALESCE(pf.is_trashed, 0) = 0
            GROUP BY COALESCE(pf.source_path, f.source_path)
            ORDER BY {order_expr}
            """,
            (person_id,),
        )
        items = [dict(r) for r in cur.fetchall()]
        return {"person": dict(person), "faces": faces, "items": items}
    finally:
        conn.close()


@router.post("/api/persons/merge")
def api_merge_persons(payload: MergeMultiplePersonsPayload):
    pids = list(dict.fromkeys(payload.person_ids))
    if len(pids) < 2:
        raise HTTPException(400, "Sélectionnez au moins 2 visages.")
    conn = get_db()
    try:
        cur = conn.cursor()
        rows = []
        for i in range(0, len(pids), 900):
            chunk = pids[i : i + 900]
            ph = ",".join("?" for _ in chunk)
            cur.execute(f"SELECT person_id, name, face_count FROM persons WHERE person_id IN ({ph})", chunk)
            rows.extend(cur.fetchall())
        rows.sort(key=lambda r: (r["name"] != "Inconnu", r["face_count"]), reverse=True)
        if not rows:
            raise HTTPException(404, "Personnes introuvables.")
        target_id = rows[0]["person_id"]
        final_name = (payload.target_name or "").strip() or rows[0]["name"]
        other_ids = [r["person_id"] for r in rows[1:]]
        if other_ids:
            for i in range(0, len(other_ids), 899):
                chunk = other_ids[i : i + 899]
                oph = ",".join("?" for _ in chunk)
                cur.execute(f"UPDATE faces SET person_id = ?, exif_synced_name = NULL WHERE person_id IN ({oph})", [target_id, *chunk])
                cur.execute(f"DELETE FROM persons WHERE person_id IN ({oph})", chunk)
        cur.execute("UPDATE faces SET exif_synced_name = NULL WHERE person_id = ?", (target_id,))
        cur.execute("UPDATE persons SET name = ? WHERE person_id = ?", (final_name, target_id))
        _recompute_person_stats(cur, target_id)
        try:
            import json as _json
            other_set = set(other_ids or [])
            if other_set:
                for ar in cur.execute("SELECT album_id, auto_person_ids FROM albums WHERE auto_person_ids IS NOT NULL AND auto_person_ids != '[]'").fetchall():
                    apids = [int(x) for x in _json.loads(ar["auto_person_ids"] or "[]") if str(x).isdigit()]
                    if any(x in other_set for x in apids):
                        new_apids = sorted({target_id if x in other_set else x for x in apids})
                        cur.execute("UPDATE albums SET auto_person_ids = ? WHERE album_id = ?", (_json.dumps(new_apids), ar["album_id"]))
        except Exception:
            pass
        conn.commit()
        try:
            from gallery_router import sync_person_auto_albums
            sync_person_auto_albums(conn, [target_id])
        except Exception:
            pass
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action("PERSON_MERGE", "Personnes fusionnées", f"{len(pids)} groupe(s) fusionné(s) en « {final_name} »")
    return {"status": "merged", "target_person_id": target_id}


@router.get("/api/persons/suggestions")
def api_merge_suggestions(min_sim: float = 0.38):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT p.person_id, p.name, p.face_count, p.centroid_embedding, f.thumb_path
            FROM persons p LEFT JOIN faces f ON p.cover_face_id = f.face_id
            WHERE p.centroid_embedding IS NOT NULL
        """)
        raw_rows = [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()
    if len(raw_rows) < 2:
        return {"suggestions": []}
    dim_counts: dict[int, int] = {}
    parsed = []
    for r in raw_rows:
        vec = np.frombuffer(r["centroid_embedding"], dtype=np.float32)
        if vec.size == 0 or not np.all(np.isfinite(vec)):
            continue
        parsed.append((r, vec))
        dim_counts[vec.shape[0]] = dim_counts.get(vec.shape[0], 0) + 1
    if not dim_counts:
        return {"suggestions": []}
    dom_dim = max(dim_counts.items(), key=lambda x: x[1])[0]
    filtered = [(r, v) for (r, v) in parsed if v.shape[0] == dom_dim]
    if len(filtered) < 2:
        return {"suggestions": []}
    rows = [r for r, _ in filtered]
    vecs = np.vstack([v for _, v in filtered])
    sim_mat = np.dot(vecs, vecs.T)
    pairs = []
    for i in range(len(rows)):
        for j in range(i + 1, len(rows)):
            sc = float(sim_mat[i, j])
            if sc >= min_sim:
                n1, n2 = rows[i]["name"], rows[j]["name"]
                if n1 != "Inconnu" and n2 != "Inconnu" and n1.lower() != n2.lower():
                    continue
                pairs.append({
                    "p1": {k: rows[i][k] for k in ("person_id", "name", "face_count", "thumb_path")},
                    "p2": {k: rows[j][k] for k in ("person_id", "name", "face_count", "thumb_path")},
                    "similarity": round(sc * 100, 1)
                })
    pairs.sort(key=lambda x: x["similarity"], reverse=True)
    return {"suggestions": pairs[:24]}


@router.post("/api/faces/reassign")
def api_reassign_faces(payload: ReassignFacesPayload):
    act = (payload.action or "").strip().upper()
    if act not in {"IGNORE", "EXISTING_PERSON", "NEW_GROUP"}:
        raise HTTPException(400, f"Action de réassignation inconnue : {payload.action}")
    if not payload.face_ids:
        return {"status": "reassigned"}
    conn = get_db()
    orphan_thumbs: list[str] = []
    try:
        cur = conn.cursor()
        old_pids: list[int] = []
        for i in range(0, len(payload.face_ids), 900):
            chunk = payload.face_ids[i : i + 900]
            ph = ",".join("?" for _ in chunk)
            cur.execute(f"SELECT DISTINCT person_id FROM faces WHERE face_id IN ({ph})", chunk)
            old_pids.extend(r["person_id"] for r in cur.fetchall() if r["person_id"])
        new_pid = None

        if act == "IGNORE":
            for i in range(0, len(payload.face_ids), 900):
                chunk = payload.face_ids[i : i + 900]
                ph = ",".join("?" for _ in chunk)
                orphan_thumbs.extend(
                    r["thumb_path"] for r in cur.execute(f"SELECT thumb_path FROM faces WHERE face_id IN ({ph}) AND thumb_path IS NOT NULL", chunk).fetchall()
                )
                cur.execute(f"DELETE FROM faces WHERE face_id IN ({ph})", chunk)
        elif act == "EXISTING_PERSON":
            if not payload.target_person_id or not cur.execute("SELECT 1 FROM persons WHERE person_id = ?", (payload.target_person_id,)).fetchone():
                raise HTTPException(404, "Personne cible introuvable.")
            new_pid = payload.target_person_id
            for i in range(0, len(payload.face_ids), 899):
                chunk = payload.face_ids[i : i + 899]
                ph = ",".join("?" for _ in chunk)
                cur.execute(f"UPDATE faces SET person_id = ?, exif_synced_name = NULL WHERE face_id IN ({ph})", [new_pid, *chunk])
        elif act == "NEW_GROUP":
            cur.execute("INSERT INTO persons (name, face_count) VALUES (?, 0)", ((payload.new_group_name or "Inconnu").strip(),))
            new_pid = cur.lastrowid
            for i in range(0, len(payload.face_ids), 899):
                chunk = payload.face_ids[i : i + 899]
                ph = ",".join("?" for _ in chunk)
                cur.execute(f"UPDATE faces SET person_id = ?, exif_synced_name = NULL WHERE face_id IN ({ph})", [new_pid, *chunk])

        for pid in set(old_pids):
            _recompute_person_stats(cur, pid)
        if new_pid:
            _recompute_person_stats(cur, new_pid)
        conn.commit()
        if new_pid:
            try:
                from gallery_router import sync_person_auto_albums
                sync_person_auto_albums(conn, [int(new_pid)])
            except Exception:
                pass
    finally:
        conn.close()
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
        "FACE_REASSIGN",
        "Visages mis à jour",
        f"{len(payload.face_ids)} visage(s) {'ignoré(s)' if act == 'IGNORE' else 'réassigné(s)'}",
    )
    return {"status": "reassigned"}


@router.post("/api/faces/sync_exif")
def api_sync_faces_exif():
    db_p, dest_p = get_active_db_and_dest()
    return sync_all_named_faces_to_exif(db_p, dest_p)


@router.post("/api/faces/manual_add")
def api_add_manual_face(payload: ManualFacePayload):
    import math
    coords = (payload.norm_x1, payload.norm_y1, payload.norm_x2, payload.norm_y2)
    if not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in coords):
        raise HTTPException(400, "Coordonnées de visage invalides")
    nx1, ny1, nx2, ny2 = (max(0.0, min(1.0, float(v))) for v in coords)
    if abs(nx2 - nx1) < 0.005 or abs(ny2 - ny1) < 0.005:
        raise HTTPException(400, "Zone de visage trop petite")
    media_path = resolve_actual_path(unquote(payload.dest_path), restrict_to_library=True)
    if not media_path or not media_path.exists():
        raise HTTPException(404, "Média introuvable")
    img = cv2.imread(str(media_path))
    if img is None:
        raise HTTPException(400, "Impossible de décoder l'image")
    h, w = img.shape[:2]
    x1, y1 = int(min(nx1, nx2) * w), int(min(ny1, ny2) * h)
    x2, y2 = int(max(nx1, nx2) * w), int(max(ny1, ny2) * h)

    _, active_dest = get_active_db_and_dest()
    thumbs_dir = get_library_tech_dir(active_dest, "data/thumbnails/faces")
    uid = f"manual_{abs(hash(str(media_path)))}_{int(time.time() * 1000)}"
    thumb_path = save_face_thumbnail(img, [x1, y1, x2, y2], uid, thumbs_dir=thumbs_dir)

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT source_path, timestamp FROM processed_files WHERE dest_path = ?", (str(media_path),))
        pf = cur.fetchone()
        src_path = pf["source_path"] if pf else str(media_path)
        ts = pf["timestamp"] if pf else int(media_path.stat().st_mtime)

        person_id = payload.target_person_id
        if person_id:
            if not cur.execute("SELECT 1 FROM persons WHERE person_id = ?", (person_id,)).fetchone():
                raise HTTPException(404, "Personne cible introuvable")
        else:
            cur.execute("INSERT INTO persons (name, face_count) VALUES (?, 0)", ((payload.new_person_name or "Inconnu").strip(),))
            person_id = cur.lastrowid

        cur.execute("""
            INSERT INTO faces (source_path, dest_path, timestamp, bbox, det_score, embedding, thumb_path, person_id)
            VALUES (?, ?, ?, ?, 1.0, NULL, ?, ?)
        """, (src_path, str(media_path), ts, f"{x1},{y1},{x2},{y2}", thumb_path, person_id))
        _recompute_person_stats(cur, person_id)
        conn.commit()
        try:
            from gallery_router import sync_person_auto_albums
            sync_person_auto_albums(conn, [int(person_id)])
        except Exception:
            pass
    finally:
        conn.close()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    log_library_action("FACE_MANUAL", "Visage ajouté manuellement", f"Sur {media_path.name}", files=[build_file_entry(str(media_path))])
    return {"status": "added"}
