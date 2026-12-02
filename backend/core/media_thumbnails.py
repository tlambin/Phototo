"""Génération thread-safe et préchauffage du cache de miniatures WebP."""

from __future__ import annotations

import hashlib
import io
import shutil
import sqlite3
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable

import os
os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "quiet")
os.environ.setdefault("OPENCV_LOG_LEVEL", "SILENT")

import cv2
try:
    cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_SILENT)
except Exception:
    pass
from PIL import Image, ImageOps

import database
from library_manager import get_library_tech_dir
from media_frames import VIDEO_EXTS, open_image_any, check_video_integrity, _find_ffmpeg_binary

_THUMB_LOCKS = [threading.Lock() for _ in range(64)]
_VIDEO_THUMB_SEMAPHORE = threading.Semaphore(3)
_PREWARM_LOCK = threading.Lock()
_PREWARM_STATE: dict = {
    "running": False,
    "checked": 0,
    "generated": 0,
    "cached": 0,
    "total": 0,
}
_FAILED_THUMBS_LOCK = threading.Lock()
_FAILED_THUMBS: dict[str, dict] = {}
_FAILED_THUMBS_MAX = 500


def get_failed_thumbnails(conn: sqlite3.Connection | None = None, dest_dir: Path | None = None) -> list[dict]:
    """Retourne la liste unifiée des médias corrompus/illisibles (session live + SQLite + quarantaine)."""
    merged: dict[str, dict] = {}
    ignored_paths: set[str] = set()

    if conn is not None:
        try:
            database.ensure_corrupted_files_table(conn)
            for rr in conn.execute(
                "SELECT path, name, reason, media_kind, COALESCE(ignored, 0) AS ignored FROM corrupted_files ORDER BY detected_at DESC LIMIT 300"
            ).fetchall():
                norm = os.path.normcase(str(rr["path"] or ""))
                if not norm:
                    continue
                if int(rr["ignored"] or 0) == 1:
                    ignored_paths.add(norm)
                    continue
                merged[norm] = {
                    "path": str(rr["path"]),
                    "name": str(rr["name"] or Path(str(rr["path"])).name or "Fichier"),
                    "reason": str(rr["reason"] or "Fichier corrompu, tronqué ou incomplet"),
                    "hash_key": "",
                    "media_kind": str(rr["media_kind"] or ("video" if Path(str(rr["path"])).suffix.lower() in VIDEO_EXTS else "photo")),
                }
            for rr in conn.execute(
                """
                SELECT dest_path, video_hash, blur_score FROM processed_files
                WHERE is_trashed = 0 AND dest_path IS NOT NULL
                  AND (video_hash = 'NONE' OR blur_score = -1.0)
                ORDER BY rowid DESC LIMIT 200
                """
            ).fetchall():
                dp = str(rr["dest_path"] or "")
                norm = os.path.normcase(dp)
                if not norm or norm in ignored_paths or norm in merged:
                    continue
                is_vid = str(rr["video_hash"] or "") == "NONE" or Path(dp).suffix.lower() in VIDEO_EXTS
                merged[norm] = {
                    "path": dp,
                    "name": Path(dp).name or "Fichier",
                    "reason": "Vidéo illisible ou tronquée lors de l'analyse" if is_vid else "Image illisible lors de l'analyse qualité",
                    "hash_key": "",
                    "media_kind": "video" if is_vid else "photo",
                }
        except Exception:
            pass

    if dest_dir is not None:
        try:
            corr_dir = get_library_tech_dir(dest_dir, "quarantaine/corrompus")
            if corr_dir.exists() and corr_dir.is_dir():
                for fp in sorted(corr_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True)[:200]:
                    if not fp.is_file():
                        continue
                    norm = os.path.normcase(str(fp))
                    if norm in ignored_paths or norm in merged:
                        continue
                    is_vid = fp.suffix.lower() in VIDEO_EXTS
                    merged[norm] = {
                        "path": str(fp),
                        "name": fp.name,
                        "reason": "Déplacé en quarantaine (média corrompu ou incomplet)",
                        "hash_key": "",
                        "media_kind": "video" if is_vid else "photo",
                    }
        except Exception:
            pass

    with _FAILED_THUMBS_LOCK:
        live_vals = list(_FAILED_THUMBS.values())
    for item in reversed(live_vals):
        norm = os.path.normcase(str(item.get("path") or ""))
        if not norm or norm in ignored_paths:
            continue
        merged[norm] = dict(item)

    return list(merged.values())


