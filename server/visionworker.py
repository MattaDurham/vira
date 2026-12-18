"""One local SigLIP process per Mac user, shared by servers and indexing jobs.

Only RGB thumbnails and query text cross a private Unix socket. No file names,
pickle, network listener or persistent queue. The child owns the listening
socket and the election lock until it exits, releasing torch and Metal together.
"""
import errno
import json
import os
import socket
import stat
import struct
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import numpy as np

from . import settings

# Keep the weights between indexing batches and short interactive follow-ups.
IDLE_SECONDS = 120
# Include a cold model load and time queued behind an indexing batch.
REQUEST_SECONDS = 180
BATCH = 4  # Same GPU memory bound as the media indexer.
_MAX_FRAME = BATCH * 1024 * 1024 * 3 + 65536  # RGB thumbnails plus header.


def _address():
    directory = Path.home() / ".vira" / "vision"
    if not directory.exists():
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = directory.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid()
            or info.st_mode & 0o077):
        raise PermissionError("Expected a private vision socket directory")
    return directory / "siglip2-v1.sock"


def _command():
    return [sys.executable, "-m", "server.visionworker"]


def _start(address):
    import fcntl
    # Inheriting both descriptors closes the race between electing a loader
    # and its first accept(). Another client can connect during Python startup.
    with address.with_suffix(".lock").open("a+b") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        try:
            if not stat.S_ISSOCK(address.lstat().st_mode):
                raise FileExistsError("Unexpected file at the vision socket path")
            address.unlink()  # stale socket after an unclean exit
        except FileNotFoundError:
            pass
        with socket.socket(socket.AF_UNIX) as listener:
            listener.bind(str(address))
            listener.listen(16)  # bound queued clients during model load
            handles = (listener.fileno(), lock.fileno())
            proc = subprocess.Popen(
                [*_command(), *map(str, handles)],
                cwd=settings.ROOT, env=settings.strip_env(), pass_fds=handles,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, start_new_session=True)
            threading.Thread(target=proc.wait, daemon=True, name="vision-reap").start()


def _left(end):
    left = end - time.monotonic()
    if left <= 0:
        raise TimeoutError("Local visual search timed out")
    return left


def _read(sock, n, end):
    data = bytearray()
    while len(data) < n:
        sock.settimeout(_left(end))
        chunk = sock.recv(n - len(data))
        if not chunk:
            raise ConnectionResetError("Local vision worker closed the connection")
        data.extend(chunk)
    return data


def _receive(sock, end):
    size, = struct.unpack("!I", _read(sock, 4, end))
    if size > _MAX_FRAME:
        raise ValueError("Oversized vision request")
    return _read(sock, size, end)


def _send(sock, data, end):
    if len(data) > _MAX_FRAME:
        raise ValueError("Oversized vision request")
    sock.settimeout(_left(end))
    sock.sendall(struct.pack("!I", len(data)))
    sock.sendall(data)


@contextmanager
def _connect(address, end, warm):
    while True:
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(_left(end))
            try:
                sock.connect(str(address))
            except OSError as exc:
                if exc.errno not in (errno.ENOENT, errno.ECONNREFUSED, errno.EAGAIN):
                    raise
                if warm:
                    yield None
                    return
                if exc.errno != errno.EAGAIN:
                    _start(address)
            else:
                yield sock
                return
        time.sleep(0.025)


def _request(header, pixels=b"", *, warm=False, timeout=REQUEST_SECONDS):
    """Warm queries never spawn a process. Retry an idle-exit race once."""
    end = time.monotonic() + timeout
    address = _address()
    if warm:
        # Both ends use this machine's monotonic clock. Skip a search that
        # expired in the queue rather than spending GPU time on a lost reply.
        header["deadline"] = end
    data = json.dumps(header).encode("utf-8") + b"\n" + pixels
    for attempt in range(2):
        try:
            with _connect(address, end, warm) as sock:
                if sock is None:
                    return None
                _send(sock, data, end)
                reply = _receive(sock, end)
                if reply.startswith(b"!"):
                    raise RuntimeError(reply[1:].decode("utf-8"))
                if not reply.startswith(b"+"):
                    raise ValueError("Invalid vision response")
                return reply[1:]
        except (ConnectionResetError, BrokenPipeError):
            if warm or attempt:
                raise


def _vectors(reply, rows):
    values = np.frombuffer(reply, dtype="<f4").reshape(rows, -1)
    if not values.size or not np.allclose(np.linalg.norm(values, axis=1), 1, atol=0.005):
        raise ValueError("Invalid vision vectors")
    return values


def images(batch):
    sizes = [im.size for im in batch]
    reply = _request({"sizes": sizes}, b"".join(im.tobytes() for im in batch))
    return _vectors(reply, len(batch))


def text(query, *, warm=False, timeout=REQUEST_SECONDS):
    reply = _request({"text": query, "warm": warm}, warm=warm, timeout=timeout)
    return _vectors(reply, 1)[0] if reply else None


def ready():
    try:
        return bool(_request({"ready": True}, warm=True, timeout=0.25))
    except (OSError, RuntimeError, ValueError):
        return False


def _handle(data):
    from . import localmodels
    meta, raw = data.split(b"\n", 1)
    request = json.loads(meta)
    if "deadline" in request and time.monotonic() >= request["deadline"]:
        return b"", False
    loaded = "model" in localmodels._siglip
    if request.get("ready"):
        return (b"1" if loaded else b""), False
    if "text" in request:
        if request.get("warm") and not loaded:
            return b"", False
        result = localmodels._text_local(request["text"])
    else:
        from PIL import Image
        sizes = request["sizes"]
        if not 1 <= len(sizes) <= BATCH:
            raise ValueError("Invalid image count")
        batch = []
        offset = 0
        for w, h in sizes:
            if not (1 <= w <= 1024 and 1 <= h <= 1024):
                raise ValueError("Invalid thumbnail size")
            stop = offset + w * h * 3
            batch.append(Image.frombytes("RGB", (w, h), bytes(raw[offset:stop])))
            offset = stop
        if offset != len(raw):
            raise ValueError("Invalid pixel count")
        result = localmodels._images_local(batch)
    return np.asarray(result, dtype="<f4").tobytes(), True


def _serve(listener, idle=IDLE_SECONDS):
    # A single consumer also serializes MPS across unrelated Vira processes.
    expires = time.monotonic() + idle
    while time.monotonic() < expires:
        listener.settimeout(max(0.001, expires - time.monotonic()))
        try:
            conn, _ = listener.accept()
        except TimeoutError:
            return
        with conn:
            try:
                data = _receive(conn, time.monotonic() + 15)
                reply, used = _handle(data)
                reply = b"+" + reply
                if used:
                    expires = time.monotonic() + idle
            except Exception as exc:
                # Don't echo query text, pixels or local paths into client logs.
                reply = ("!Vision request failed: " + type(exc).__name__).encode("utf-8")
            try:
                _send(conn, reply, time.monotonic() + 5)
            except OSError:
                pass  # the requesting search may have reached its deadline


def main(idle=IDLE_SECONDS):
    with os.fdopen(int(sys.argv[2]), "ab"), socket.socket(fileno=int(sys.argv[1])) as server:
        try:
            _serve(server, idle)
        finally:
            Path(server.getsockname()).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
