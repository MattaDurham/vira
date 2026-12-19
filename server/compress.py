"""Gzip for text answers, so a tablet on Tailscale receives a fifth of the bytes.

Starlette's GZipMiddleware decides by a list of types to leave alone, which
would compress anything unlisted: the aquarium's 22 MB .glb model, a PDF, a
database download, on every request. This one compresses only the types named
here. It inherits the rest: a response that already carries a
Content-Encoding (the Library map gzips itself), a partial (206) answer and a
small body pass through untouched, and so does an event stream, whose frames
must leave the moment they are written.

A browser on this Mac is skipped. Its bytes never cross a network, so
compressing them only costs time at both ends. `tailscale serve` connects
from loopback too, but says who it speaks for in X-Forwarded-For, so a tablet
arriving that way is still compressed.
"""
from starlette.datastructures import Headers
from starlette.middleware.gzip import GZipResponder

TYPES = frozenset({
    "application/javascript", "application/json", "application/manifest+json",
    "application/xml", "image/svg+xml", "text/calendar", "text/css", "text/csv",
    "text/html", "text/javascript", "text/markdown", "text/plain", "text/xml"})
MINIMUM_SIZE = 1024       # below this the saving is less than one packet
LEVEL = 5                 # within 3% of level 9's size on app.js, in a third of the time
# Static files arrive in 64 KB pieces. Anything this size or larger is
# compressed on a worker thread, so a cold load never holds the event loop.
THREAD_SIZE = 32 * 1024
LOOPBACK = frozenset({"127.0.0.1", "::1"})


class _TextResponder(GZipResponder):
    async def send_with_compression(self, message):
        await super().send_with_compression(message)
        if message["type"] == "http.response.start":
            kind = Headers(raw=message["headers"]).get("content-type", "")
            if kind.partition(";")[0].strip().lower() not in TYPES:
                self.content_type_is_excluded = True


def _on_this_machine(scope, headers):
    client = scope.get("client")
    return bool(client and client[0] in LOOPBACK and "x-forwarded-for" not in headers)


class Middleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = Headers(scope=scope)
            if "gzip" in headers.get("accept-encoding", "") and not _on_this_machine(scope, headers):
                responder = _TextResponder(self.app, MINIMUM_SIZE, compresslevel=LEVEL,
                                           thread_minimum_size=THREAD_SIZE)
                return await responder(scope, receive, send)
        return await self.app(scope, receive, send)
