import os
import json
import time
import shutil
import sqlite3
import zipfile
import threading
from pathlib import Path
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, UploadFile, File
from fastapi.responses import FileResponse
from pydantic import BaseModel

from library_manager import (
    load_libraries,
    save_libraries,
    register_library,
    get_library_icons_dir,
    resolve_takeout_architecture_flags,
    resolve_takeout_album_copy_mode,
    collect_zip_files,
    get_library_tech_dir,
    load_settings,
)
from pipeline_runner import (
    STATE,
    start_specific_task,
    request_stop_pipeline,
    _record_step_activity,
    set_system_sleep_inhibit,
    translate_runtime_error,
    notify_unadded_source_files,
)
from database import get_active_db_and_dest, _INITIALIZED_DBS, log_library_action
from indexeur_visages import init_face_tables
from indexeur_ocr import init_ocr_tables
from indexeur_semantique_gps import upgrade_db_for_clip_and_gps
from indexeur_similaires import upgrade_db_for_video_similarity
import fusion_takeout_complet as fusion

router = APIRouter()

MEDIA_IMPORT_EXTS = {
    ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".bmp", ".tiff", ".tif",
    ".dng", ".cr2", ".cr3", ".nef", ".arw", ".orf", ".rw2",
    ".mp4", ".mov", ".avi", ".mkv", ".3gp", ".m4v", ".webm"
}
IGNORED_INTERNAL_DIRS = {
    "Phototo", "Corbeille"
}


def _is_ignored_internal_path(file_p: Path, dest_dir: Path, scan_root: Path | None = None) -> bool:
    """Ignore uniquement les sous-dossiers internes Phototo/Corbeille de la bibliothèque ou du dossier scanné."""
    try:
        resolved_file = file_p.resolve()
        resolved_dest = dest_dir.resolve()
        for internal_name in IGNORED_INTERNAL_DIRS:
            internal_dir = resolved_dest / internal_name
            if resolved_file == internal_dir or internal_dir in resolved_file.parents:
                return True
    except Exception:
        pass
    if scan_root is not None:
        try:
            rel_parts = file_p.resolve().relative_to(scan_root.resolve()).parts[:-1]
            if any(part in IGNORED_INTERNAL_DIRS for part in rel_parts):
                return True
        except Exception:
            pass
    return False


class CreateLibraryPayload(BaseModel):
    name: str
    source_type: str
    source_paths_raw: str
    dest_dir: str
    fix_takeout_json_metadata: bool = True
    delete_zips_progressively: bool = False
    takeout_architecture: str | None = None
    takeout_keep_structure: bool = True
    takeout_wrap_google_album: bool = False
    takeout_album_copy_mode: str = "ALBUMS_ONLY"
    organize_by_year_month: bool = True


class QuickImportPayload(BaseModel):
    source_type: str
    paths: list[str]
    fix_metadata: bool = True
    delete_zips: bool = False


class DeleteLibraryPayload(BaseModel):
    name: str
    delete_windows_files: bool = False


class RemoveLibrarySourcePayload(BaseModel):
    library_name: str
    remove_source: str
    transfer_content: bool = False
    target_source: str = ""


class SubfolderRuleItem(BaseModel):
    folder_path: str
    include: bool = True
    create_album: bool = True
    album_name: str = ""


class AddImportSourcesPayload(BaseModel):
    source_type: str = "STANDARD_FOLDER"
    source_paths: list[str] = []
    fix_takeout_json_metadata: bool = True
    delete_zips_progressively: bool = False
    takeout_architecture: str | None = None
    takeout_keep_structure: bool = True
    takeout_wrap_google_album: bool = False
    takeout_album_copy_mode: str = "ALBUMS_ONLY"
    create_album: bool = False
    move_files: bool = False
    force_reimport: bool = False
    album_mode: str = "SINGLE"
    album_name: str = ""
    subfolder_rules: list[SubfolderRuleItem] = []


LIBRARY_ICON_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}


def _enrich_libraries_cfg(cfg: dict) -> dict:
    icons_dir = get_library_icons_dir()
    libs = cfg.get("libraries", {})
    out_libs = {}
    for name, entry in libs.items():
        copied = dict(entry)
        icon_file = str(copied.get("icon_file") or "").strip()
        if icon_file and (icons_dir / Path(icon_file).name).is_file():
            copied["icon_url"] = f"/api/libraries/icon/{quote(name, safe='')}?v={quote(Path(icon_file).name, safe='')}"
        else:
            copied["icon_url"] = ""
        out_libs[name] = copied
    return {
        **cfg,
        "libraries": out_libs,
    }


@router.get("/api/libraries")
def api_get_libraries():
    return _enrich_libraries_cfg(load_libraries())


@router.get("/api/libraries/icon/{lib_name}")
def api_get_library_icon(lib_name: str):
    cfg = load_libraries()
    entry = cfg.get("libraries", {}).get(lib_name)
    if not entry:
        raise HTTPException(404, "Bibliothèque introuvable")
    icon_file = str(entry.get("icon_file") or "").strip()
    if not icon_file:
        raise HTTPException(404, "Aucune icône personnalisée")
    icon_path = get_library_icons_dir() / Path(icon_file).name
    if not icon_path.is_file():
        raise HTTPException(404, "Fichier d'icône introuvable")
    return FileResponse(icon_path)


@router.post("/api/libraries/icon/{lib_name}")
async def api_upload_library_icon(lib_name: str, file: UploadFile = File(...)):
    cfg = load_libraries()
    libs = cfg.get("libraries", {})
    if lib_name not in libs:
        raise HTTPException(404, "Bibliothèque introuvable")

    orig_name = file.filename or "icon.png"
    ext = Path(orig_name).suffix.lower()
    if ext not in LIBRARY_ICON_EXTS:
        raise HTTPException(400, "Format d'image non supporté")

    data = await file.read()
    if not data:
        raise HTTPException(400, "Fichier vide")

    icons_dir = get_library_icons_dir()
    old_icon = str(libs[lib_name].get("icon_file") or "").strip()
    if old_icon:
        try:
            (icons_dir / Path(old_icon).name).unlink(missing_ok=True)
        except OSError:
            pass

    safe_slug = "".join(c if c.isalnum() else "_" for c in lib_name.lower()).strip("_") or "lib"
    new_filename = f"{safe_slug}_{int(time.time() * 1000)}{ext}"
    (icons_dir / new_filename).write_bytes(data)

    libs[lib_name]["icon_file"] = new_filename
    save_libraries(cfg)
    return {
        "status": "ok",
        "icon_url": f"/api/libraries/icon/{quote(lib_name, safe='')}?v={quote(new_filename, safe='')}",
    }


@router.delete("/api/libraries/icon/{lib_name}")
def api_delete_library_icon(lib_name: str):
    cfg = load_libraries()
    libs = cfg.get("libraries", {})
    if lib_name not in libs:
        raise HTTPException(404, "Bibliothèque introuvable")

    old_icon = str(libs[lib_name].pop("icon_file", "") or "").strip()
    if old_icon:
        try:
            (get_library_icons_dir() / Path(old_icon).name).unlink(missing_ok=True)
        except OSError:
            pass
    save_libraries(cfg)
    return {"status": "ok"}


def _invalidate_all_library_caches() -> None:
    """Vide tous les caches en mémoire liés à la bibliothèque active lors d'un changement/fusion/suppression."""
    _INITIALIZED_DBS.clear()
    fusion._DIR_JSON_CACHE.clear()
    fusion._MIRROR_DIRS_CACHE.clear()
    fusion._GLOBAL_JSON_INDEX_CACHE.clear()
    fusion._GLOBAL_JSON_PREFIX_INDEX_CACHE.clear()
    fusion._JSON_FIELDS_CACHE.clear()
    try:
        from database import invalidate_library_query_caches
        invalidate_library_query_caches()
    except Exception:
        pass
    try:
        import media_thumbnails
        with media_thumbnails._FAILED_THUMBS_LOCK:
            media_thumbnails._FAILED_THUMBS.clear()
    except Exception:
        pass


@router.post("/api/libraries/select")
def api_select_library(payload: dict):
    cfg = load_libraries()
    name = payload.get("name")
    if name not in cfg.get("libraries", {}):
        raise HTTPException(404, "Bibliothèque introuvable")
    cfg["active_library"] = name
    save_libraries(cfg)
    _invalidate_all_library_caches()
    STATE.reset_for_library_switch()
    threading.Thread(target=notify_unadded_source_files, kwargs={"force": True}, daemon=True).start()
    return {"status": "selected", "active_library": name}


