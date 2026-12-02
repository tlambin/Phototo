import atexit
import io
import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "quiet")
os.environ.setdefault("OPENCV_LOG_LEVEL", "SILENT")
import cv2
try:
    cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_SILENT)
except Exception:
    pass
import numpy as np
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 250_000_000

_SHARED_ET_LOCK = threading.Lock()
_SHARED_ET_HELPER = None


def _shutdown_shared_exiftool() -> None:
    global _SHARED_ET_HELPER
    with _SHARED_ET_LOCK:
        if _SHARED_ET_HELPER is not None:
            try:
                _SHARED_ET_HELPER.terminate()
            except Exception:
                pass
            _SHARED_ET_HELPER = None


atexit.register(_shutdown_shared_exiftool)


def _probe_with_shared_exiftool(file_path: Path) -> list[dict] | None:
    """Réutilise un processus ExifToolHelper persistant protégé par verrou."""
    global _SHARED_ET_HELPER
    import exiftool
    with _SHARED_ET_LOCK:
        for attempt in range(2):
            try:
                if _SHARED_ET_HELPER is None or not getattr(_SHARED_ET_HELPER, "running", False):
                    if _SHARED_ET_HELPER is not None:
                        try:
                            _SHARED_ET_HELPER.terminate()
                        except Exception:
                            pass
                    _SHARED_ET_HELPER = exiftool.ExifToolHelper(
                        common_args=["-G", "-n", "-charset", "filename=utf8"],
                        encoding="utf-8",
                    )
                return _SHARED_ET_HELPER.get_metadata(str(file_path))
            except Exception:
                try:
                    if _SHARED_ET_HELPER is not None:
                        _SHARED_ET_HELPER.terminate()
                except Exception:
                    pass
                _SHARED_ET_HELPER = None
                if attempt == 1:
                    return None
    return None

try:
    from pillow_heif import register_heif_opener
    register_heif_opener()
except Exception:
    pass


def _find_ffmpeg_binary() -> str | None:
    """Résout le binaire FFmpeg local (tools/ffmpeg) ou via PATH système."""
    root_dir = Path(__file__).resolve().parents[2]
    tools_dir = root_dir / "tools" / "ffmpeg"
    if tools_dir.is_dir():
        exe_name = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
        direct = tools_dir / exe_name
        if direct.is_file():
            return str(direct)
        for cand in tools_dir.rglob(exe_name):
            if cand.is_file():
                return str(cand)
    return shutil.which("ffmpeg")


