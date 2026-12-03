import copy
import os
import sys
import json
import shutil
import subprocess
import threading
from pathlib import Path
from datetime import datetime
from settings_manager import load_settings, _atomic_write_json

ROOT_DIR = Path(__file__).resolve().parents[2]
CONFIG_DIR = ROOT_DIR / "config"
CONFIG_FILE = CONFIG_DIR / "libraries_config.json"
LEGACY_CONFIG_FILE = ROOT_DIR / "libraries_config.json"
_LIBRARIES_LOCK = threading.RLock()
_LIBRARIES_CACHE: tuple[tuple[str, int, int], dict] | None = None
_ALLOWED_DIALOG_MODES = {"folder", "zips", "audio", "images", "videos", "media", "create_folder"}


def _ensure_config_file() -> Path:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    if LEGACY_CONFIG_FILE.exists():
        try:
            legacy_data = json.loads(LEGACY_CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            legacy_data = {}

        try:
            if not CONFIG_FILE.exists():
                shutil.copy2(str(LEGACY_CONFIG_FILE), str(CONFIG_FILE))
            else:
                try:
                    current_data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
                except Exception:
                    current_data = {}
                if legacy_data.get("libraries") and not current_data.get("libraries"):
                    shutil.copy2(str(LEGACY_CONFIG_FILE), str(CONFIG_FILE))
            LEGACY_CONFIG_FILE.unlink(missing_ok=True)
        except OSError:
            pass
    return CONFIG_FILE


def open_native_dialog(mode: str = "folder") -> list[str]:
    safe_mode = mode if mode in _ALLOWED_DIALOG_MODES else "folder"
    script = """
import sys
import tkinter as tk
from tkinter import filedialog
from pathlib import Path
import json
mode = sys.argv[1] if len(sys.argv) > 1 else "folder"
root = tk.Tk()
root.withdraw()
root.attributes('-topmost', True)
if mode == "zips":
    res = filedialog.askopenfilenames(
        title="Sélectionnez vos archives Google Takeout (.zip)",
        filetypes=[("Archives ZIP", "*.zip"), ("Tous les fichiers", "*.*")]
    )
    print(json.dumps(list(res)))
elif mode == "audio":
    res = filedialog.askopenfilename(
        title="Choisir un fichier audio",
        filetypes=[("Fichiers Audio", "*.mp3 *.wav *.m4a *.aac *.flac *.ogg"), ("Tous", "*.*")]
    )
    print(json.dumps([res] if res else []))
elif mode == "images":
    res = filedialog.askopenfilenames(
        title="Ajouter une ou plusieurs images",
        filetypes=[("Images", "*.jpg *.jpeg *.png *.webp *.bmp *.gif"), ("Tous", "*.*")]
    )
    print(json.dumps(list(res)))
elif mode == "videos":
    res = filedialog.askopenfilenames(
        title="Ajouter des clips vidéo",
        filetypes=[("Vidéos", "*.mp4 *.mov *.mkv *.avi *.webm *.m4v"), ("Tous", "*.*")]
    )
    print(json.dumps(list(res)))
elif mode == "media":
    res = filedialog.askopenfilenames(
        title="Ajouter des fichiers média",
        filetypes=[("Médias", "*.jpg *.jpeg *.png *.webp *.gif *.mp4 *.mov *.mkv *.avi *.webm *.mp3 *.wav *.m4a *.aac"), ("Tous", "*.*")]
    )
    print(json.dumps(list(res)))
elif mode == "create_folder":
    res = filedialog.asksaveasfilename(
        title="Choisissez l'emplacement et tapez le nom du nouveau dossier",
        initialfile="Nouvelle_Bibliotheque"
    )
    if res:
        p = Path(res)
        if not p.is_file():
            p.mkdir(parents=True, exist_ok=True)
            print(json.dumps([str(p)]))
        else:
            print(json.dumps([]))
    else:
        print(json.dumps([]))
else:
    res = filedialog.askdirectory(title="Sélectionnez le dossier", mustexist=False)
    if res:
        p = Path(res)
        p.mkdir(parents=True, exist_ok=True)
        print(json.dumps([str(p)]))
    else:
        print(json.dumps([]))
root.destroy()
"""
    try:
        out = subprocess.check_output([sys.executable, "-c", script, safe_mode], text=True, timeout=180)
        return json.loads(out.strip())
    except Exception:
        return []


def _split_library_sources_and_takeout(
    source_paths: list[str] | None,
    takeout_archives: list[str] | None = None,
    dest_dir: str = "",
) -> tuple[list[str], list[str]]:
    """Separate real folder sources from .zip Takeout archives."""
    folders: list[str] = []
    archives: list[str] = []
    for raw in [*(source_paths or []), *(takeout_archives or [])]:
        s = str(raw or "").strip()
        if not s:
            continue
        if s.lower().endswith(".zip"):
            if s not in archives:
                archives.append(s)
        else:
            if s not in folders:
                folders.append(s)
    if not folders and str(dest_dir or "").strip():
        folders.append(str(dest_dir).strip())
    return folders, archives


def load_libraries() -> dict:
    global _LIBRARIES_CACHE
    with _LIBRARIES_LOCK:
        cfg_path = _ensure_config_file()
        if cfg_path.exists():
            try:
                st = cfg_path.stat()
                sig = (os.path.normcase(os.path.abspath(str(cfg_path))), int(st.st_mtime_ns), int(st.st_size))
                if _LIBRARIES_CACHE is not None and _LIBRARIES_CACHE[0] == sig:
                    return copy.deepcopy(_LIBRARIES_CACHE[1])
                with open(cfg_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict):
                    data.setdefault("active_library", None)
                    if not isinstance(data.get("libraries"), dict):
                        data["libraries"] = {}
                    for _lib_val in data["libraries"].values():
                        if isinstance(_lib_val, dict):
                            f_paths, z_paths = _split_library_sources_and_takeout(
                                _lib_val.get("source_paths"),
                                _lib_val.get("takeout_archives"),
                                _lib_val.get("dest_dir", ""),
                            )
                            _lib_val["source_paths"] = f_paths
                            _lib_val["takeout_archives"] = z_paths
                    _LIBRARIES_CACHE = (sig, copy.deepcopy(data))
                    return data
            except Exception:
                _LIBRARIES_CACHE = None
                try:
                    bak = cfg_path.with_name(f"{cfg_path.name}.corrupt.bak")
                    if cfg_path.stat().st_size > 0 and not bak.exists():
                        shutil.copy2(str(cfg_path), str(bak))
                except OSError:
                    pass
    return {"active_library": None, "libraries": {}}


def save_libraries(data: dict):
    global _LIBRARIES_CACHE
    with _LIBRARIES_LOCK:
        cfg_path = _ensure_config_file()
        _atomic_write_json(cfg_path, data)
        _LIBRARIES_CACHE = None


TECH_DIR_NAME = "Phototo"


def get_library_tech_dir(dest_dir: Path, subdir: str | None = None) -> Path:
    """Return Phototo's technical subfolder inside a library destination."""
    base = dest_dir / TECH_DIR_NAME
    return (base / subdir) if subdir else base


def resolve_takeout_architecture_flags(options: dict) -> tuple[bool, bool]:
    arch = str(options.get("takeout_architecture") or "").strip().upper()
    if arch == "GOOGLE_ALBUM":
        return (True, True)
    if arch == "NONE":
        return (False, False)
    if arch == "KEEP_ORIGINAL":
        return (True, False)
    return (
        bool(options.get("takeout_keep_structure", True)),
        bool(options.get("takeout_wrap_google_album", False)),
    )


def resolve_takeout_album_copy_mode(options: dict) -> str:
    mode = str(options.get("takeout_album_copy_mode") or "").strip().upper()
    if mode in ("ALBUMS_ONLY", "YEAR_ONLY", "BOTH"):
        return mode
    return "ALBUMS_ONLY"


def register_library(name: str, source_type: str, source_paths: list[str], dest_dir: str, options: dict) -> dict:
    cfg = load_libraries()
    dest_path = Path(dest_dir)
    dest_path.mkdir(parents=True, exist_ok=True)
    tech_dir = get_library_tech_dir(dest_path)
    tech_dir.mkdir(parents=True, exist_ok=True)
    data_dir = get_library_tech_dir(dest_path, "data")
    data_dir.mkdir(parents=True, exist_ok=True)

    safe_slug = "".join(c if c.isalnum() else "_" for c in name.lower()).strip("_") or "default"
    existing_libs = cfg.get("libraries") or {}
    existing_dbs = {
        os.path.normcase(os.path.abspath(str(v.get("db_path", ""))))
        for k, v in existing_libs.items()
        if k != name and v.get("db_path")
    }
    cand_slug = safe_slug
    suffix_idx = 2
    while os.path.normcase(os.path.abspath(str(data_dir / f"library_{cand_slug}.db"))) in existing_dbs:
        cand_slug = f"{safe_slug}_{suffix_idx}"
        suffix_idx += 1
    db_path = str(data_dir / f"library_{cand_slug}.db")
    is_takeout = source_type in ("TAKEOUT_FOLDER", "TAKEOUT_ZIPS")
    keep_struct, wrap_google = resolve_takeout_architecture_flags(options)
    album_copy_mode = resolve_takeout_album_copy_mode(options)

    clean_folders, clean_archives = _split_library_sources_and_takeout(source_paths, None, str(dest_path))

    lib_entry = {
        "name": name,
        "source_type": source_type,
        "is_takeout": is_takeout,
        "source_paths": clean_folders,
        "takeout_archives": clean_archives,
        "dest_dir": str(dest_path),
        "db_path": db_path,
        "created_at": datetime.now().isoformat(),
        "options": {
            "fix_takeout_json_metadata": options.get("fix_takeout_json_metadata", True) if is_takeout else False,
            "delete_zips_progressively": options.get("delete_zips_progressively", False) if source_type == "TAKEOUT_ZIPS" else False,
            "takeout_keep_structure": keep_struct if is_takeout else True,
            "takeout_wrap_google_album": wrap_google if is_takeout else False,
            "takeout_album_copy_mode": album_copy_mode if is_takeout else "ALBUMS_ONLY",
            "organize_by_year_month": options.get("organize_by_year_month", True),
            "run_deduplication": options.get("run_deduplication", True),
            "run_faces_ai": options.get("run_faces_ai", True),
            "run_ocr": options.get("run_ocr", True),
            "run_similarity": options.get("run_similarity", True),
            "run_semantic_clip": options.get("run_semantic_clip", True)
        }
    }

    cfg["libraries"][name] = lib_entry
    cfg["active_library"] = name
    save_libraries(cfg)
    return lib_entry


def collect_zip_files(source_paths: list[str]) -> list[Path]:
    zips = []
    for p_str in source_paths:
        p = Path(p_str)
        if p.is_file() and p.suffix.lower() == ".zip":
            zips.append(p)
        elif p.is_dir():
            zips.extend(sorted(p.glob("*.zip")))
    return sorted(set(zips))


def get_takeout_buffer_dir(default_dest_dir: Path) -> Path:
    settings = load_settings()
    custom_dir = settings.get("takeout_extract_dir", "").strip()
    buffer_path = (
        (Path(custom_dir) / "temp" / "takeout")
        if custom_dir
        else get_library_tech_dir(default_dest_dir, "data/temp/takeout")
    )
    buffer_path.mkdir(parents=True, exist_ok=True)
    return buffer_path


def get_library_icons_dir() -> Path:
    icons_dir = CONFIG_FILE.parent / "library_icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    return icons_dir