def _record_failed_thumbnail(actual: Path, hash_key: str, reason: str) -> None:
    norm = os.path.normcase(str(actual))
    kind = "video" if actual.suffix.lower() in VIDEO_EXTS else "photo"
    reason_s = str(reason or "Média illisible")[:260]
    with _FAILED_THUMBS_LOCK:
        if len(_FAILED_THUMBS) >= _FAILED_THUMBS_MAX and norm not in _FAILED_THUMBS:
            _FAILED_THUMBS.pop(next(iter(_FAILED_THUMBS)), None)
        _FAILED_THUMBS[norm] = {
            "path": str(actual),
            "name": actual.name,
            "reason": reason_s,
            "hash_key": hash_key,
            "media_kind": kind,
        }
    database.record_corrupted_file(str(actual), reason_s, kind)


def _clear_failed_thumbnail(actual: Path) -> None:
    norm = os.path.normcase(str(actual))
    with _FAILED_THUMBS_LOCK:
        _FAILED_THUMBS.pop(norm, None)
    database.clear_corrupted_file(str(actual))


def get_prewarm_progress() -> dict:
    """Retourne un instantané thread-safe de l'état de pré-génération des miniatures."""
    with _PREWARM_LOCK:
        return dict(_PREWARM_STATE)


def _set_prewarm_state(**updates) -> None:
    with _PREWARM_LOCK:
        _PREWARM_STATE.update(updates)


def compute_thumbnail_key(actual: Path, stat_ref: Path | None = None) -> str:
    stat = (stat_ref or actual).stat()
    return hashlib.md5(f"{actual}_{stat.st_size}_{int(stat.st_mtime_ns)}".encode("utf-8")).hexdigest()


def transfer_thumbnail_cache(old_path: Path, new_path: Path, dest_dir: Path) -> None:
    """Conserve la miniature WebP en cache lorsqu'un média est déplacé (ex: vers/depuis la corbeille)."""
    try:
        if not new_path.exists() or not new_path.is_file():
            return
        cache_dir = get_library_tech_dir(dest_dir, "data/thumbnails/cache")
        old_key = compute_thumbnail_key(old_path, stat_ref=new_path)
        new_key = compute_thumbnail_key(new_path)
        if old_key == new_key:
            return
        old_webp = cache_dir / f"{old_key}.webp"
        new_webp = cache_dir / f"{new_key}.webp"
        if old_webp.is_file() and not new_webp.exists():
            cache_dir.mkdir(parents=True, exist_ok=True)
            try:
                os.link(old_webp, new_webp)
            except OSError:
                shutil.copy2(old_webp, new_webp)
        old_fail = cache_dir / f"{old_key}.fail"
        new_fail = cache_dir / f"{new_key}.fail"
        if old_fail.is_file() and not new_fail.exists():
            cache_dir.mkdir(parents=True, exist_ok=True)
            try:
                shutil.copy2(old_fail, new_fail)
            except OSError:
                pass
    except Exception:
        pass


def cleanup_media_cache_files(dest_dir: Path, paths: list[Path]) -> None:
    """Supprime les fichiers cache (.webp / .fail) liés à des médias définitivement supprimés."""
    if not paths:
        return
    try:
        cache_dir = get_library_tech_dir(dest_dir, "data/thumbnails/cache")
        if not cache_dir.is_dir():
            return
        for p in paths:
            try:
                if p and p.exists():
                    hk = compute_thumbnail_key(p)
                    (cache_dir / f"{hk}.webp").unlink(missing_ok=True)
                    (cache_dir / f"{hk}.fail").unlink(missing_ok=True)
            except OSError:
                pass
    except Exception:
        pass


