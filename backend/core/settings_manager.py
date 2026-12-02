import copy
import os
import json
import shutil
import ctypes
import platform
import subprocess
import threading
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT_DIR = Path(__file__).resolve().parents[2]
CONFIG_DIR = ROOT_DIR / "config"
SETTINGS_FILE = CONFIG_DIR / "app_settings.json"
LEGACY_SETTINGS_FILE = ROOT_DIR / "app_settings.json"

DEFAULT_SETTINGS = {
    "scanned_folders": [],
    "takeout_extract_dir": "",
    "takeout_default_architecture": "KEEP_ORIGINAL",
    "takeout_default_album_copy_mode": "ALBUMS_ONLY",  # "ALBUMS_ONLY" | "YEAR_ONLY" | "BOTH"
    "takeout_default_fix_metadata": True,
    "takeout_auto_merge_duplicates": True,
    "takeout_default_delete_zips": False,
    "takeout_timezone_mode": "GPS_OR_SETTINGS",  # "GPS_OR_SETTINGS" | "SETTINGS_ONLY" | "UTC"
    "takeout_use_gps_timezone": True,
    "timezone": "Europe/Paris",
    "language": "fr",
    "home_country": "France",
    "online_map_enabled": False,
    "online_translate_enabled": False,
    "online_updates_enabled": False,
    "gpu_mode": "auto",  # "auto", "cuda" (NVIDIA), "directml"/"amd" (AMD Radeon), "intel"/"cpu"
    "performance_profile": "balanced",  # "eco", "balanced", "max"
    "ocr_engine": "paddleocr",  # "rapidocr", "easyocr", "paddleocr"
    "faces_model": "buffalo_l",  # "buffalo_s", "buffalo_l", "antelopev2"
    "clip_model": "vit-b-32",    # "vit-b-32", "vit-b-16", "vit-l-14"
    "ui_blur": True,
    "ui_style": "cristal",       # "cristal" | "glass" | "solid"
    "ui_lightbox_style": "studio", # "studio" | "classic"
    "ui_oled": False,
    "ui_no_shadows": False,
    "ui_accent": "default",
    "ui_accent_custom": "#6366f1",
    "ui_fav_match_accent": False,
    "ui_tile_radius": "rounded", # "rounded" | "soft" | "square"
    "ui_grid_gap": "normal",     # "tight" | "normal" | "airy"
    "ui_reduce_motion": False
}

FACES_MODEL_SPECS = {
    "buffalo_s": {
        "id": "buffalo_s",
        "label": "buffalo_s (Léger)",
        "description": "Détection et reconnaissance rapides, adapté aux PC modestes ou CPU.",
    },
    "buffalo_l": {
        "id": "buffalo_l",
        "label": "buffalo_l (Équilibré)",
        "description": "Excellent compromis vitesse/précision avec ONNX Runtime.",
    },
    "antelopev2": {
        "id": "antelopev2",
        "label": "antelopev2 (Précision)",
        "description": "Modèle haute précision pour visages difficiles, idéal sur GPU.",
    },
}

CLIP_MODEL_SPECS = {
    "vit-b-32": {
        "id": "vit-b-32",
        "label": "ViT-B-32 (Rapide & FR)",
        "description": "512 dims, rapide et optimisé multilingue (français inclus).",
        "vision_model": "clip-ViT-B-32",
        "text_model": "sentence-transformers/clip-ViT-B-32-multilingual-v1",
        "cache_tokens": ["clip-vit-b-32"],
    },
    "vit-b-16": {
        "id": "vit-b-16",
        "label": "ViT-B-16 (Équilibré)",
        "description": "Patchs plus fins (16px) pour mieux reconnaître les petits objets.",
        "vision_model": "clip-ViT-B-16",
        "text_model": "clip-ViT-B-16",
        "cache_tokens": ["clip-vit-b-16"],
    },
    "vit-l-14": {
        "id": "vit-l-14",
        "label": "ViT-L-14 (Haute Précision)",
        "description": "768 dims, précision maximale sur scènes complexes (recommandé GPU 8+ Go).",
        "vision_model": "clip-ViT-L-14",
        "text_model": "clip-ViT-L-14",
        "cache_tokens": ["clip-vit-l-14"],
    },
}

