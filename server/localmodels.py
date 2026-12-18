"""Lazy singletons for every local model the media index uses. All
inference is on-device: SigLIP2 (MPS) for scene embeddings, Apple Vision
for OCR, InsightFace for face identity, Ollama (resident daemon) for text
embeddings + captions, mlx-whisper for transcripts.

On macOS, SigLIP runs in one shared worker that exits when idle. Callers in the
indexer treat failures as skip-and-resume, so a missing daemon or a
still-downloading model never wedges a backfill stage.
"""
import base64
import io
import json
import threading
import urllib.request
from pathlib import Path

import numpy as np

from . import settings, visionworker

SIGLIP_MODEL = "google/siglip2-so400m-patch14-384"
OLLAMA = "http://localhost:11434"
EMBED_MODEL = "nomic-embed-text"
CAPTION_MODEL = "gemma3:4b"
WHISPER_REPO = "mlx-community/whisper-large-v3-turbo"

_lock = threading.Lock()          # guards one-time model loading
# Serializes SigLIP forward passes. torch-MPS kernel dispatch is NOT
# thread-safe — two threads in a Metal shader-library lookup at once corrupt
# its shared cache (SIGBUS). All forward passes, including those in
# the shared vision worker, hold this lock.
_infer_lock = threading.Lock()
_siglip = {}
_insight = {}


def _pil():
    from PIL import Image
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
    except ImportError:
        pass
    return Image


# ---------- SigLIP (scene space) ----------

def _load_siglip():
    with _lock:
        if "model" not in _siglip:
            import torch
            from transformers import AutoModel, AutoProcessor
            dev = "mps" if torch.backends.mps.is_available() else "cpu"
            model = AutoModel.from_pretrained(
                SIGLIP_MODEL, dtype=torch.float32).to(dev).eval()
            proc = AutoProcessor.from_pretrained(SIGLIP_MODEL)
            _siglip.update(model=model, proc=proc, dev=dev)
    return _siglip


def siglip_embed_images(paths):
    """List of unit vectors (or None per unreadable file)."""
    Image = _pil()
    out = []
    batch = []
    positions = []

    def flush():
        vectors = (visionworker.images(batch) if settings.IS_MAC else _images_local(batch))
        for position, vector in zip(positions, vectors, strict=True):
            out[position] = vector
        batch.clear()
        positions.clear()

    for path in paths:
        out.append(None)
        try:
            with Image.open(path) as src:
                image = src.convert("RGB")
            image.thumbnail((1024, 1024))
        except Exception:  # unreadable input, distinct from a backend failure
            continue
        positions.append(len(out) - 1)
        batch.append(image)
        if len(batch) == visionworker.BATCH:
            flush()
    if batch:
        flush()
    return out


def _images_local(imgs):
    import torch
    s = _load_siglip()
    with _infer_lock, torch.no_grad():
        inp = s["proc"](images=imgs, return_tensors="pt").to(s["dev"])
        v = s["model"].get_image_features(**inp)
        if hasattr(v, "pooler_output"):
            v = v.pooler_output
        v = v / v.norm(dim=-1, keepdim=True)
        return v.float().cpu().numpy()


def siglip_embed_text(q):
    return visionworker.text(q) if settings.IS_MAC else _text_local(q)


def _text_local(q):
    import torch
    s = _load_siglip()
    with _infer_lock:                         # serialize with the indexer's scene stage
        with torch.no_grad():
            inp = s["proc"](text=[q.lower()], padding="max_length",
                            max_length=64, truncation=True,
                            return_tensors="pt").to(s["dev"])
            v = s["model"].get_text_features(**inp)
            if hasattr(v, "pooler_output"):
                v = v.pooler_output
            v = v / v.norm(dim=-1, keepdim=True)
        return v.float().cpu().numpy()[0]


# ---------- Apple Vision OCR ----------

def ocr_available():
    """Whether this machine can OCR at all. Apple Vision is the only
    backend today, so non-Macs answer False — and the OCR stage must SKIP
    rather than run, or every photo gets permanently stamped "OCR ran,
    nothing found" on a platform where it never ran."""
    if not settings.IS_MAC:
        return False
    try:
        import Vision  # noqa: F401
        return True
    except ImportError:
        return False


def vision_ocr(path):
    """On-device text recognition; reads HEIC natively. Returns ''
    when nothing is found or the file can't be read."""
    import Vision
    from Foundation import NSURL
    url = NSURL.fileURLWithPath_(str(path))
    handler = Vision.VNImageRequestHandler.alloc().initWithURL_options_(
        url, None)
    req = Vision.VNRecognizeTextRequest.alloc().init()
    req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
    req.setUsesLanguageCorrection_(True)
    ok = handler.performRequests_error_([req], None)
    if not ok or not req.results():
        return ""
    lines = []
    for obs in req.results():
        cand = obs.topCandidates_(1)
        if cand and cand[0].confidence() >= 0.3:
            lines.append(str(cand[0].string()))
    return "\n".join(lines)


# ---------- InsightFace (identity space) ----------

def _load_insight():
    with _lock:
        if "app" not in _insight:
            from insightface.app import FaceAnalysis
            app = FaceAnalysis(name="buffalo_l",
                               providers=["CPUExecutionProvider"])
            app.prepare(ctx_id=-1, det_size=(640, 640))
            _insight["app"] = app
    return _insight["app"]


def face_analyze(path):
    """[{bbox, det_score, v}] — v is the 512-d ArcFace identity vector."""
    Image = _pil()
    try:
        im = Image.open(path).convert("RGB")
        im.thumbnail((1600, 1600))
        arr = np.asarray(im)[:, :, ::-1]      # RGB -> BGR
    except Exception:  # noqa: BLE001
        return []
    faces = _load_insight().get(arr)
    return [{"bbox": list(map(float, f.bbox)),
             "det_score": float(f.det_score),
             "v": f.normed_embedding.astype("float32")}
            for f in faces if f.det_score >= 0.5]


