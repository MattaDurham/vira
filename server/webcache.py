"""File addresses that change when the file does, so a browser can keep it.

Every page load used to ask about each script and stylesheet again: about 35
questions across Tailscale, all answered "unchanged". The app's page is now
sent with a version on each of those addresses (/app.js?v=3f9a...), taken from
the file's own bytes, and an answer that carries the version it was asked for
may be kept for a year.

A wrong file kept for a year is the one failure that matters here, so nothing
rests on a file's time or size, and nothing is remembered between requests:

- The page hashes each file as it is sent.
- A request with a version reads the file and hashes THOSE bytes. Only when
  they are the version asked for does the answer say it may be kept. A file
  that changed after the page was sent, a half-written one, or an address
  somebody made up is answered as before: current bytes, check every time.
- The page itself, module imports, icons and every other file are unchanged.
"""
import asyncio
import hashlib
import re
from pathlib import Path

from starlette.requests import Request
from starlette.responses import Response
from starlette.staticfiles import StaticFiles

KEEP = "max-age=31536000, immutable"
CHECK = "no-cache"                        # ask every time; an ETag makes that a 304
_VERSION = re.compile(r"[0-9a-f]{10}")
_TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8"}
# The app's own scripts and stylesheets, by the tags index.html writes them in.
_LOCAL = re.compile(
    rb'(<link rel="stylesheet" href="|<script src=")(/[A-Za-z0-9._-]+\.(?:css|js))(?=")')


def version(body):
    return hashlib.sha1(body).hexdigest()[:10]


def answer(request, body, media_type, current=None, scope="public"):
    """`body` with an ETag of its own bytes, or a 304 when the browser has it.

    `current` says the address names exactly this content. Left out, that is
    decided here: the request's v must be the version of `body` itself."""
    digest = hashlib.sha1(body).hexdigest()
    if current is None:
        current = request.query_params.get("v") == digest[:10]
    headers = {"ETag": f'"{digest[:20]}"',
               "Cache-Control": f"{scope}, {KEEP}" if current else CHECK}
    if headers["ETag"] in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=headers)
    return Response(body, media_type=media_type, headers=headers)


class AppFiles(StaticFiles):
    """The static folder, with the two answers above added. `served` names the
    paths a route answers with something other than the file on disk (the
    applied skin's stylesheets) and gives what that route sends."""

    def __init__(self, *, served=None, **kwargs):
        super().__init__(**kwargs)
        self.served = served or {}

    async def get_response(self, path, scope):
        if scope["method"] in ("GET", "HEAD"):
            made = await asyncio.to_thread(self._versioned, path, Request(scope))
            if made is not None:
                return made
        return await super().get_response(path, scope)

    def _versioned(self, path, request):
        """The page, or a file asked for by version. None: an ordinary file."""
        if path in (".", "index.html"):
            page = self._read("index.html")
            return None if page is None else answer(
                request, self.page(page), "text/html; charset=utf-8", current=False)
        kind = _TYPES.get(Path(path).suffix)
        if kind and _VERSION.fullmatch(request.query_params.get("v", "")):
            body = self._read(path)
            return None if body is None else answer(request, body, kind)
        return None

    def _read(self, path):
        try:
            full, found = self.lookup_path(path)
            return Path(full).read_bytes() if found else None
        except (OSError, ValueError):
            return None                   # StaticFiles names the problem

    def page(self, html):
        def add(match):
            name = match[2].decode("ascii")
            try:
                body = (self.served[name]().encode("utf-8") if name in self.served
                        else self._read(name[1:]))
            except (OSError, ValueError):
                body = None               # leave the address as it was
            return match[0] if body is None else match[0] + b"?v=" + version(body).encode("ascii")
        return _LOCAL.sub(add, html)