def _quarantine_corrupted_file(actual: Path, dest_dir: Path) -> Path:
    """Déplace un fichier corrompu/illisible de la bibliothèque vers `Phototo/quarantaine/corrompus/`."""
    try:
        corrupted_dir = get_library_tech_dir(dest_dir, "quarantaine/corrompus")
        trash_dir = get_library_tech_dir(dest_dir, "corbeille")
        resolved_actual = actual.resolve()
        resolved_dest = dest_dir.resolve()
        resolved_corr = corrupted_dir.resolve()
        resolved_trash = trash_dir.resolve()
        if not actual.exists() or not actual.is_file():
            return actual
        if (
            not resolved_actual.is_relative_to(resolved_dest)
            or resolved_actual.is_relative_to(resolved_corr)
            or resolved_actual.is_relative_to(resolved_trash)
        ):
            return actual
        corrupted_dir.mkdir(parents=True, exist_ok=True)
        target = corrupted_dir / actual.name
        idx = 1
        while target.exists():
            target = corrupted_dir / f"{actual.stem}_{idx}{actual.suffix}"
            idx += 1
        shutil.move(str(actual), str(target))
        try:
            conn = database.get_db()
            try:
                conn.execute(
                    "UPDATE processed_files SET dest_path = ? WHERE dest_path = ?",
                    (str(target), str(actual)),
                )
                conn.commit()
            finally:
                conn.close()
        except Exception:
            pass
        return target
    except Exception:
        return actual


def get_cached_thumbnail(actual: Path, dest_dir: Path) -> tuple[Path | None, str, bool]:
    """Vérifie rapidement si la miniature WebP ou son marqueur d'échec existe déjà en cache."""
    cache_dir = get_library_tech_dir(dest_dir, "data/thumbnails/cache")
    hash_key = compute_thumbnail_key(actual)
    thumb_path = cache_dir / f"{hash_key}.webp"
    if thumb_path.exists():
        return thumb_path, hash_key, True
    fail_marker = cache_dir / f"{hash_key}.fail"
    if fail_marker.exists():
        ext = actual.suffix.lower()
        if ext not in {".heic", ".heif", ".avif"}:
            return None, hash_key, True
    return None, hash_key, False