# ---------- Ollama (text embeddings + captions) ----------

def _ollama(endpoint, payload, timeout=180):
    req = urllib.request.Request(
        OLLAMA + endpoint, data=json.dumps(payload).encode(),
        headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except Exception:  # noqa: BLE001 — daemon down/model missing
        return None


def ollama_embed(texts, timeout=None):
    """List of unit vectors, or None when Ollama is unreachable.

    The 180s default suits a background backfill. A request path must pass
    a short timeout: the daemon serializes, so an embed queued behind a
    caption inherits the caption's runtime, and a handler that waits three
    minutes has already lost the user."""
    r = _ollama("/api/embed", {"model": EMBED_MODEL, "input": texts},
                **({"timeout": timeout} if timeout else {}))
    if not r or "embeddings" not in r:
        return None
    out = []
    for e in r["embeddings"]:
        v = np.array(e, dtype="float32")
        out.append(v / (np.linalg.norm(v) + 1e-9))
    return out



_QUERY_CACHE = {}
_QUERY_FLIGHTS = {}
_QUERY_LOCK = threading.Lock()
_QUERY_SLOTS = threading.BoundedSemaphore(2)
_QUERY_CACHE_TTL = 600.0


def clear_query_cache():
    with _QUERY_LOCK:
        _QUERY_CACHE.clear()


def query_embedding(text, deadline=None):
    """Shared interactive query cache, with short I/O and bounded concurrency.

    Failed/late embeddings are not cached. Background indexing continues to
    call ollama_embed directly and cannot consume these admission slots.
    """
    import time
    from . import retrieval
    key = (EMBED_MODEL, str(text)[:5986])
    end = time.monotonic() + min(1.5, retrieval.remaining(deadline, maximum=1.5))
    with _QUERY_LOCK:
        cached = _QUERY_CACHE.get(key)
        if cached and time.monotonic() - cached[0] < _QUERY_CACHE_TTL:
            return cached[1]
        event = _QUERY_FLIGHTS.get(key)
        owner = event is None
        if owner:
            event = threading.Event()
            _QUERY_FLIGHTS[key] = event
    if not owner:
        event.wait(max(0.0, end - time.monotonic()))
        with _QUERY_LOCK:
            cached = _QUERY_CACHE.get(key)
            return cached[1] if cached and time.monotonic() - cached[0] < _QUERY_CACHE_TTL else None
    try:
        if not _QUERY_SLOTS.acquire(blocking=False):
            return None
        try:
            left = end - time.monotonic()
            if left <= 0:
                return None
            vectors = ollama_embed(["search_query: " + key[1]], timeout=left)
            if vectors and time.monotonic() <= end:
                vector = vectors[0]
                with _QUERY_LOCK:
                    if len(_QUERY_CACHE) >= 256:
                        oldest = min(_QUERY_CACHE, key=lambda k: _QUERY_CACHE[k][0])
                        _QUERY_CACHE.pop(oldest, None)
                    _QUERY_CACHE[key] = (time.monotonic(), vector)
                return vector
            return None
        finally:
            _QUERY_SLOTS.release()
    finally:
        with _QUERY_LOCK:
            _QUERY_FLIGHTS.pop(key, None)
            event.set()


def query_scene_embedding(q, deadline=None):
    """Only an already-loaded vision model may serve an interactive query."""
    from . import retrieval
    if settings.IS_MAC:
        wait = retrieval.remaining(deadline, maximum=0.25)
        if not wait:
            return None
        try:
            return visionworker.text(q, warm=True, timeout=wait)
        except (OSError, RuntimeError, ValueError):
            return None  # text search still works if the optional model is busy
    if not scene_ready():
        return None
    wait = retrieval.remaining(deadline, maximum=0.25)
    if not _infer_lock.acquire(timeout=max(0.0, wait)):
        return None
    try:
        import torch
        s = _siglip
        with torch.no_grad():
            inp = s["proc"](text=[q.lower()], padding="max_length", max_length=64,
                            truncation=True, return_tensors="pt").to(s["dev"])
            v = s["model"].get_text_features(**inp)
            if hasattr(v, "pooler_output"):
                v = v.pooler_output
            v = v / v.norm(dim=-1, keepdim=True)
        return v.float().cpu().numpy()[0]
    finally:
        _infer_lock.release()


def scene_ready():
    """Interactive text retrieval never needs to cold-load a vision model."""
    return visionworker.ready() if settings.IS_MAC else bool(_siglip.get("model"))


def ollama_caption(path, prompt):
    """One dense caption via the local VLM, or None when unreachable."""
    Image = _pil()
    try:
        im = Image.open(path).convert("RGB")
        im.thumbnail((768, 768))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=85)
    except Exception:  # noqa: BLE001
        return " "
    r = _ollama("/api/chat", {
        "model": CAPTION_MODEL, "stream": False,
        "options": {"temperature": 0},
        "messages": [{"role": "user", "content": prompt,
                      "images": [base64.b64encode(buf.getvalue()).decode()]}],
    })
    if not r:
        return None
    return (r.get("message") or {}).get("content", " ")


# ---------- mlx-whisper (transcripts) ----------

def whisper_transcribe(path):
    try:
        import mlx_whisper
        r = mlx_whisper.transcribe(str(path), path_or_hf_repo=WHISPER_REPO)
        return r.get("text", "")
    except Exception:  # noqa: BLE001 — undecodable media is a blank, not a crash
        return ""