_HARDWARE_CACHE: dict | None = None
_HARDWARE_LOCK = threading.Lock()
_SETTINGS_LOCK = threading.RLock()
_SETTINGS_CACHE: tuple[tuple[str, int, int], dict] | None = None


def _atomic_write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f".{path.name}.{threading.get_ident()}.tmp")
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=4, ensure_ascii=False)
        os.replace(str(tmp_path), str(path))
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _ensure_settings_file() -> Path:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    if LEGACY_SETTINGS_FILE.exists():
        try:
            if not SETTINGS_FILE.exists():
                shutil.copy2(str(LEGACY_SETTINGS_FILE), str(SETTINGS_FILE))
            LEGACY_SETTINGS_FILE.unlink(missing_ok=True)
        except OSError:
            pass
    return SETTINGS_FILE


def load_settings() -> dict:
    global _SETTINGS_CACHE
    with _SETTINGS_LOCK:
        cfg_path = _ensure_settings_file()
        if cfg_path.exists():
            try:
                st = cfg_path.stat()
                sig = (os.path.normcase(os.path.abspath(str(cfg_path))), int(st.st_mtime_ns), int(st.st_size))
                if _SETTINGS_CACHE is not None and _SETTINGS_CACHE[0] == sig:
                    return copy.deepcopy(_SETTINGS_CACHE[1])
                with open(cfg_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict):
                    merged = {**copy.deepcopy(DEFAULT_SETTINGS), **data}
                    _SETTINGS_CACHE = (sig, copy.deepcopy(merged))
                    return merged
            except Exception:
                _SETTINGS_CACHE = None
                try:
                    bak = cfg_path.with_name(f"{cfg_path.name}.corrupt.bak")
                    if cfg_path.stat().st_size > 0 and not bak.exists():
                        shutil.copy2(str(cfg_path), str(bak))
                except OSError:
                    pass
    return copy.deepcopy(DEFAULT_SETTINGS)