def ensure_thumbnail(actual: Path, dest_dir: Path) -> tuple[Path | None, str]:
    """Retourne `(thumb_webp_path, hash_key)` en créant la miniature de façon atomique si absente."""
    cache_dir = get_library_tech_dir(dest_dir, "data/thumbnails/cache")
    cache_dir.mkdir(parents=True, exist_ok=True)

    hash_key = compute_thumbnail_key(actual)
    thumb_path = cache_dir / f"{hash_key}.webp"
    fail_marker = cache_dir / f"{hash_key}.fail"
    if thumb_path.exists():
        _clear_failed_thumbnail(actual)
        if fail_marker.exists():
            try:
                fail_marker.unlink()
            except OSError:
                pass
        return thumb_path, hash_key

    norm_actual = os.path.normcase(str(actual))
    ext = actual.suffix.lower()
    if fail_marker.exists():
        try:
            cached_reason = fail_marker.read_text(encoding="utf-8", errors="ignore").strip()
        except OSError:
            cached_reason = ""
        # Les anciens échecs HEIC/HEIF/AVIF liés à "cannot identify image file" sont retentés avec le décodeur étendu
        if ext in {".heic", ".heif", ".avif"} and "cannot identify image file" in cached_reason.lower():
            try:
                fail_marker.unlink()
            except OSError:
                pass
            _clear_failed_thumbnail(actual)
        else:
            _record_failed_thumbnail(actual, hash_key, cached_reason or "Média illisible ou corrompu")
            return None, hash_key

    with _FAILED_THUMBS_LOCK:
        prev_fail = _FAILED_THUMBS.get(norm_actual)
        if prev_fail and prev_fail.get("hash_key") == hash_key:
            return None, hash_key
    tmp_thumb = cache_dir / f".{hash_key}.{threading.get_ident()}.tmp.webp"
    thumb_lock = _THUMB_LOCKS[int(hash_key[:8], 16) % len(_THUMB_LOCKS)]
    fail_reason = ""
    with thumb_lock:
        if thumb_path.exists():
            _clear_failed_thumbnail(actual)
            return thumb_path, hash_key
        if fail_marker.exists():
            return None, hash_key
        try:
            if ext in VIDEO_EXTS:
                trash_dir = get_library_tech_dir(dest_dir, "corbeille")
                try:
                    in_trash = actual.resolve().is_relative_to(trash_dir.resolve())
                except Exception:
                    in_trash = False
                with _VIDEO_THUMB_SEMAPHORE:
                    ff = _find_ffmpeg_binary()
                    ok_video_integrity = False
                    if ff:
                        kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW") else {}
                        try:
                            proc = subprocess.run(
                                [
                                    ff, "-v", "error", "-i", str(actual),
                                    "-frames:v", "1",
                                    "-vf", "scale='min(360,iw)':'min(360,ih)':force_original_aspect_ratio=decrease",
                                    "-f", "image2pipe", "-vcodec", "png", "-",
                                ],
                                capture_output=True,
                                stdin=subprocess.DEVNULL,
                                timeout=4,
                                **kw,
                            )
                            if proc.returncode == 0 and proc.stdout:
                                with Image.open(io.BytesIO(proc.stdout)) as im:
                                    if im.mode not in ("RGB", "RGBA"):
                                        im = im.convert("RGB")
                                    im.save(tmp_thumb, "WEBP", quality=78, method=1)
                                ok_video_integrity = tmp_thumb.exists()
                        except subprocess.TimeoutExpired:
                            fail_reason = "Vidéo trop lente ou tronquée (timeout miniature)"
                        except Exception:
                            ok_video_integrity = False
                        if ok_video_integrity and not in_trash:
                            ok_video_integrity, fail_reason = check_video_integrity(actual)
                        if ok_video_integrity and tmp_thumb.exists():
                            os.replace(str(tmp_thumb), str(thumb_path))
                            _clear_failed_thumbnail(actual)
                            return thumb_path, hash_key
                    else:
                        cap = cv2.VideoCapture(str(actual))
                        ret, frame = False, None
                        try:
                            if cap.isOpened():
                                ret, frame = cap.read()
                        finally:
                            cap.release()
                        ok_video_integrity = bool(ret and frame is not None)
                        if ok_video_integrity and not in_trash:
                            ok_video_integrity, fail_reason = check_video_integrity(actual)
                        if ok_video_integrity and ret and frame is not None:
                            h, w = frame.shape[:2]
                            if h > 0 and w > 0:
                                scale = 360.0 / max(h, w)
                                if scale < 1.0:
                                    frame = cv2.resize(
                                        frame,
                                        (max(1, int(w * scale)), max(1, int(h * scale))),
                                        interpolation=cv2.INTER_AREA,
                                    )
                                ok_write = cv2.imwrite(str(tmp_thumb), frame, [int(cv2.IMWRITE_WEBP_QUALITY), 78])
                                if not ok_write:
                                    ok_enc, buf = cv2.imencode(".webp", frame, [int(cv2.IMWRITE_WEBP_QUALITY), 78])
                                    if ok_enc:
                                        tmp_thumb.write_bytes(buf.tobytes())
                                if tmp_thumb.exists():
                                    os.replace(str(tmp_thumb), str(thumb_path))
                                    _clear_failed_thumbnail(actual)
                                    return thumb_path, hash_key
                if not fail_reason:
                    fail_reason = "Vidéo corrompue ou tronquée (flux incomplet ou moov atom absent)"
            else:
                with open_image_any(actual) as im:
                    if ext not in {".heic", ".heif", ".avif"}:
                        try:
                            im.draft("RGB", (720, 720))
                        except Exception:
                            pass
                    try:
                        im = ImageOps.exif_transpose(im)
                    except Exception:
                        pass
                    im.thumbnail((360, 360), Image.Resampling.BILINEAR)
                    if im.mode == "P" and "transparency" in im.info:
                        im = im.convert("RGBA")
                    elif im.mode not in ("RGB", "RGBA"):
                        im = im.convert("RGB")
                    im.save(tmp_thumb, "WEBP", quality=78, method=1)
                    os.replace(str(tmp_thumb), str(thumb_path))
                    _clear_failed_thumbnail(actual)
                    return thumb_path, hash_key
        except Exception as exc:
            if thumb_path.exists():
                _clear_failed_thumbnail(actual)
                return thumb_path, hash_key
            fail_reason = f"Fichier média illisible ou corrompu ({exc})"
        finally:
            if tmp_thumb.exists():
                try:
                    tmp_thumb.unlink()
                except OSError:
                    pass

        reason_text = fail_reason or "Impossible de générer la miniature"
        try:
            fail_marker.write_text(reason_text[:260], encoding="utf-8")
        except OSError:
            pass
        _record_failed_thumbnail(
            actual,
            hash_key,
            reason_text,
        )
        return None, hash_key