@router.post("/api/libraries/create")
def api_create_library(payload: CreateLibraryPayload):
    paths = list(dict.fromkeys(str(Path(p.strip())) for p in payload.source_paths_raw.splitlines() if p.strip()))
    dest = payload.dest_dir.strip() or (paths[0] if paths else "./Photos_Triees")
    if dest.lower().endswith(".zip"):
        dest = str(Path(dest).parent)
    if not paths:
        paths = [str(Path(dest))]
    Path(dest).mkdir(parents=True, exist_ok=True)
    lib = register_library(
        name=payload.name.strip() or "Ma Bibliothèque",
        source_type=payload.source_type,
        source_paths=paths,
        dest_dir=dest,
        options=payload.model_dump()
    )
    return {"status": "created", "library": lib}


@router.post("/api/import/inspect_subfolders")
def api_inspect_subfolders(payload: dict):
    paths = payload.get("source_paths", [])
    folders_out = []

    for p_str in paths:
        root_p = Path(p_str.strip())
        if not root_p.exists() or not root_p.is_dir():
            continue

        counts_by_dir: dict[Path, int] = {}
        for f in root_p.rglob("*"):
            if not f.is_file() or f.suffix.lower() not in MEDIA_IMPORT_EXTS:
                continue
            if any(part in IGNORED_INTERNAL_DIRS for part in f.parts):
                continue
            counts_by_dir[f.parent] = counts_by_dir.get(f.parent, 0) + 1

        for dir_p, count in sorted(counts_by_dir.items(), key=lambda x: str(x[0])):
            is_root = (dir_p.resolve() == root_p.resolve())
            rel_label = "." if is_root else str(dir_p.relative_to(root_p)).replace("\\", "/")
            folders_out.append({
                "folder_path": str(dir_p.resolve()),
                "display_name": f"{root_p.name} (racine)" if is_root else rel_label,
                "suggested_album": dir_p.name,
                "is_root": is_root,
                "media_count": count
            })

    has_subfolders = any(not item["is_root"] for item in folders_out) or len(folders_out) > 1
    return {
        "has_subfolders": has_subfolders,
        "folders": folders_out
    }