def save_settings(new_settings: dict) -> dict:
    global _SETTINGS_CACHE
    with _SETTINGS_LOCK:
        cfg_path = _ensure_settings_file()
        current = copy.deepcopy(DEFAULT_SETTINGS)
        if cfg_path.exists():
            try:
                with open(cfg_path, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    current.update(raw)
            except Exception:
                try:
                    bak = cfg_path.with_name(f"{cfg_path.name}.corrupt.bak")
                    if cfg_path.stat().st_size > 0:
                        shutil.copy2(str(cfg_path), str(bak))
                except OSError:
                    pass
        current.update(new_settings)
        _atomic_write_json(cfg_path, current)
        _SETTINGS_CACHE = None
        return current


def get_configured_timezone() -> ZoneInfo:
    tz_name = load_settings().get("timezone", "Europe/Paris")
    try:
        return ZoneInfo(tz_name)
    except Exception:
        return ZoneInfo("Europe/Paris")


def is_online_map_enabled() -> bool:
    """Indique si l'option en ligne carte/Nominatim (OSM) est explicitement activée."""
    return bool(load_settings().get("online_map_enabled", False))


def is_online_translate_enabled() -> bool:
    """Indique si la traduction en ligne de secours est explicitement activée."""
    return bool(load_settings().get("online_translate_enabled", False))


def is_online_updates_enabled() -> bool:
    """Indique si les téléchargements et recherches de mises à jour en ligne sont activés."""
    return bool(load_settings().get("online_updates_enabled", False))


def is_offline_mode() -> bool:
    """Phototo est 100 % hors-ligne par défaut ; retourne True si aucune option réseau n'est activée."""
    return not (is_online_map_enabled() or is_online_translate_enabled() or is_online_updates_enabled())


def apply_gpu_environment(gpu_mode: str):
    if gpu_mode == "cpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
    else:
        os.environ.pop("CUDA_VISIBLE_DEVICES", None)


def _detect_ram_gb() -> float:
    try:
        import psutil
        return round(psutil.virtual_memory().total / (1024 ** 3), 1)
    except Exception:
        pass
    if os.name == "nt":
        try:
            class _MEMSTAT(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            stat = _MEMSTAT()
            stat.dwLength = ctypes.sizeof(_MEMSTAT)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return round(stat.ullTotalPhys / (1024 ** 3), 1)
        except Exception:
            pass
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    return round(kb / (1024 ** 2), 1)
    except Exception:
        pass
    return 0.0


def _detect_windows_gpus() -> list[dict]:
    if os.name != "nt":
        return []
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress"],
            capture_output=True, text=True, timeout=3
        )
        if proc.returncode == 0 and proc.stdout.strip():
            data = json.loads(proc.stdout.strip())
            if isinstance(data, dict):
                data = [data]
            gpus = []
            for item in data:
                name = str(item.get("Name") or "").strip()
                if not name:
                    continue
                ram_bytes = item.get("AdapterRAM") or 0
                vram_gb = round(float(ram_bytes) / (1024 ** 3), 1) if ram_bytes else 0.0
                gpus.append({"name": name, "vram_gb": vram_gb})
            return gpus
    except Exception:
        pass
    return []


def detect_system_hardware(refresh: bool = False) -> dict:
    global _HARDWARE_CACHE
    with _HARDWARE_LOCK:
        if _HARDWARE_CACHE is not None and not refresh:
            cached = dict(_HARDWARE_CACHE)
            cached["onnx_providers"] = list(cached.get("onnx_providers") or [])
            return cached

    cpu_cores = os.cpu_count() or 1
    cpu_name = (platform.processor() or platform.machine() or "CPU").strip()
    ram_gb = _detect_ram_gb()

    torch_cuda = False
    torch_device_name = ""
    torch_vram_gb = 0.0
    try:
        import torch
        torch_cuda = bool(torch.cuda.is_available())
        if torch_cuda:
            torch_device_name = str(torch.cuda.get_device_name(0) or "")
            props = torch.cuda.get_device_properties(0)
            torch_vram_gb = round(props.total_memory / (1024 ** 3), 1)
    except Exception:
        pass

    onnx_providers: list[str] = []
    try:
        import onnxruntime as ort
        onnx_providers = list(ort.get_available_providers())
    except Exception:
        pass

    smi_gpus: list[dict] = []
    driver_version = ""
    try:
        smi = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=2
        )
        if smi.returncode == 0 and smi.stdout.strip():
            for line in smi.stdout.strip().splitlines():
                parts = [p.strip() for p in line.split(",")]
                if parts and parts[0]:
                    vram = round(float(parts[1]) / 1024.0, 1) if len(parts) > 1 and parts[1].replace(".", "", 1).isdigit() else 0.0
                    if len(parts) > 2 and parts[2] and not driver_version:
                        driver_version = parts[2]
                    smi_gpus.append({"name": parts[0], "vram_gb": vram})
    except Exception:
        pass

    win_gpus = smi_gpus or _detect_windows_gpus()
    gpu_name = torch_device_name or (win_gpus[0]["name"] if win_gpus else "Aucun GPU dédié détecté")
    # Prefer discrete GPU if multiple adapters exist on Windows
    for g in win_gpus:
        low = g["name"].lower()
        if any(k in low for k in ("nvidia", "geforce", "rtx", "gtx", "quadro", "radeon", "rx ", "arc ")):
            gpu_name = g["name"]
            if not torch_vram_gb and g.get("vram_gb"):
                torch_vram_gb = g["vram_gb"]
            break

    low_gpu = gpu_name.lower()
    if any(k in low_gpu for k in ("nvidia", "geforce", "rtx", "gtx", "quadro", "tesla")):
        gpu_vendor = "nvidia"
    elif any(k in low_gpu for k in ("amd", "radeon")):
        gpu_vendor = "amd"
    elif "intel" in low_gpu:
        gpu_vendor = "intel"
    else:
        gpu_vendor = "none"

    has_onnx_cuda = "CUDAExecutionProvider" in onnx_providers
    has_onnx_dml = "DmlExecutionProvider" in onnx_providers
    has_onnx_rocm = "ROCMExecutionProvider" in onnx_providers
    has_onnx_openvino = "OpenVINOExecutionProvider" in onnx_providers

    if torch_cuda or has_onnx_cuda:
        recommended_mode = "cuda"
        accel_label = "NVIDIA CUDA"
    elif (gpu_vendor == "amd" and (has_onnx_dml or has_onnx_rocm)) or has_onnx_dml:
        recommended_mode = "directml"
        accel_label = "DirectML / AMD"
    elif gpu_vendor == "intel" and has_onnx_openvino:
        recommended_mode = "intel"
        accel_label = "Intel OpenVINO"
    else:
        recommended_mode = "cpu"
        accel_label = "CPU"

    tuning = compute_adaptive_tuning(
        cpu_cores=cpu_cores,
        ram_gb=ram_gb,
        mode=recommended_mode,
        vram_gb=torch_vram_gb,
        torch_cuda=torch_cuda,
    )
    recommended_workers = int(tuning["recommended_workers"])

    if recommended_mode in ("cuda", "directml") and cpu_cores >= 8 and ram_gb >= 16:
        power_tier = "Élevée"
    elif cpu_cores >= 4 and ram_gb >= 8:
        power_tier = "Moyenne"
    else:
        power_tier = "Standard"

    cuda_index = "cu128"
    if driver_version:
        try:
            drv_major = float(driver_version.split(".")[0])
            if drv_major >= 570:
                cuda_index = "cu128"
            elif drv_major >= 550:
                cuda_index = "cu124"
            elif drv_major >= 530:
                cuda_index = "cu121"
            else:
                cuda_index = "cu118"
        except Exception:
            cuda_index = "cu128"

    info = {
        "os": f"{platform.system()} {platform.release()}",
        "cpu_name": cpu_name,
        "cpu_cores": cpu_cores,
        "ram_total_gb": ram_gb,
        "gpu_name": gpu_name,
        "gpu_vendor": gpu_vendor,
        "vram_gb": torch_vram_gb,
        "driver_version": driver_version,
        "cuda_index": cuda_index if gpu_vendor == "nvidia" else "",
        "torch_cuda_available": torch_cuda,
        "onnx_providers": onnx_providers,
        "recommended_mode": recommended_mode,
        "accel_label": accel_label,
        "recommended_workers": recommended_workers,
        "power_tier": power_tier,
        "tuning": tuning,
    }
    with _HARDWARE_LOCK:
        _HARDWARE_CACHE = dict(info)
        _HARDWARE_CACHE["onnx_providers"] = list(onnx_providers)
        _HARDWARE_CACHE["tuning"] = dict(tuning)
    return info