def prewarm_thumbnails_for_library(
    db_path: Path | None = None,
    dest_dir: Path | None = None,
    limit: int = 240,
    stop_event: Callable[[], bool] | None = None,
    max_workers: int = 4,
) -> dict:
    """Pré-génère en parallèle les miniatures WebP manquantes les plus récentes."""
    safe_limit = max(1, min(2000, int(limit)))
    active_db, active_dest = database.get_active_db_and_dest()
    if db_path is None or dest_dir is None:
        db_path = db_path or active_db
        dest_dir = dest_dir or active_dest

    if db_path == active_db:
        conn = database.get_db()
    else:
        conn = sqlite3.connect(db_path, timeout=30.0)
        conn.row_factory = sqlite3.Row

    try:
        rows = conn.execute(
            """
            SELECT dest_path FROM processed_files
            WHERE is_duplicate = 0 AND is_trashed = 0 AND dest_path IS NOT NULL
            ORDER BY COALESCE(timestamp, 0) DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()
    finally:
        conn.close()

    if not rows:
        _set_prewarm_state(running=False, checked=0, generated=0, cached=0, total=0)
        return {"checked": 0, "generated": 0, "cached": 0}

    cache_dir = get_library_tech_dir(dest_dir, "data/thumbnails/cache")
    cache_dir.mkdir(parents=True, exist_ok=True)
    _set_prewarm_state(running=True, checked=len(rows), generated=0, cached=0, total=len(rows))

    pending: list[Path] = []
    cached = 0
    for r in rows:
        if stop_event and stop_event():
            break
        actual = database.resolve_actual_path(r["dest_path"], restrict_to_library=True)
        if not actual or not actual.is_file():
            continue
        try:
            key = compute_thumbnail_key(actual)
        except OSError:
            continue
        if (cache_dir / f"{key}.webp").exists():
            cached += 1
        else:
            pending.append(actual)

    _set_prewarm_state(running=bool(pending), checked=len(rows), cached=cached, total=len(pending) + cached)
    generated = 0
    try:
        if pending and not (stop_event and stop_event()):
            workers = max(1, min(int(max_workers), len(pending)))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                for thumb_p, _ in pool.map(lambda p: _prewarm_one(p, dest_dir, stop_event), pending):
                    if thumb_p is not None:
                        generated += 1
                        _set_prewarm_state(generated=generated)
    finally:
        _set_prewarm_state(running=False, generated=generated, cached=cached, checked=len(rows))

    return {"checked": len(rows), "generated": generated, "cached": cached}


def _prewarm_one(actual: Path, dest_dir: Path, stop_event: Callable[[], bool] | None) -> tuple[Path | None, str]:
    if stop_event and stop_event():
        return None, ""
    return ensure_thumbnail(actual, dest_dir)