def open_image_any(file_path: str | Path) -> Image.Image:
    """Ouvre une image via Pillow (y compris HEIC/HEIF) avec repli FFmpeg si nécessaire."""
    p = Path(file_path)
    try:
        im = Image.open(p)
        im.load()
        return im
    except Exception as pil_err:
        if p.suffix.lower() in {".heic", ".heif", ".avif", ".webp", ".tiff", ".tif"}:
            ff = _find_ffmpeg_binary()
            if ff:
                kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW") else {}
                try:
                    proc = subprocess.run(
                        [ff, "-v", "error", "-i", str(p), "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
                        capture_output=True,
                        stdin=subprocess.DEVNULL,
                        timeout=15,
                        **kw,
                    )
                    if proc.returncode == 0 and proc.stdout:
                        bio = io.BytesIO(proc.stdout)
                        im = Image.open(bio)
                        im.load()
                        return im
                except Exception:
                    pass
        raise pil_err


_VIDEO_CORRUPT_TOKENS = (
    "partial file",
    "invalid nal unit",
    "error splitting the input into nal units",
    "moov atom not found",
    "input buffer exhausted",
    "invalid data found",
    "missing picture in access unit",
    "truncated",
)


def check_video_integrity(video_path: str | Path, deep: bool = False) -> tuple[bool, str]:
    """Vérifie qu'une vidéo est lisible au début ET à la fin (deep=True contrôle tout le conteneur via FFmpeg)."""
    p = Path(video_path)
    if not p.is_file():
        return False, "Fichier vidéo introuvable"
    try:
        fsize = p.stat().st_size
    except OSError:
        return False, "Fichier vidéo inaccessible"
    if fsize <= 0:
        return False, "Fichier vidéo vide"

    cap = cv2.VideoCapture(str(p))
    try:
        if not cap.isOpened():
            return False, "Conteneur vidéo illisible (ex: moov atom absent)"
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        ret0, frame0 = cap.read()
        if not ret0 or frame0 is None:
            return False, "Vidéo illisible dès la première image"
        if total_frames >= 8 and deep:
            tail_ok = False
            for ratio in (0.92, 0.80):
                pos = max(1, min(total_frames - 2, int(total_frames * ratio)))
                cap.set(cv2.CAP_PROP_POS_FRAMES, pos)
                ret_t, frame_t = cap.read()
                if ret_t and frame_t is not None:
                    tail_ok = True
                    break
            if not tail_ok:
                return False, "Vidéo tronquée ou fin de fichier illisible"
            for mid_ratio in (0.40, 0.65):
                mpos = max(1, min(total_frames - 2, int(total_frames * mid_ratio)))
                cap.set(cv2.CAP_PROP_POS_FRAMES, mpos)
                ret_m, frame_m = cap.read()
                if not ret_m or frame_m is None:
                    return False, "Vidéo tronquée ou corrompue en milieu de lecture"
    finally:
        cap.release()

    if deep:
        ff = _find_ffmpeg_binary()
        if ff and fsize >= 256:
            kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW") else {}
            cmds = [
                [ff, "-v", "error", "-err_detect", "explode", "-i", str(p), "-c", "copy", "-f", "null", "-"],
                [ff, "-v", "error", "-sseof", "-2", "-i", str(p), "-frames:v", "2", "-f", "null", "-"],
            ]
            for cmd in cmds:
                try:
                    proc = subprocess.run(
                        cmd,
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        stdin=subprocess.DEVNULL,
                        timeout=15,
                        **kw,
                    )
                    err_txt = (proc.stderr or "").strip()
                    low_err = err_txt.lower()
                    for tok in _VIDEO_CORRUPT_TOKENS:
                        if tok in low_err:
                            first_line = next((ln.strip() for ln in err_txt.splitlines() if tok in ln.lower()), tok)
                            return False, f"Vidéo tronquée ou corrompue ({first_line[:160]})"
                    if proc.returncode != 0 and err_txt:
                        last_line = [ln.strip() for ln in err_txt.splitlines() if ln.strip()][-1]
                        return False, f"Vidéo tronquée ou corrompue ({last_line[:160]})"
                except subprocess.TimeoutExpired as exc:
                    raw_err = exc.stderr.decode("utf-8", errors="replace") if isinstance(exc.stderr, (bytes, bytearray)) else str(exc.stderr or "")
                    low_err = raw_err.lower()
                    for tok in _VIDEO_CORRUPT_TOKENS:
                        if tok in low_err:
                            return False, f"Vidéo tronquée ou corrompue ({tok})"
                except Exception:
                    pass

    return True, ""

IMAGE_EXTS = {
    '.jpg', '.jpeg', '.png', '.webp', '.gif', '.apng', '.bmp', '.tiff', '.tif', '.heic', '.heif', '.avif',
    '.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2'
}
VIDEO_EXTS = {
    '.mp4', '.mov', '.avi', '.mkv', '.3gp', '.m4v', '.mpg', '.mpeg', '.wmv', '.flv', '.mts', '.m2ts', '.webm'
}
ALL_MEDIA_EXTS = IMAGE_EXTS | VIDEO_EXTS

_MOTION_PHOTO_RE = re.compile(
    rb'(?:GCamera:MotionPhoto|MotionPhoto)\s*=\s*["\']1["\']|<GCamera:MotionPhoto>\s*1\s*</GCamera:MotionPhoto>',
    re.IGNORECASE,
)


def detect_is_animated(file_path: str | Path, sibling_mov_stems: set[tuple[str, str]] | None = None) -> int:
    """
    Retourne 1 si le média est une image animée / Live Photo / Motion Photo, sinon 0 :
    - .gif ou .apng
    - .webp / .avif / .png multi-images (frame count > 1)
    - Live Photo iOS (.heic/.jpg appairé à un .mov)
    - Motion Photo Android (.jpg/.heic avec balise XMP GCamera:MotionPhoto = 1)
    """
    p = Path(file_path)
    ext = p.suffix.lower()

    if ext in (".gif", ".apng"):
        return 1

    if not p.exists():
        return 0

    if ext in (".webp", ".avif", ".png"):
        try:
            with open(p, "rb") as f:
                head = f.read(16384)
            if ext == ".png":
                actl = head.find(b"acTL")
                if actl != -1:
                    idat = head.find(b"IDAT")
                    return 1 if (idat == -1 or actl < idat) else 0
                return 0
            if ext == ".webp":
                return 1 if b"ANIM" in head else 0
            if ext == ".avif" and (b"avis" in head[:128] or b"msf1" in head[:128]):
                return 1
        except Exception:
            pass
        if ext == ".avif":
            try:
                with Image.open(p) as im:
                    if getattr(im, "is_animated", False) or getattr(im, "n_frames", 1) > 1:
                        return 1
            except Exception:
                pass
        return 0

    if ext in (".jpg", ".jpeg", ".heic", ".heif"):
        # Live Photo iOS (paire .heic/.jpg + .mov)
        if sibling_mov_stems is not None:
            if (str(p.parent).lower(), p.stem.lower()) in sibling_mov_stems:
                return 1
        else:
            if p.with_suffix(".mov").exists() or p.with_suffix(".MOV").exists():
                return 1

        # Motion Photo Android (XMP GCamera:MotionPhoto = 1)
        try:
            with open(p, "rb") as f:
                head = f.read(131072)
            if _MOTION_PHOTO_RE.search(head):
                return 1
        except Exception:
            pass

    return 0


def extract_analysis_frames(file_path: str | Path, max_dim: int | None = None) -> list[np.ndarray]:
    """
    Retourne [img_bgr] pour une photo, ou 3 images clés [15%, 50%, 85%] pour une vidéo.
    """
    p = Path(file_path)
    if not p.exists():
        return []

    ext = p.suffix.lower()
    frames = []

    if ext in IMAGE_EXTS:
        img = None
        try:
            with open_image_any(p) as pil_im:
                if max_dim and max_dim > 0 and ext not in {".heic", ".heif", ".avif"}:
                    try:
                        pil_im.draft("RGB", (max_dim * 2, max_dim * 2))
                    except Exception:
                        pass
                pil_im = ImageOps.exif_transpose(pil_im)
                if max_dim and max_dim > 0 and max(pil_im.size) > max_dim:
                    pil_im.thumbnail((max_dim, max_dim), Image.Resampling.BILINEAR)
                if pil_im.mode != "RGB":
                    pil_im = pil_im.convert("RGB")
                img = cv2.cvtColor(np.array(pil_im), cv2.COLOR_RGB2BGR)
        except Exception:
            try:
                raw = np.fromfile(str(p), dtype=np.uint8)
                if raw.size > 0:
                    img = cv2.imdecode(raw, cv2.IMREAD_COLOR)
            except Exception:
                img = None
        if img is not None:
            frames.append(img)
    elif ext in VIDEO_EXTS:
        cap = cv2.VideoCapture(str(p))
        try:
            if cap.isOpened():
                total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
                positions = [int(total_frames * r) for r in (0.15, 0.50, 0.85)] if total_frames >= 3 else [0]
                for pos in positions:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, pos)
                    ret, frame = cap.read()
                    if ret and frame is not None:
                        frames.append(frame)
        finally:
            cap.release()

    if max_dim and frames:
        resized = []
        for f in frames:
            h, w = f.shape[:2]
            if max(h, w) > max_dim:
                scale = max_dim / float(max(h, w))
                f = cv2.resize(f, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
            resized.append(f)
        return resized

    return frames


def probe_media_dimensions(file_path: str | Path) -> tuple[int, int]:
    """Retourne (largeur, hauteur) d'une image ou vidéo via PIL/OpenCV puis ExifTool en repli."""
    p = Path(file_path)
    if not p.exists() or not p.is_file():
        return (0, 0)
    ext = p.suffix.lower()

    if ext in VIDEO_EXTS:
        cap = None
        try:
            cap = cv2.VideoCapture(str(p))
            if cap.isOpened():
                w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
                h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
                if w <= 0 or h <= 0:
                    ret, frame = cap.read()
                    if ret and frame is not None:
                        h, w = int(frame.shape[0]), int(frame.shape[1])
                if w > 0 and h > 0:
                    return (w, h)
        except Exception:
            pass
        finally:
            if cap is not None:
                try:
                    cap.release()
                except Exception:
                    pass
    else:
        try:
            with open_image_any(p) as im:
                w, h = im.size
                try:
                    if im.getexif().get(274) in (5, 6, 7, 8):
                        w, h = h, w
                except Exception:
                    pass
                if w > 0 and h > 0:
                    return (int(w), int(h))
        except Exception:
            pass

    try:
        meta_list = _probe_with_shared_exiftool(p)
        if meta_list:
            m = meta_list[0]
            w_val = (
                m.get("QuickTime:ImageWidth")
                or m.get("Matroska:ImageWidth")
                or m.get("RIFF:ImageWidth")
                or m.get("ASF:ImageWidth")
                or m.get("File:ImageWidth")
                or m.get("EXIF:ExifImageWidth")
                or m.get("EXIF:ImageWidth")
                or m.get("PNG:ImageWidth")
                or 0
            )
            h_val = (
                m.get("QuickTime:ImageHeight")
                or m.get("Matroska:ImageHeight")
                or m.get("RIFF:ImageHeight")
                or m.get("ASF:ImageHeight")
                or m.get("File:ImageHeight")
                or m.get("EXIF:ExifImageHeight")
                or m.get("EXIF:ImageHeight")
                or m.get("PNG:ImageHeight")
                or 0
            )
            if (not w_val or not h_val) and m.get("Composite:ImageSize"):
                parts = re.findall(r"\d+", str(m.get("Composite:ImageSize")))
                if len(parts) >= 2:
                    w_val, h_val = int(parts[0]), int(parts[1])
            if w_val and h_val:
                return (int(w_val), int(h_val))
    except Exception:
        pass
    return (0, 0)