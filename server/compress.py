"""Gzip for text answers, so a tablet on Tailscale receives a fifth of the bytes.

Only the types named in TYPES are compressed. A list of what to leave alone
would compress anything nobody thought of: the aquarium's 22 MB .glb model, a
PDF, a database download, on every request. Also left exactly as they were: an
answer that already carries a Content-Encoding (the Library map gzips itself),
a partial (206) answer, a small body, an answer with no body (304, a
redirect), and an event stream, whose frames must leave when they are written.

A browser on this Mac is skipped. Its bytes never cross a network, so
compressing them only costs time at both ends. `tailscale serve` connects
from loopback too, but says who it speaks for in X-Forwarded-For, so a tablet
arriving that way is still compressed.

Written against the ASGI messages alone, not on Starlette's GZipMiddleware.
Vira does not choose the Starlette an install ends up with, and a subclass of
its responder worked on 1.4 to 1.7 only: on either side of that, every remote
page failed while the same server looked healthy on its own Mac.
"""
import asyncio
import zlib

TYPES = frozenset({
    b"application/javascript", b"application/json", b"application/manifest+json",
    b"application/xml", b"image/svg+xml", b"text/calendar", b"text/css", b"text/csv",
    b"text/html", b"text/javascript", b"text/markdown", b"text/plain", b"text/xml"})
MINIMUM_SIZE = 1024       # below this the saving is less than one packet
LEVEL = 5                 # close to level 9's size on app.js, in a fraction of the time
# Static files arrive in 64 KB pieces. Anything this size or larger is
# compressed on a worker thread, so a cold load never holds the event loop.
THREAD_SIZE = 32 * 1024
LOOPBACK = frozenset({"127.0.0.1", "::1"})


def _header(headers, name):
    """One header's value, or b"". ASGI names should be lower case already."""
    return next((v for k, v in headers if k.lower() == name), b"")


def _compressible(start):
    headers = start.get("headers") or ()
    kind = _header(headers, b"content-type").partition(b";")[0].strip().lower()
    return (kind in TYPES and start["status"] != 206
            and not _header(headers, b"content-encoding"))


def _wants_gzip(scope):
    headers = scope.get("headers") or ()
    if b"gzip" not in _header(headers, b"accept-encoding").lower():
        return False
    client = scope.get("client")
    return not (client and client[0] in LOOPBACK and not _header(headers, b"x-forwarded-for"))


class _Answer:
    """One response on its way out. The first message is held until the body
    shows whether it is worth compressing, because the headers depend on it."""

    def __init__(self, send):
        self.send = send
        self.start = None
        self.packer = None

    async def __call__(self, message):
        if message["type"] == "http.response.start" and _compressible(message):
            self.start = message
            return
        if message["type"] == "http.response.body":
            body, more = message.get("body", b""), message.get("more_body", False)
            if self.packer:
                return await self.send(dict(message, body=await self.pack(body, more)))
            if self.start and (more or len(body) >= MINIMUM_SIZE):
                self.packer = zlib.compressobj(LEVEL, zlib.DEFLATED, 16 + zlib.MAX_WBITS)
                packed = await self.pack(body, more)
                await self.send_start(None if more else len(packed))
                return await self.send(dict(message, body=packed))
        if self.start:                    # too small, or not a body at all
            start, self.start = self.start, None
            await self.send(start)
        await self.send(message)

    async def send_start(self, length):
        start, self.start = self.start, None
        headers, vary = [], [b"Accept-Encoding"]
        for key, value in start["headers"]:
            if key.lower() == b"vary":
                vary.insert(0, value)
            elif key.lower() != b"content-length":
                headers.append((key, value))
        headers += [(b"content-encoding", b"gzip"), (b"vary", b", ".join(vary))]
        if length is not None:
            headers.append((b"content-length", str(length).encode("ascii")))
        await self.send(dict(start, headers=headers))

    async def pack(self, body, more):
        if len(body) >= THREAD_SIZE:
            return await asyncio.to_thread(self._pack, body, more)
        return self._pack(body, more)

    def _pack(self, body, more):
        if more and not body:
            return b""
        # A piece with more to come is flushed, so a reader sees it now.
        return self.packer.compress(body) + self.packer.flush(
            zlib.Z_SYNC_FLUSH if more else zlib.Z_FINISH)


class Middleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and _wants_gzip(scope):
            send = _Answer(send)
        await self.app(scope, receive, send)