@router.post("/api/import/add_sources")
def api_import_add_sources(payload: AddImportSourcesPayload):
    cfg = load_libraries()
    active_name = cfg.get("active_library")
    libs = cfg.get("libraries", {})

    if not active_name or active_name not in libs:
        raise HTTPException(400, "Aucune bibliothèque active.")

    lib = libs[active_name]
    clean_new_paths = [str(Path(p.strip())) for p in payload.source_paths if p.strip()]

    if payload.source_type in ("TAKEOUT_FOLDER", "TAKEOUT_ZIPS"):
        existing_paths = lib.get("source_paths", [])
        existing_archives = lib.get("takeout_archives", [])
        existing_type = str(lib.get("source_type") or "").upper()
        if (existing_paths or existing_archives) and existing_type and ((existing_type == "TAKEOUT_ZIPS") != (payload.source_type == "TAKEOUT_ZIPS")):
            if existing_archives or any(str(p).lower().endswith(".zip") for p in existing_paths):
                raise HTTPException(
                    400,
                    "Impossible de mélanger des archives ZIP Takeout et des dossiers dans la même bibliothèque. Créez une nouvelle bibliothèque.",
                )
        if payload.source_type == "TAKEOUT_ZIPS":
            zip_inputs = [p for p in clean_new_paths if p.lower().endswith(".zip")]
            dir_inputs = [p for p in clean_new_paths if not p.lower().endswith(".zip")]
            lib["takeout_archives"] = list(dict.fromkeys([*existing_archives, *zip_inputs]))
            lib["source_paths"] = list(dict.fromkeys([*existing_paths, *dir_inputs])) or [lib.get("dest_dir", "")]
        else:
            lib["source_paths"] = list(dict.fromkeys([*existing_paths, *clean_new_paths]))
        lib["source_type"] = payload.source_type
        lib["is_takeout"] = True
        opts = lib.setdefault("options", {})
        opts["fix_takeout_json_metadata"] = payload.fix_takeout_json_metadata
        opts["delete_zips_progressively"] = payload.delete_zips_progressively
        opts["move_files"] = bool(payload.move_files) if payload.source_type == "TAKEOUT_FOLDER" else False
        if payload.source_type == "TAKEOUT_ZIPS" and payload.force_reimport and clean_new_paths:
            db_p_str = lib.get("db_path")
            if db_p_str and Path(db_p_str).exists():
                try:
                    c_reset = sqlite3.connect(db_p_str, timeout=15.0)
                    try:
                        for zp in clean_new_paths:
                            zp_norm = os.path.normcase(os.path.normpath(zp))
                            c_reset.execute("DELETE FROM extracted_zips WHERE zip_path IN (?, ?)", (zp, zp_norm))
                        c_reset.commit()
                    finally:
                        c_reset.close()
                except Exception:
                    pass
        keep_struct, wrap_google = resolve_takeout_architecture_flags({
            "takeout_architecture": payload.takeout_architecture,
            "takeout_keep_structure": payload.takeout_keep_structure,
            "takeout_wrap_google_album": payload.takeout_wrap_google_album,
        })
        opts["takeout_keep_structure"] = keep_struct
        opts["takeout_wrap_google_album"] = wrap_google
        opts["takeout_album_copy_mode"] = resolve_takeout_album_copy_mode({"takeout_album_copy_mode": payload.takeout_album_copy_mode})
        save_libraries(cfg)
        return {"status": "takeout_sources_added", "imported_count": 0}

    now_t = time.time()
    with STATE._lock:
        if STATE.is_running:
            raise HTTPException(409, "Une tâche ou importation est déjà en cours. Mettez-la en pause ou attendez la fin.")
        STATE.is_running = True
        STATE.status_level = "running"
        STATE.stop_requested = False
        STATE.cancel_requested = False
        STATE.active_task = "INGEST"
        STATE.library_name = lib.get("name", "")
        STATE.current_step = "Importation des médias..."
        STATE.current_item = ""
        STATE.processed_items = 0
        STATE.total_items = 0
        STATE.percent = 0
        STATE.speed_text = ""
        STATE.eta_text = ""
        STATE.current_failed_files = []
        STATE._ingestion_recorded = False
        STATE._step_start_ts = now_t
        STATE.step_started_at = now_t
        STATE.last_progress_at = now_t
        STATE._last_progress_emit_mono = 0.0

    db_path, dest_dir = get_active_db_and_dest()
    rules_map: dict[str, SubfolderRuleItem] = {
        os.path.normcase(str(Path(r.folder_path).resolve())): r
        for r in payload.subfolder_rules
    }

    def _run_folder_import_job():
        start_ts = time.time()
        start_iso = datetime.now().isoformat(timespec="seconds")
        imported_count = 0
        updated_count = 0
        bytes_processed = 0
        failed_imports: list[dict] = []
        stopped_early = False
        cancelled_early = False
        resume_params_json = json.dumps(payload.model_dump(), ensure_ascii=False)
        import_title = (
            f"Importation : {Path(clean_new_paths[0]).name}"
            if len(clean_new_paths) == 1
            else f"Importation ({len(clean_new_paths)} dossiers)"
        )

        if hasattr(STATE, "logs") and isinstance(STATE.logs, list):
            STATE.logs.clear()

        try:
            set_system_sleep_inhibit(True)
            candidate_files: list[tuple[Path, str | None]] = []
            for folder_str in clean_new_paths:
                folder_p = Path(folder_str)
                if not folder_p.exists():
                    failed_imports.append({
                        "path": str(folder_p).replace("\\", "/"),
                        "name": folder_p.name or str(folder_p),
                        "reason": "Fichier ou dossier source introuvable ou inaccessible",
                    })
                    continue

                if folder_p.is_file():
                    if folder_p.suffix.lower() in MEDIA_IMPORT_EXTS and not _is_ignored_internal_path(folder_p, dest_dir):
                        effective_album = (payload.album_name.strip() or None) if (payload.create_album and payload.album_mode == "SINGLE") else None
                        candidate_files.append((folder_p, effective_album))
                    continue

                if not folder_p.is_dir():
                    continue

                for file_p in folder_p.rglob("*"):
                    if not file_p.is_file() or file_p.suffix.lower() not in MEDIA_IMPORT_EXTS:
                        continue
                    if _is_ignored_internal_path(file_p, dest_dir, scan_root=folder_p):
                        continue

                    parent_key = os.path.normcase(str(file_p.parent.resolve()))
                    effective_album = None

                    if not payload.create_album or payload.album_mode == "NONE":
                        effective_album = None
                    elif payload.album_mode == "SINGLE":
                        effective_album = payload.album_name.strip() or folder_p.name
                    elif payload.album_mode == "ALL_SUBS":
                        effective_album = file_p.parent.name
                    elif payload.album_mode == "CUSTOM_SUBS":
                        rule = rules_map.get(parent_key)
                        if rule is not None:
                            if not rule.include:
                                continue
                            effective_album = (rule.album_name.strip() or file_p.parent.name) if rule.create_album else None
                        else:
                            effective_album = None

                    candidate_files.append((file_p, effective_album))

            total_files = len(candidate_files)
            STATE.total_items = total_files
            STATE.current_step = "Importation des médias"
            if hasattr(STATE, "log"):
                STATE.log(f"📂 Début de l'importation : {total_files} média(s) détecté(s).")

            # Copie sur disque SANS verrou SQLite ouvert, puis transactions SQLite courtes par lot de 50
            pending_db_ops: list[tuple[str, str, int, int, str | None]] = []

            def _flush_import_batch():
                if not pending_db_ops:
                    return
                nonlocal imported_count, updated_count
                conn = sqlite3.connect(db_path, timeout=30.0)
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA foreign_keys=ON;")
                try:
                    cur = conn.cursor()
                    for b_src, b_dest, b_mtime, b_fsize, b_alb in pending_db_ops:
                        cur.execute(
                            "SELECT album_name FROM processed_files WHERE source_path = ? OR dest_path = ?",
                            (b_src, b_dest),
                        )
                        if cur.fetchone():
                            cur.execute(
                                "UPDATE processed_files SET album_name = ?, is_trashed = 0 WHERE source_path = ? OR dest_path = ?",
                                (b_alb, b_src, b_dest),
                            )
                            updated_count += 1
                        else:
                            cur.execute("""
                                INSERT INTO processed_files (
                                    source_path, dest_path, status, timestamp,
                                    file_size, album_name, is_duplicate, is_trashed, is_favorite
                                ) VALUES (?, ?, 'ok', ?, ?, ?, 0, 0, 0)
                            """, (b_src, b_dest, b_mtime, b_fsize, b_alb))
                            imported_count += 1
                    conn.commit()
                finally:
                    conn.close()
                pending_db_ops.clear()

            for idx, (file_p, effective_album) in enumerate(candidate_files, start=1):
                if getattr(STATE, "stop_requested", False) or not STATE.is_running:
                    stopped_early = True
                    cancelled_early = bool(getattr(STATE, "cancel_requested", False))
                    if hasattr(STATE, "log"):
                        STATE.log("⏹ Importation arrêtée." if cancelled_early else "⏸️ Importation mise en pause par l'utilisateur.")
                    break

                if hasattr(STATE, "log"):
                    STATE.log(f"📥 {file_p.name} ({idx}/{total_files})")

                src_str = str(file_p.resolve())
                try:
                    stat = file_p.stat()
                    mtime = int(stat.st_mtime)
                    fsize = stat.st_size
                except OSError as stat_err:
                    failed_imports.append({
                        "path": src_str.replace("\\", "/"),
                        "name": file_p.name,
                        "reason": f"Lecture impossible : {translate_runtime_error(stat_err)}",
                    })
                    continue

                dt = datetime.fromtimestamp(mtime)
                try:
                    file_p.resolve().relative_to(dest_dir.resolve())
                    final_dest = file_p.resolve()
                except ValueError:
                    target_sub = dest_dir / dt.strftime("%Y") / dt.strftime("%m")
                    target_sub.mkdir(parents=True, exist_ok=True)
                    final_dest = target_sub / file_p.name
                    if final_dest.exists() and final_dest.resolve() != file_p.resolve():
                        stem, suf = file_p.stem, file_p.suffix
                        cand = target_sub / f"{stem}_{mtime}{suf}"
                        idx_c = 1
                        while cand.exists() and cand.resolve() != file_p.resolve():
                            cand = target_sub / f"{stem}_{mtime}_{idx_c}{suf}"
                            idx_c += 1
                        final_dest = cand
                    if not final_dest.exists():
                        try:
                            if payload.move_files:
                                shutil.move(str(file_p), str(final_dest))
                            else:
                                shutil.copy2(str(file_p), str(final_dest))
                        except Exception as copy_err:
                            failed_imports.append({
                                "path": src_str.replace("\\", "/"),
                                "name": file_p.name,
                                "reason": f"{'Déplacement' if payload.move_files else 'Copie'} impossible : {translate_runtime_error(copy_err)}",
                            })
                            continue

                pending_db_ops.append((src_str, str(final_dest), mtime, fsize, effective_album))
                bytes_processed += fsize
                STATE.processed_items = idx
                STATE.percent = int((idx / max(1, total_files)) * 100)

                elapsed = max(0.1, time.time() - start_ts)
                mb_s = (bytes_processed / (1024 * 1024)) / elapsed
                STATE.speed_text = f"{mb_s:.1f} Mo/s"
                rem_items = total_files - idx
                eta_sec = int((elapsed / idx) * rem_items)
                STATE.eta_text = f"{eta_sec // 60:02d}:{eta_sec % 60:02d}"

                if len(pending_db_ops) >= 50:
                    _flush_import_batch()

            _flush_import_batch()

            if stopped_early and not cancelled_early:
                STATE.current_step = "En pause : Importation des médias..."
                STATE.last_paused_task = "INGEST"
                STATE.status_level = "paused"
            elif cancelled_early:
                STATE.current_step = "Tâche arrêtée : Importation"
                STATE.percent = 0
                STATE.last_paused_task = ""
                STATE.status_level = "stopped"
            else:
                STATE.current_step = "Importation terminée"
                STATE.percent = 100
                STATE.last_paused_task = ""
                STATE.status_level = "idle"
            detail_msg = f"{imported_count} nouveau(x) média(s) importé(s), {updated_count} mis à jour."
            if hasattr(STATE, "log"):
                STATE.log(f"✅ {detail_msg}")

            _record_step_activity(
                db_path,
                active_name,
                "IMPORT",
                import_title,
                start_ts,
                start_iso,
                total_files,
                imported_count + updated_count,
                failed_imports,
                stopped=stopped_early,
                cancelled=cancelled_early,
                params_json=resume_params_json,
            )

        except Exception as e:
            translated_err = translate_runtime_error(e)
            err_msg = f"Erreur : {translated_err}"
            STATE.current_step = err_msg
            STATE.last_paused_task = ""
            STATE.status_level = "error"
            if hasattr(STATE, "log"):
                STATE.log(f"❌ {err_msg}")
            _record_step_activity(
                db_path,
                active_name,
                "IMPORT",
                import_title,
                start_ts,
                start_iso,
                int(getattr(STATE, "total_items", 0) or 0),
                imported_count + updated_count,
                failed_imports,
                error_reason=translated_err,
                params_json=resume_params_json,
            )
        finally:
            set_system_sleep_inhibit(False)
            try:
                from database import invalidate_library_query_caches
                invalidate_library_query_caches()
            except Exception:
                pass
            with STATE._lock:
                STATE.is_running = False
                STATE.active_task = "IDLE"

    threading.Thread(target=_run_folder_import_job, daemon=True).start()
    return {"status": "import_started"}