def compute_adaptive_tuning(
    cpu_cores: int | None = None,
    ram_gb: float | None = None,
    mode: str = "cpu",
    vram_gb: float = 0.0,
    torch_cuda: bool = False,
    performance_profile: str = "balanced",
) -> dict:
    """Calcule dynamiquement les paramètres de concurrence, buffers I/O, SQLite et lots IA selon l'appareil."""
    cpu = max(1, int(cpu_cores or os.cpu_count() or 1))
    ram = float(ram_gb if ram_gb is not None else _detect_ram_gb())
    if ram <= 0:
        ram = 8.0
    vram = max(0.0, float(vram_gb or 0.0))
    eff_mode = str(mode or "cpu").lower()

    ram_cap = max(2, int(ram // 2))
    recommended_workers = max(1, min(max(1, cpu - 1), ram_cap, 14))

    if ram >= 24.0 and cpu >= 12:
        io_workers = min(12, max(4, cpu // 2))
        hash_workers = min(16, max(4, cpu - 2))
        zip_workers = min(6, max(4, cpu // 3))
        zip_buffer_bytes = 4 * 1024 * 1024
        thumb_workers = min(8, max(4, cpu // 2))
        phash_workers = min(12, max(4, cpu // 2))
        db_batch_size = 300
        sqlite_cache_kb = 131072
        sqlite_mmap_bytes = 268435456
        faces_chunk_size = 60
        ocr_chunk_size = 80
    elif ram >= 12.0 and cpu >= 4:
        io_workers = min(8, max(2, cpu // 2))
        hash_workers = min(8, max(2, cpu - 2))
        zip_workers = min(4, cpu)
        zip_buffer_bytes = 2 * 1024 * 1024
        thumb_workers = min(6, max(2, cpu // 2))
        phash_workers = min(6, max(2, cpu // 2))
        db_batch_size = 200
        sqlite_cache_kb = 65536
        sqlite_mmap_bytes = 134217728
        faces_chunk_size = 40
        ocr_chunk_size = 50
    else:
        io_workers = min(4, max(2, cpu // 2))
        hash_workers = min(4, max(1, cpu // 2))
        zip_workers = min(2, cpu)
        zip_buffer_bytes = 512 * 1024
        thumb_workers = min(3, max(1, cpu // 2))
        phash_workers = min(3, max(1, cpu // 2))
        db_batch_size = 100
        sqlite_cache_kb = 32768
        sqlite_mmap_bytes = 67108864
        faces_chunk_size = 20
        ocr_chunk_size = 30

    is_cuda = (eff_mode == "cuda") and bool(torch_cuda)
    if is_cuda:
        if vram >= 10.0 and ram >= 24.0:
            clip_chunk_size = 128
            clip_encode_batch = 192
        elif vram >= 6.0:
            clip_chunk_size = 64
            clip_encode_batch = 128
        else:
            clip_chunk_size = 32
            clip_encode_batch = 64
    elif ram >= 24.0 and cpu >= 8:
        clip_chunk_size = 48
        clip_encode_batch = 48
    else:
        clip_chunk_size = 24
        clip_encode_batch = 32

    prof = str(performance_profile or "balanced").strip().lower()
    if prof not in ("eco", "balanced", "max"):
        prof = "balanced"
    if prof == "eco":
        recommended_workers = max(1, round(recommended_workers * 0.4))
        io_workers = max(1, min(4, round(io_workers * 0.45)))
        hash_workers = max(1, min(4, round(hash_workers * 0.45)))
        zip_workers = max(1, min(2, round(zip_workers * 0.5)))
        thumb_workers = max(1, min(4, round(thumb_workers * 0.45)))
        phash_workers = max(1, min(2, round(phash_workers * 0.5)))
        faces_chunk_size = max(8, faces_chunk_size // 2)
        ocr_chunk_size = max(10, ocr_chunk_size // 2)
        clip_chunk_size = max(12, clip_chunk_size // 2)
        clip_encode_batch = max(16, clip_encode_batch // 2)
    elif prof == "max":
        recommended_workers = max(recommended_workers, min(cpu, 20))
        io_workers = max(io_workers, min(cpu, 16))
        hash_workers = max(hash_workers, min(cpu, 16))
        zip_workers = max(zip_workers, min(max(2, cpu // 2), 8))
        thumb_workers = max(thumb_workers, min(cpu, 12))
        phash_workers = max(phash_workers, min(max(2, cpu // 2), 8))
        faces_chunk_size = min(96, int(faces_chunk_size * 1.5))
        ocr_chunk_size = min(96, int(ocr_chunk_size * 1.5))
        clip_chunk_size = min(192, int(clip_chunk_size * 1.5))
        clip_encode_batch = min(256, int(clip_encode_batch * 1.5))

    return {
        "performance_profile": prof,
        "recommended_workers": recommended_workers,
        "io_workers": max(1, io_workers),
        "hash_workers": max(1, hash_workers),
        "zip_workers": max(1, zip_workers),
        "zip_buffer_bytes": zip_buffer_bytes,
        "thumb_workers": max(1, thumb_workers),
        "phash_workers": max(1, phash_workers),
        "db_batch_size": db_batch_size,
        "sqlite_cache_kb": sqlite_cache_kb,
        "sqlite_mmap_bytes": sqlite_mmap_bytes,
        "faces_chunk_size": faces_chunk_size,
        "ocr_chunk_size": ocr_chunk_size,
        "clip_chunk_size": clip_chunk_size,
        "clip_encode_batch": clip_encode_batch,
    }


def get_adaptive_tuning() -> dict:
    """Retourne les réglages adaptatifs CPU/RAM (lecture rapide sans appel GPU externe)."""
    perf = str(load_settings().get("performance_profile", "balanced") or "balanced").strip().lower()
    with _HARDWARE_LOCK:
        cached = dict(_HARDWARE_CACHE) if _HARDWARE_CACHE is not None else None
    if cached and isinstance(cached.get("tuning"), dict) and cached["tuning"].get("performance_profile") == perf:
        return dict(cached["tuning"])
    return compute_adaptive_tuning(cpu_cores=os.cpu_count() or 1, ram_gb=_detect_ram_gb(), performance_profile=perf)


def get_hardware_runtime_config() -> dict:
    cfg = load_settings()
    requested_mode = cfg.get("gpu_mode", "auto").lower()
    perf = str(cfg.get("performance_profile", "balanced") or "balanced").strip().lower()
    hw_info = detect_system_hardware()
    mode = hw_info["recommended_mode"] if requested_mode == "auto" else requested_mode
    apply_gpu_environment(mode)
    tuning = compute_adaptive_tuning(
        cpu_cores=hw_info.get("cpu_cores"),
        ram_gb=hw_info.get("ram_total_gb"),
        mode=mode,
        vram_gb=hw_info.get("vram_gb", 0.0),
        torch_cuda=bool(hw_info.get("torch_cuda_available")),
        performance_profile=perf,
    )

    if mode == "cpu":
        return {
            "mode": "cpu",
            "requested_mode": requested_mode,
            "recommended_workers": tuning["recommended_workers"],
            "tuning": tuning,
            "onnx_providers": ["CPUExecutionProvider"],
            "onnx_ctx_id": -1,
            "paddle_use_gpu": False,
            "paddle_enable_mkldnn": True,
            "torch_device": "cpu"
        }

    if mode == "cuda":
        return {
            "mode": "cuda",
            "requested_mode": requested_mode,
            "recommended_workers": tuning["recommended_workers"],
            "tuning": tuning,
            "onnx_providers": ["CUDAExecutionProvider", "CPUExecutionProvider"],
            "onnx_ctx_id": 0,
            "paddle_use_gpu": bool(hw_info["torch_cuda_available"]),
            "paddle_enable_mkldnn": not bool(hw_info["torch_cuda_available"]),
            "torch_device": "cuda" if hw_info["torch_cuda_available"] else "cpu"
        }

    if mode in ("amd", "directml"):
        return {
            "mode": mode,
            "requested_mode": requested_mode,
            "recommended_workers": tuning["recommended_workers"],
            "tuning": tuning,
            "onnx_providers": ["ROCMExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"],
            "onnx_ctx_id": 0,
            "paddle_use_gpu": False,
            "paddle_enable_mkldnn": True,
            "torch_device": "cpu"
        }

    if mode == "intel":
        return {
            "mode": "intel",
            "requested_mode": requested_mode,
            "recommended_workers": tuning["recommended_workers"],
            "tuning": tuning,
            "onnx_providers": ["OpenVINOExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"],
            "onnx_ctx_id": 0,
            "paddle_use_gpu": False,
            "paddle_enable_mkldnn": True,
            "torch_device": "xpu"
        }

    return {
        "mode": "cpu",
        "requested_mode": requested_mode,
        "recommended_workers": tuning["recommended_workers"],
        "tuning": tuning,
        "onnx_providers": ["CPUExecutionProvider"],
        "onnx_ctx_id": -1,
        "paddle_use_gpu": False,
        "paddle_enable_mkldnn": True,
        "torch_device": "cpu"
    }


def get_ort_providers() -> list[str]:
    """Retourne les fournisseurs ONNX Runtime disponibles par ordre de priorité GPU -> CPU."""
    try:
        import onnxruntime as ort
        avail = ort.get_available_providers()
        preferred = [p for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider") if p in avail]
        return preferred or avail
    except Exception:
        return ["CPUExecutionProvider"]