@router.post("/api/libraries/update")
def api_update_library(payload: dict):
    cfg = load_libraries()
    libs = cfg.get("libraries", {})
    orig_name = payload.get("original_name", "")
    if orig_name not in libs:
        raise HTTPException(404, "Bibliothèque introuvable")

    entry = libs.pop(orig_name)
    new_name = (payload.get("new_name") or "").strip() or orig_name
    raw_sources = payload.get("new_sources")
    if isinstance(raw_sources, list):
        clean_sources = list(dict.fromkeys(str(Path(str(p).strip())) for p in raw_sources if str(p).strip()))
    else:
        new_source = (payload.get("new_source") or "").strip()
        clean_sources = [str(Path(new_source))] if new_source else []
    move_existing = bool(payload.get("move_existing_content", False))

    old_dest = Path(entry.get("dest_dir", ""))
    entry["name"] = new_name

    if clean_sources:
        first_src = Path(clean_sources[0])
        new_dest = first_src.parent if clean_sources[0].lower().endswith(".zip") else first_src
        new_dest.mkdir(parents=True, exist_ok=True)
        if move_existing and old_dest.exists() and old_dest.resolve() != new_dest.resolve():
            for item in old_dest.iterdir():
                target = new_dest / item.name
                if not target.exists():
                    try:
                        shutil.move(str(item), str(target))
                    except Exception:
                        pass
            old_db_name = Path(entry.get("db_path", "")).name
            if old_db_name and (new_dest / "Phototo" / "data" / old_db_name).exists():
                entry["db_path"] = str(new_dest / "Phototo" / "data" / old_db_name)
            elif old_db_name and (new_dest / "Phototo" / "données" / old_db_name).exists():
                entry["db_path"] = str(new_dest / "Phototo" / "données" / old_db_name)
            elif old_db_name and (new_dest / "Phototo" / "Données" / old_db_name).exists():
                entry["db_path"] = str(new_dest / "Phototo" / "Données" / old_db_name)
            elif old_db_name and (new_dest / "Phototo" / old_db_name).exists():
                entry["db_path"] = str(new_dest / "Phototo" / old_db_name)

            db_p = Path(entry["db_path"])
            if db_p.exists():
                conn = sqlite3.connect(db_p, timeout=30.0)
                try:
                    old_prefix = str(old_dest)
                    new_prefix = str(new_dest)
                    conn.execute(
                        "UPDATE processed_files SET dest_path = REPLACE(dest_path, ?, ?), source_path = REPLACE(source_path, ?, ?)",
                        (old_prefix, new_prefix, old_prefix, new_prefix)
                    )
                    conn.commit()
                finally:
                    conn.close()

        entry["source_paths"] = clean_sources
        entry["dest_dir"] = str(new_dest)

    if "is_takeout" in payload:
        is_takeout_flag = bool(payload.get("is_takeout"))
        has_zips = bool(entry.get("takeout_archives")) or any(str(p).lower().endswith(".zip") for p in (entry.get("source_paths") or []))
        effective_takeout = is_takeout_flag or has_zips
        entry["is_takeout"] = effective_takeout
        entry["source_type"] = "TAKEOUT_ZIPS" if has_zips else ("TAKEOUT_FOLDER" if effective_takeout else "STANDARD_FOLDER")
        opts = entry.setdefault("options", {})
        opts["fix_takeout_json_metadata"] = effective_takeout

    libs[new_name] = entry
    if cfg.get("active_library") == orig_name:
        cfg["active_library"] = new_name
    save_libraries(cfg)
    _invalidate_all_library_caches()
    STATE.reset_for_library_switch()
    return {"status": "updated", "active_library": cfg.get("active_library")}


def _merge_move_tree(src_dir: Path, dst_dir: Path, skip_names: set[str] | None = None):
    """Déplace récursivement le contenu de src_dir vers dst_dir en fusionnant les sous-dossiers."""
    dst_dir.mkdir(parents=True, exist_ok=True)
    for item in list(src_dir.iterdir()):
        if skip_names and item.name in skip_names:
            continue
        target = dst_dir / item.name
        if item.is_dir():
            if target.exists() and target.is_dir():
                _merge_move_tree(item, target)
                try:
                    if not any(item.iterdir()):
                        item.rmdir()
                except OSError:
                    pass
            elif not target.exists():
                try:
                    shutil.move(str(item), str(target))
                except Exception:
                    pass
        else:
            if not target.exists():
                try:
                    shutil.move(str(item), str(target))
                except Exception:
                    pass


@router.post("/api/libraries/remove_source")
def api_remove_library_source(payload: RemoveLibrarySourcePayload):
    cfg = load_libraries()
    libs = cfg.get("libraries", {})
    entry = libs.get(payload.library_name)
    if not entry:
        raise HTTPException(404, "Bibliothèque introuvable")

    rem_clean = str(Path(payload.remove_source.strip()))
    rem_norm = rem_clean.rstrip("\\/").lower()

    if rem_norm.endswith(".zip"):
        existing_zips = [str(Path(p)) for p in (entry.get("takeout_archives") or []) if str(p).strip()]
        existing_src = [str(Path(p)) for p in (entry.get("source_paths") or []) if str(p).strip()]
        zip_norms = {p.rstrip("\\/").lower() for p in existing_zips}
        src_norms = {p.rstrip("\\/").lower() for p in existing_src}
        if rem_norm not in zip_norms and rem_norm not in src_norms:
            raise HTTPException(400, "Archive Google Takeout introuvable dans cette bibliothèque.")
        remaining_zips = [p for p in existing_zips if p.rstrip("\\/").lower() != rem_norm]
        remaining_src = [p for p in existing_src if p.rstrip("\\/").lower() != rem_norm]
        if not remaining_src and entry.get("dest_dir"):
            remaining_src = [str(entry["dest_dir"])]
        entry["takeout_archives"] = remaining_zips
        entry["source_paths"] = remaining_src
        save_libraries(cfg)
        return {"status": "ok", "source_paths": remaining_src, "takeout_archives": remaining_zips, "dest_dir": entry.get("dest_dir", "")}

    existing = [str(Path(p)) for p in (entry.get("source_paths") or []) if str(p).strip()]
    existing_norms = {p.rstrip("\\/").lower() for p in existing}
    if rem_norm not in existing_norms:
        raise HTTPException(400, "Source introuvable dans cette bibliothèque.")
    remaining = [p for p in existing if p.rstrip("\\/").lower() != rem_norm]

    target_clean = str(Path(payload.target_source.strip())) if payload.target_source.strip() else ""
    if payload.transfer_content and target_clean:
        if all(p.rstrip("\\/").lower() != target_clean.rstrip("\\/").lower() for p in remaining):
            remaining.append(target_clean)

    if not remaining:
        raise HTTPException(400, "La bibliothèque doit conserver au moins une source.")

    from_p = Path(rem_clean)
    old_dest = Path(entry.get("dest_dir", ""))

    if payload.transfer_content:
        dst_str = target_clean or remaining[0]
        to_p = Path(dst_str)
        to_p.mkdir(parents=True, exist_ok=True)

        db_p = Path(entry.get("db_path", ""))
        db_rel_to_from = None
        try:
            if db_p.exists() and from_p.exists():
                db_rel_to_from = db_p.resolve().relative_to(from_p.resolve())
        except (OSError, ValueError):
            db_rel_to_from = None

        if from_p.exists() and to_p.resolve() != from_p.resolve():
            _merge_move_tree(from_p, to_p)
            if db_rel_to_from and (to_p / db_rel_to_from).exists():
                entry["db_path"] = str(to_p / db_rel_to_from)
                db_p = Path(entry["db_path"])

        if db_p.exists():
            conn = sqlite3.connect(db_p, timeout=30.0)
            try:
                prefixes = [str(from_p)]
                try:
                    res_str = str(from_p.resolve())
                    if res_str not in prefixes:
                        prefixes.append(res_str)
                except OSError:
                    pass
                new_prefix = str(to_p)
                for old_prefix in prefixes:
                    conn.execute(
                        "UPDATE processed_files SET dest_path = REPLACE(dest_path, ?, ?), source_path = REPLACE(source_path, ?, ?), original_dest_path = REPLACE(COALESCE(original_dest_path, ''), ?, ?)",
                        (old_prefix, new_prefix, old_prefix, new_prefix, old_prefix, new_prefix),
                    )
                    conn.execute(
                        "UPDATE faces SET dest_path = REPLACE(dest_path, ?, ?), source_path = REPLACE(source_path, ?, ?), thumb_path = REPLACE(COALESCE(thumb_path, ''), ?, ?)",
                        (old_prefix, new_prefix, old_prefix, new_prefix, old_prefix, new_prefix),
                    )
                    conn.execute(
                        "UPDATE media_categories SET source_path = REPLACE(source_path, ?, ?)",
                        (old_prefix, new_prefix),
                    )
                    conn.execute(
                        "UPDATE albums SET cover_path = REPLACE(COALESCE(cover_path, ''), ?, ?)",
                        (old_prefix, new_prefix),
                    )
                conn.commit()
            finally:
                conn.close()

        if old_dest.exists() and from_p.exists():
            try:
                if old_dest.resolve() == from_p.resolve():
                    entry["dest_dir"] = str(to_p)
            except OSError:
                pass
    else:
        if old_dest.name and str(old_dest).rstrip("\\/").lower() == rem_norm:
            entry["dest_dir"] = remaining[0]

    entry["source_paths"] = remaining
    save_libraries(cfg)
    _INITIALIZED_DBS.clear()
    return {"status": "ok", "source_paths": remaining, "dest_dir": entry.get("dest_dir", "")}


@router.post("/api/libraries/delete")
def api_delete_library(payload: DeleteLibraryPayload):
    if STATE.is_running:
        request_stop_pipeline(cancel=True)
        time.sleep(0.3)

    cfg = load_libraries()
    libs = cfg.get("libraries", {})
    if payload.name not in libs:
        raise HTTPException(404, "Bibliothèque introuvable")

    lib = libs.pop(payload.name)
    _INITIALIZED_DBS.clear()

    old_icon = str(lib.get("icon_file") or "").strip()
    if old_icon:
        try:
            (get_library_icons_dir() / Path(old_icon).name).unlink(missing_ok=True)
        except OSError:
            pass

    if payload.delete_windows_files:
        dest_str = str(lib.get("dest_dir") or "").strip()
        db_str = str(lib.get("db_path") or "").strip()
        if db_str:
            db_p = Path(db_str)
            if db_p.exists() and db_p.is_file():
                try:
                    db_p.unlink(missing_ok=True)
                except Exception:
                    pass
        if dest_str:
            dest_p = Path(dest_str)
            if dest_p.exists() and dest_p.is_dir():
                res_dest = dest_p.resolve()
                res_cwd = Path.cwd().resolve()
                res_home = Path.home().resolve()
                other_roots = set()
                for ol in libs.values():
                    od = str(ol.get("dest_dir") or "").strip()
                    if od:
                        try:
                            other_roots.add(Path(od).resolve())
                        except OSError:
                            pass
                    for osp in (ol.get("source_paths") or []):
                        if osp:
                            try:
                                other_roots.add(Path(osp).resolve())
                            except OSError:
                                pass
                unsafe = (
                    len(res_dest.parts) <= 1
                    or res_dest == res_cwd
                    or res_dest in res_cwd.parents
                    or res_dest == res_home
                    or res_dest in res_home.parents
                    or res_dest in other_roots
                    or any(r == res_dest or r.is_relative_to(res_dest) for r in other_roots)
                )
                if not unsafe:
                    shutil.rmtree(dest_p, ignore_errors=True)

    remaining = list(libs.keys())
    cfg["active_library"] = remaining[0] if remaining else None
    save_libraries(cfg)
    _invalidate_all_library_caches()
    STATE.reset_for_library_switch()
    return {"status": "deleted", "active_library": cfg["active_library"]}


@router.post("/api/libraries/merge")
def api_merge_libraries(payload: dict):
    cfg = load_libraries()
    libs = cfg.get("libraries", {})
    src_name = payload.get("source_lib_name", "")
    dst_name = payload.get("target_lib_name") or cfg.get("active_library") or ""
    fast_merge = bool(payload.get("fast_merge", False))

    if src_name not in libs or dst_name not in libs or src_name == dst_name:
        raise HTTPException(400, "Sélectionnez deux bibliothèques distinctes valides.")

    src_lib = libs[src_name]
    dst_lib = libs[dst_name]

    merged_paths = list(dict.fromkeys([*dst_lib.get("source_paths", []), *src_lib.get("source_paths", [])]))
    dst_lib["source_paths"] = merged_paths

    src_db = Path(src_lib["db_path"])
    dst_db = Path(dst_lib["db_path"])
    duplicates_detected = 0

    from database import ensure_full_library_schema
    for db_file in (src_db, dst_db):
        db_file.parent.mkdir(parents=True, exist_ok=True)
        c_init = fusion.init_db(db_file)
        try:
            ensure_full_library_schema(c_init)
        finally:
            c_init.close()

    if src_db.exists() and dst_db.exists() and src_db.resolve() != dst_db.resolve():
        conn = sqlite3.connect(dst_db, timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON;")
        attached = False
        try:
            cur = conn.cursor()

            cur.execute("ATTACH DATABASE ? AS src_db", (str(src_db.resolve()),))
            attached = True

            if not fast_merge:
                cur.execute("""
                    SELECT COUNT(*) FROM src_db.processed_files s
                    WHERE EXISTS (
                        SELECT 1 FROM main.processed_files m
                        WHERE m.source_path = s.source_path
                           OR (s.blake3_hash IS NOT NULL AND m.blake3_hash = s.blake3_hash)
                    )
                """)
                duplicates_detected = cur.fetchone()[0] or 0

            cur.execute("PRAGMA main.table_info(processed_files)")
            main_cols = [r["name"] for r in cur.fetchall()]
            cur.execute("PRAGMA src_db.table_info(processed_files)")
            src_cols = {r["name"] for r in cur.fetchall()}

            common_cols = [c for c in main_cols if c in src_cols]
            if common_cols:
                cols_sql = ", ".join(common_cols)
                cur.execute(
                    f"INSERT OR IGNORE INTO main.processed_files ({cols_sql}) "
                    f"SELECT {cols_sql} FROM src_db.processed_files"
                )

            src_tables = {r[0] for r in cur.execute("SELECT name FROM src_db.sqlite_master WHERE type='table'").fetchall()}
            main_tables = {r[0] for r in cur.execute("SELECT name FROM main.sqlite_master WHERE type='table'").fetchall()}

            def _migrate_simple_table(tbl_name: str) -> None:
                if tbl_name not in src_tables or tbl_name not in main_tables:
                    return
                m_cols = [r["name"] for r in cur.execute(f"PRAGMA main.table_info({tbl_name})").fetchall()]
                s_cols = {r["name"] for r in cur.execute(f"PRAGMA src_db.table_info({tbl_name})").fetchall()}
                c_cols = [c for c in m_cols if c in s_cols]
                if c_cols:
                    cs = ", ".join(c_cols)
                    cur.execute(f"INSERT OR IGNORE INTO main.{tbl_name} ({cs}) SELECT {cs} FROM src_db.{tbl_name}")

            # 1. OCR + FTS
            _migrate_simple_table("ocr_results")
            if "ocr_fts" in src_tables and "ocr_fts" in main_tables:
                try:
                    existing_fts = {r[0] for r in cur.execute("SELECT source_path FROM main.ocr_fts").fetchall()}
                    for orow in cur.execute("SELECT source_path, dest_path, full_text FROM src_db.ocr_fts").fetchall():
                        if orow["source_path"] not in existing_fts:
                            cur.execute(
                                "INSERT INTO main.ocr_fts (source_path, dest_path, full_text) VALUES (?, ?, ?)",
                                (orow["source_path"], orow["dest_path"], orow["full_text"]),
                            )
                except Exception:
                    pass

            # 2. Personnes & Visages (avec remapping d'ID + vignettes)
            if "persons" in src_tables and "persons" in main_tables and "faces" in src_tables and "faces" in main_tables:
                pid_map: dict[int, int] = {}
                existing_named: dict[str, int] = {
                    str(r["name"]).strip().lower(): int(r["person_id"])
                    for r in cur.execute(
                        "SELECT person_id, name FROM main.persons WHERE name IS NOT NULL AND TRIM(name) != '' AND LOWER(TRIM(name)) != 'inconnu'"
                    ).fetchall()
                }
                src_persons = cur.execute(
                    "SELECT person_id, name, cover_face_id, face_count, min_timestamp, max_timestamp, centroid_embedding FROM src_db.persons"
                ).fetchall()
                pending_cover_remap: list[tuple[int, int]] = []
                for sp in src_persons:
                    sp_id = int(sp["person_id"])
                    pname = str(sp["name"] or "Inconnu").strip() or "Inconnu"
                    pkey = pname.lower()
                    if pkey != "inconnu" and pkey in existing_named:
                        pid_map[sp_id] = existing_named[pkey]
                    else:
                        cur.execute(
                            "INSERT INTO main.persons (name, cover_face_id, face_count, min_timestamp, max_timestamp, centroid_embedding) VALUES (?, NULL, ?, ?, ?, ?)",
                            (pname, sp["face_count"] or 0, sp["min_timestamp"], sp["max_timestamp"], sp["centroid_embedding"]),
                        )
                        new_pid = int(cur.lastrowid)
                        pid_map[sp_id] = new_pid
                        if pkey != "inconnu":
                            existing_named[pkey] = new_pid
                        if sp["cover_face_id"] is not None:
                            pending_cover_remap.append((new_pid, int(sp["cover_face_id"])))

                existing_face_keys = {
                    (r["source_path"] or "", r["bbox"] or "")
                    for r in cur.execute("SELECT source_path, bbox FROM main.faces").fetchall()
                }
                fid_map: dict[int, int] = {}
                dst_thumbs_dir = get_library_tech_dir(Path(dst_lib["dest_dir"]), "data/thumbnails/faces")
                for sf in cur.execute(
                    "SELECT face_id, source_path, dest_path, timestamp, bbox, det_score, embedding, thumb_path, person_id, exif_synced_name FROM src_db.faces"
                ).fetchall():
                    fkey = (sf["source_path"] or "", sf["bbox"] or "")
                    if fkey in existing_face_keys and sf["source_path"]:
                        continue
                    mapped_pid = pid_map.get(int(sf["person_id"])) if sf["person_id"] is not None else None
                    tp = sf["thumb_path"] or ""
                    if tp and Path(tp).is_file():
                        try:
                            dst_thumbs_dir.mkdir(parents=True, exist_ok=True)
                            target_tp = dst_thumbs_dir / Path(tp).name
                            if not target_tp.exists():
                                shutil.copy2(tp, target_tp)
                            tp = str(target_tp)
                        except Exception:
                            pass
                    cur.execute(
                        "INSERT INTO main.faces (source_path, dest_path, timestamp, bbox, det_score, embedding, thumb_path, person_id, exif_synced_name) VALUES (?,?,?,?,?,?,?,?,?)",
                        (sf["source_path"], sf["dest_path"], sf["timestamp"], sf["bbox"], sf["det_score"], sf["embedding"], tp, mapped_pid, sf["exif_synced_name"]),
                    )
                    fid_map[int(sf["face_id"])] = int(cur.lastrowid)
                    existing_face_keys.add(fkey)

                for new_pid, old_cov in pending_cover_remap:
                    mapped_cov = fid_map.get(old_cov)
                    if mapped_cov is not None:
                        cur.execute("UPDATE main.persons SET cover_face_id = ? WHERE person_id = ?", (mapped_cov, new_pid))

                for dpid in set(pid_map.values()):
                    cnt_r = cur.execute(
                        "SELECT COUNT(*), MIN(NULLIF(timestamp, 0)), MAX(timestamp), MAX(face_id) FROM main.faces WHERE person_id = ?",
                        (dpid,),
                    ).fetchone()
                    cnt = int(cnt_r[0] or 0) if cnt_r else 0
                    if cnt <= 0:
                        cur.execute("DELETE FROM main.persons WHERE person_id = ?", (dpid,))
                    else:
                        cur.execute(
                            "UPDATE main.persons SET face_count = ?, min_timestamp = COALESCE(?, min_timestamp), max_timestamp = COALESCE(?, max_timestamp), cover_face_id = COALESCE(cover_face_id, ?) WHERE person_id = ?",
                            (cnt, cnt_r[1], cnt_r[2], cnt_r[3], dpid),
                        )

            # 3. face_name_hints
            if "face_name_hints" in src_tables and "face_name_hints" in main_tables:
                existing_h = {
                    (r["source_path"], r["bbox"] or "", r["person_name"])
                    for r in cur.execute("SELECT source_path, bbox, person_name FROM main.face_name_hints").fetchall()
                }
                for hr in cur.execute("SELECT source_path, bbox, person_name FROM src_db.face_name_hints").fetchall():
                    hk = (hr["source_path"], hr["bbox"] or "", hr["person_name"])
                    if hk not in existing_h:
                        cur.execute("INSERT INTO main.face_name_hints (source_path, bbox, person_name) VALUES (?, ?, ?)", hk)
                        existing_h.add(hk)

            # 4. Albums (hiérarchie préservée par tri full_path + ordre/personnes auto/album_items)
            if "albums" in src_tables and "albums" in main_tables:
                src_alb_cols = {r[1] for r in cur.execute("PRAGMA table_info(albums)", ()).fetchall()}
                try:
                    src_alb_cols = {r[1] for r in cur.execute("PRAGMA table_info(src_db.albums)").fetchall()}
                except Exception:
                    pass
                dst_alb_by_fp = {
                    r["full_path"]: int(r["album_id"])
                    for r in cur.execute("SELECT album_id, full_path FROM main.albums").fetchall()
                }
                src_alb_id_map: dict[int, int] = {}
                sel_extra_a = ", sort_order, auto_person_ids" if ("sort_order" in src_alb_cols and "auto_person_ids" in src_alb_cols) else ""
                for ar in cur.execute(f"SELECT album_id, name, full_path, cover_path, source_dir{sel_extra_a} FROM src_db.albums ORDER BY full_path ASC").fetchall():
                    fp = ar["full_path"]
                    a_sort = int(ar["sort_order"] or 0) if "sort_order" in ar.keys() else 0
                    a_auto_pids = ar["auto_person_ids"] if "auto_person_ids" in ar.keys() else "[]"
                    if fp in dst_alb_by_fp:
                        tid = dst_alb_by_fp[fp]
                        src_alb_id_map[int(ar["album_id"])] = tid
                        if ar["cover_path"]:
                            cur.execute("UPDATE main.albums SET cover_path = COALESCE(cover_path, ?) WHERE album_id = ?", (ar["cover_path"], tid))
                        continue
                    parent_fp = fp.rsplit("/", 1)[0] if "/" in fp else None
                    parent_id = dst_alb_by_fp.get(parent_fp) if parent_fp else None
                    cur.execute(
                        "INSERT INTO main.albums (name, full_path, parent_id, cover_path, source_dir, sort_order, auto_person_ids) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (ar["name"], fp, parent_id, ar["cover_path"], ar["source_dir"], a_sort, a_auto_pids or "[]"),
                    )
                    tid = int(cur.lastrowid)
                    dst_alb_by_fp[fp] = tid
                    src_alb_id_map[int(ar["album_id"])] = tid
                if "album_items" in src_tables and "album_items" in main_tables:
                    for air in cur.execute("SELECT album_id, source_path, sort_index FROM src_db.album_items").fetchall():
                        tid = src_alb_id_map.get(int(air["album_id"]))
                        if tid is not None:
                            cur.execute(
                                "INSERT OR IGNORE INTO main.album_items (album_id, source_path, sort_index) VALUES (?, ?, ?)",
                                (tid, air["source_path"], int(air["sort_index"] or 0)),
                            )

            # 5. Smart categories & media_categories (avec parent_id / sort_order)
            if "smart_categories" in src_tables and "smart_categories" in main_tables:
                dst_cats = {
                    str(r["name"]).strip().lower(): int(r["category_id"])
                    for r in cur.execute("SELECT category_id, name FROM main.smart_categories").fetchall()
                }
                src_cats = [dict(r) for r in cur.execute("SELECT * FROM src_db.smart_categories ORDER BY COALESCE(parent_id, 0) ASC, category_id ASC").fetchall()]
                cat_map: dict[int, int] = {}
                for cr in src_cats:
                    ck = str(cr.get("name") or "").strip().lower()
                    if not ck:
                        continue
                    old_pid = cr.get("parent_id")
                    new_pid = cat_map.get(int(old_pid)) if old_pid is not None else None
                    if ck in dst_cats:
                        cat_map[int(cr["category_id"])] = dst_cats[ck]
                    else:
                        cur.execute(
                            "INSERT INTO main.smart_categories (name, prompt, prompt_en, source, parent_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
                            (cr["name"], cr["prompt"], cr.get("prompt_en"), cr.get("source", "MANUAL"), new_pid, int(cr.get("sort_order") or 0)),
                        )
                        ncid = int(cur.lastrowid)
                        dst_cats[ck] = ncid
                        cat_map[int(cr["category_id"])] = ncid
                if "media_categories" in src_tables and "media_categories" in main_tables:
                    for mcr in cur.execute("SELECT source_path, category_id, assigned_by, score FROM src_db.media_categories").fetchall():
                        tcid = cat_map.get(int(mcr["category_id"]))
                        if tcid is not None:
                            cur.execute(
                                "INSERT OR IGNORE INTO main.media_categories (source_path, category_id, assigned_by, score) VALUES (?, ?, ?, ?)",
                                (mcr["source_path"], tcid, mcr["assigned_by"], mcr["score"]),
                            )

            # 6. Groupes personnalisés & items
            if "custom_groups" in src_tables and "custom_groups" in main_tables:
                dst_grps = {
                    (str(r["scope"]), str(r["name"])): int(r["group_id"])
                    for r in cur.execute("SELECT group_id, scope, name FROM main.custom_groups").fetchall()
                }
                grp_map: dict[int, int] = {}
                for gr in cur.execute("SELECT group_id, scope, name, color, sort_order FROM src_db.custom_groups").fetchall():
                    gk = (str(gr["scope"]), str(gr["name"]))
                    if gk in dst_grps:
                        grp_map[int(gr["group_id"])] = dst_grps[gk]
                    else:
                        cur.execute(
                            "INSERT INTO main.custom_groups (scope, name, color, sort_order) VALUES (?, ?, ?, ?)",
                            (gr["scope"], gr["name"], gr["color"], gr["sort_order"]),
                        )
                        ngid = int(cur.lastrowid)
                        dst_grps[gk] = ngid
                        grp_map[int(gr["group_id"])] = ngid
                if "custom_group_items" in src_tables and "custom_group_items" in main_tables:
                    for gir in cur.execute("SELECT group_id, item_key, added_at FROM src_db.custom_group_items").fetchall():
                        tgid = grp_map.get(int(gir["group_id"]))
                        if tgid is not None:
                            cur.execute(
                                "INSERT OR IGNORE INTO main.custom_group_items (group_id, item_key, added_at) VALUES (?, ?, ?)",
                                (tgid, gir["item_key"], gir["added_at"]),
                            )

            # 7. Tables auxiliaires
            for aux_tbl in ("geocode_cache", "activity_history", "corrupted_files"):
                if aux_tbl == "activity_history":
                    # Évite collision d'autoincrement activity_id
                    if "activity_history" in src_tables and "activity_history" in main_tables:
                        m_cols = [r["name"] for r in cur.execute("PRAGMA main.table_info(activity_history)").fetchall() if r["name"] != "activity_id"]
                        s_cols = {r["name"] for r in cur.execute("PRAGMA src_db.table_info(activity_history)").fetchall()}
                        c_cols = [c for c in m_cols if c in s_cols]
                        if c_cols:
                            cs = ", ".join(c_cols)
                            cur.execute(f"INSERT INTO main.activity_history ({cs}) SELECT {cs} FROM src_db.activity_history")
                else:
                    _migrate_simple_table(aux_tbl)

            conn.commit()
            cur.execute("DETACH DATABASE src_db")
            attached = False

            if not fast_merge:
                cur.execute("""
                    SELECT blake3_hash, COUNT(*) as cnt
                    FROM processed_files
                    WHERE is_duplicate = 0 AND is_trashed = 0 AND blake3_hash IS NOT NULL
                    GROUP BY blake3_hash HAVING cnt > 1
                """)
                for r in cur.fetchall():
                    duplicates_detected += (r["cnt"] - 1)
        finally:
            if attached:
                try:
                    conn.execute("DETACH DATABASE src_db")
                except Exception:
                    pass
            conn.close()

    del libs[src_name]
    cfg["active_library"] = dst_name
    save_libraries(cfg)
    _invalidate_all_library_caches()
    STATE.reset_for_library_switch()
    log_library_action(
        "LIBRARY_MERGE",
        "Bibliothèques fusionnées",
        f"« {src_name} » fusionnée dans « {dst_name} »" + (f" ({duplicates_detected} doublon(s) détecté(s))" if duplicates_detected else ""),
    )
    return {
        "status": "merged",
        "active_library": dst_name,
        "fast_merge": fast_merge,
        "duplicates_detected": duplicates_detected
    }


@router.post("/api/import/quick_add")
def api_quick_import(payload: QuickImportPayload):
    clean_paths = [p.strip() for p in payload.paths if p.strip()]
    if not clean_paths:
        raise HTTPException(400, "Aucun fichier ou dossier sélectionné.")

    cfg = load_libraries()
    active_name = cfg.get("active_library")
    libs = cfg.get("libraries", {})

    if active_name and active_name in libs:
        lib = libs[active_name]
        if payload.source_type == "STANDARD_FOLDER":
            return api_import_add_sources(AddImportSourcesPayload(
                source_type="STANDARD_FOLDER",
                source_paths=clean_paths,
                create_album=False,
                album_mode="NONE",
            ))
        lib["source_type"] = payload.source_type
        lib["is_takeout"] = payload.source_type in ("TAKEOUT_FOLDER", "TAKEOUT_ZIPS")
        lib["source_paths"] = list(dict.fromkeys([*lib.get("source_paths", []), *clean_paths]))
        lib.setdefault("options", {})
        lib["options"]["fix_takeout_json_metadata"] = payload.fix_metadata
        lib["options"]["delete_zips_progressively"] = payload.delete_zips
        save_libraries(cfg)
        return start_specific_task("INGEST")
    else:
        default_dest = str((Path(clean_paths[0]).parent / "Phototo_Bibliotheque").resolve())
        register_library(
            name="Ma Bibliothèque",
            source_type=payload.source_type,
            source_paths=clean_paths,
            dest_dir=default_dest,
            options={
                "fix_takeout_json_metadata": payload.fix_metadata,
                "delete_zips_progressively": payload.delete_zips,
                "organize_by_year_month": True
            }
        )

    return start_specific_task("INGEST")


@router.post("/api/import/upload_files")
def api_upload_dropped_files(files: list[UploadFile] = File(...)):
    _, dest_dir = get_active_db_and_dest()
    now_dt = datetime.now()
    drop_dir = dest_dir / now_dt.strftime("%Y") / fusion.MOIS_FR[now_dt.month]
    drop_dir.mkdir(parents=True, exist_ok=True)

    saved_paths = []
    for uf in files:
        if not uf.filename:
            continue
        safe_name = Path(uf.filename).name
        if not safe_name or safe_name in {".", ".."}:
            continue
        if Path(safe_name).suffix.lower() not in MEDIA_IMPORT_EXTS:
            continue
        target = drop_dir / safe_name
        if target.exists():
            stem, suf = Path(safe_name).stem, Path(safe_name).suffix
            idx = 1
            while target.exists():
                target = drop_dir / f"{stem}_{idx}{suf}"
                idx += 1
        with open(target, "wb") as f:
            shutil.copyfileobj(uf.file, f)
        saved_paths.append(str(target))

    if not saved_paths:
        raise HTTPException(400, "Aucun fichier valide reçu.")

    cfg = load_libraries()
    active_name = cfg.get("active_library")
    if active_name and active_name in cfg.get("libraries", {}):
        return api_import_add_sources(AddImportSourcesPayload(
            source_type="STANDARD_FOLDER",
            source_paths=saved_paths,
            create_album=False,
            album_mode="NONE",
        ))

    return api_quick_import(QuickImportPayload(
        source_type="STANDARD_FOLDER",
        paths=saved_paths,
        fix_metadata=False,
        delete_zips=False
    ))


class PreflightImportPayload(BaseModel):
    source_type: str = "STANDARD_FOLDER"
    paths: list[str] = []
    dest_dir: str = ""
    only_pending_zips: bool = False


def _existing_ancestor(path_obj: Path) -> Path:
    """Return the deepest existing ancestor directory for disk usage lookup."""
    cur = path_obj
    try:
        cur = path_obj.resolve()
    except OSError:
        cur = path_obj
    while not cur.exists():
        parent = cur.parent
        if parent == cur:
            break
        cur = parent
    return cur if cur.exists() else Path(".")


def _volume_identity(path_obj: Path) -> tuple[str, int]:
    """Identify the filesystem volume holding `path_obj` cleanly across platforms."""
    anc = _existing_ancestor(path_obj)
    drive = os.path.splitdrive(str(anc))[0].lower()
    try:
        dev = os.stat(anc).st_dev
    except OSError:
        dev = 0
    return (drive, dev)


def _format_bytes_fr(num_bytes: int) -> str:
    """Format byte counts in French (Mo / Go) for preflight messages."""
    gb = num_bytes / (1024 ** 3)
    if gb >= 1.0:
        return f"{gb:.1f} Go"
    mb = max(0.1, num_bytes / (1024 ** 2)) if num_bytes > 0 else 0.0
    return f"{mb:.0f} Mo" if mb >= 10 else f"{mb:.1f} Mo"


def _walk_folder_sizes(folder_path: Path, dest_resolved: Path) -> tuple[int, int, int]:
    """Return (file_count, total_bytes, bytes_to_copy) via fast scandir traversal."""
    file_count = 0
    total_bytes = 0
    copy_bytes = 0
    stack = [folder_path]
    while stack:
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if entry.name not in IGNORED_INTERNAL_DIRS:
                                stack.append(Path(entry.path))
                        elif entry.is_file(follow_symlinks=False):
                            ext = os.path.splitext(entry.name)[1].lower()
                            if ext not in MEDIA_IMPORT_EXTS:
                                continue
                            fsize = entry.stat(follow_symlinks=False).st_size
                            file_count += 1
                            total_bytes += fsize
                            try:
                                Path(entry.path).resolve().relative_to(dest_resolved)
                            except ValueError:
                                copy_bytes += fsize
                    except OSError:
                        continue
        except OSError:
            continue
    return file_count, total_bytes, copy_bytes


def _inspect_disk_preflight(
    source_type: str,
    source_paths: list[str],
    dest_dir: Path,
    buffer_dir: Path | None = None,
    only_pending_zips: bool = False,
    db_path: Path | None = None,
) -> dict:
    """Estimate required vs free disk space on destination and Takeout buffer volumes."""
    clean_sources = [str(p).strip() for p in (source_paths or []) if str(p).strip()]
    dest_resolved = dest_dir.resolve()
    warnings: list[str] = []

    if buffer_dir is None:
        settings = load_settings()
        custom_dir = str(settings.get("takeout_extract_dir", "") or "").strip()
        buffer_dir = (
            (Path(custom_dir) / "temp" / "takeout")
            if custom_dir
            else get_library_tech_dir(dest_dir, "data/temp/takeout")
        )

    dest_anc = _existing_ancestor(dest_dir)
    buf_anc = _existing_ancestor(buffer_dir)
    try:
        dest_free = shutil.disk_usage(dest_anc).free
    except OSError as exc:
        dest_free = 0
        warnings.append(f"Disque de destination inaccessible : {exc}")
    try:
        buffer_free = shutil.disk_usage(buf_anc).free
    except OSError as exc:
        buffer_free = 0
        warnings.append(f"Disque temporaire inaccessible : {exc}")
    same_volume = (_volume_identity(dest_dir) == _volume_identity(buffer_dir))

    file_count = 0
    zip_count = 0
    compressed_bytes = 0
    uncompressed_bytes = 0
    largest_zip_bytes = 0
    already_imported_zips: list[str] = []

    if source_type == "TAKEOUT_ZIPS":
        zips = collect_zip_files(clean_sources)
        done_zips: set[str] = set()
        if db_path and Path(db_path).exists():
            try:
                conn = sqlite3.connect(db_path, timeout=10.0)
                try:
                    cur = conn.cursor()
                    for row in cur.execute("SELECT zip_path FROM extracted_zips WHERE status IN ('EXTRACTED', 'DONE')"):
                        raw_zp = str(row[0] or "")
                        if raw_zp:
                            done_zips.add(os.path.normcase(os.path.normpath(raw_zp)))
                            try:
                                done_zips.add(os.path.normcase(str(Path(raw_zp).resolve())))
                            except OSError:
                                pass
                finally:
                    conn.close()
            except Exception:
                pass

        for zp in zips:
            is_done_zip = False
            try:
                is_done_zip = (
                    os.path.normcase(os.path.normpath(str(zp))) in done_zips
                    or os.path.normcase(str(zp.resolve())) in done_zips
                )
            except OSError:
                pass
            if is_done_zip:
                already_imported_zips.append(zp.name)
                if only_pending_zips:
                    continue
            zip_count += 1
            try:
                compressed_bytes += zp.stat().st_size
                with zipfile.ZipFile(zp, "r") as zf:
                    z_uncomp = 0
                    for info in zf.infolist():
                        if not info.is_dir():
                            file_count += 1
                            z_uncomp += info.file_size
                    uncompressed_bytes += z_uncomp
                    if z_uncomp > largest_zip_bytes:
                        largest_zip_bytes = z_uncomp
            except Exception as zerr:
                warnings.append(f"Archive ZIP illisible ({zp.name}) : {translate_runtime_error(zerr)}")

        # On a shared drive, extracted files in buffer + copied destination coexist briefly before zip cleanup;
        # ~1.15x uncompressed accounts for media destination + SQLite/thumbnails overhead.
        needed_dest = int(uncompressed_bytes * 1.15)
        needed_buffer = int(uncompressed_bytes * 1.05) if uncompressed_bytes > 0 else 0
        effective_dest_needed = (needed_dest + needed_buffer) if same_volume else needed_dest
    else:
        copy_bytes = 0
        for p_str in clean_sources:
            fp = Path(p_str)
            if not fp.exists() or not fp.is_dir():
                warnings.append(f"Dossier introuvable ou inaccessible : {p_str}")
                continue
            fc, tb, cb = _walk_folder_sizes(fp, dest_resolved)
            file_count += fc
            uncompressed_bytes += tb
            copy_bytes += cb
        needed_dest = int(copy_bytes * 1.10) + (max(10 * 1024 * 1024, int(uncompressed_bytes * 0.03)) if file_count > 0 else 0)
        needed_buffer = 0
        effective_dest_needed = needed_dest

    deficit_dest = max(0, effective_dest_needed - dest_free)
    deficit_buffer = max(0, needed_buffer - buffer_free) if not same_volume else 0
    enough = (deficit_dest == 0) and (deficit_buffer == 0)

    if deficit_dest > 0:
        warnings.append(
            f"Espace insuffisant sur le disque de destination ({dest_anc}) : "
            f"{_format_bytes_fr(effective_dest_needed)} requis, "
            f"{_format_bytes_fr(dest_free)} disponible "
            f"(il manque {_format_bytes_fr(deficit_dest)})."
        )
    if deficit_buffer > 0:
        warnings.append(
            f"Espace insuffisant sur le lecteur tampon Takeout ({buf_anc}) : "
            f"{_format_bytes_fr(needed_buffer)} requis pour décompresser l'archive, "
            f"{_format_bytes_fr(buffer_free)} disponible "
            f"(il manque {_format_bytes_fr(deficit_buffer)})."
        )

    return {
        "source_type": source_type,
        "file_count": file_count,
        "zip_count": zip_count,
        "compressed_bytes": compressed_bytes,
        "uncompressed_bytes": uncompressed_bytes,
        "needed_dest_bytes": effective_dest_needed,
        "needed_buffer_bytes": needed_buffer,
        "dest_dir": str(dest_dir),
        "buffer_dir": str(buffer_dir),
        "dest_free_bytes": dest_free,
        "buffer_free_bytes": buffer_free,
        "deficit_dest_bytes": deficit_dest,
        "deficit_buffer_bytes": deficit_buffer,
        "same_volume": same_volume,
        "enough": enough,
        "warnings": warnings,
        "already_imported_zips": already_imported_zips,
    }


@router.post("/api/import/preflight")
def api_import_preflight(payload: PreflightImportPayload):
    clean_paths = [str(p).strip() for p in payload.paths if str(p).strip()]
    if not clean_paths:
        raise HTTPException(400, "Aucune source sélectionnée pour l'analyse.")

    dest_str = (payload.dest_dir or "").strip()
    if dest_str:
        dest_dir = Path(dest_str)
        db_path = None
    else:
        cfg = load_libraries()
        active_name = cfg.get("active_library")
        libs = cfg.get("libraries", {})
        if active_name and active_name in libs:
            db_path, dest_dir = get_active_db_and_dest()
        else:
            first_p = Path(clean_paths[0])
            dest_dir = first_p.parent if first_p.suffix.lower() == ".zip" else first_p
            db_path = None

    return _inspect_disk_preflight(
        source_type=payload.source_type,
        source_paths=clean_paths,
        dest_dir=dest_dir,
        only_pending_zips=payload.only_pending_zips,
        db_path=db_path,
    )


@router.get("/api/import/preflight_active")
def api_import_preflight_active():
    cfg = load_libraries()
    active_name = cfg.get("active_library")
    libs = cfg.get("libraries", {})
    if not active_name or active_name not in libs:
        return {"enough": True, "warnings": [], "file_count": 0, "zip_count": 0}
    lib = libs[active_name]
    db_path, dest_dir = get_active_db_and_dest()
    return _inspect_disk_preflight(
        source_type=lib.get("source_type", "STANDARD_FOLDER"),
        source_paths=lib.get("source_paths", []),
        dest_dir=dest_dir,
        only_pending_zips=True,
        db_path=db_path,
    )
