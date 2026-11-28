"""HTTP surface for the Chrome reading list capture (server/chromereading.py).

Two kinds of caller:
  - the Chrome extension (bridge/chrome-reading-list/): check and clip.
    Loopback only, and the pairing token in X-Vira-Token, because what it
    posts ends up in the vault: another device on the network, or a web page
    in the owner's browser posting to localhost, must not be able to.
  - the Config card: status, a new pairing token, and Save now.
"""
from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field

from . import admission, chromereading

router = APIRouter(prefix="/api/chrome-reading")


class CheckReq(BaseModel):
    # One pass looks at every unread entry; 2,000 bounds a hostile caller,
    # well above any real reading list.
    urls: list[str] = Field(default_factory=list, max_length=2000)


class ClipReq(BaseModel):
    url: str = Field(max_length=chromereading.MAX_URL_CHARS)
    final_url: str = ""
    title: str = ""
    author: str = ""
    site: str = ""
    published: str = ""
    description: str = ""
    added: str = ""
    # The body cap is applied (and flagged) in receive(); this bound only
    # refuses a request far past it before it is parsed into the store.
    markdown: str = Field(default="", max_length=chromereading.MAX_BODY_CHARS * 2)
    error: str = ""


def _loopback(request: Request) -> bool:
    host = (request.client.host if request.client else "") or ""
    return host in ("127.0.0.1", "::1", "localhost")


def _extension(request: Request, token: str | None):
    if not _loopback(request):
        raise HTTPException(403, "the Chrome extension must call from this computer")
    if not chromereading.token_ok(token):
        raise HTTPException(401, "pair the extension: make a token in Config > Chrome reading list")


@router.post("/check")
def api_check(body: CheckReq, request: Request,
              x_vira_token: str | None = Header(default=None)):
    _extension(request, x_vira_token)
    return chromereading.check(body.urls)


@router.post("/clip")
def api_clip(body: ClipReq, request: Request,
             x_vira_token: str | None = Header(default=None)):
    _extension(request, x_vira_token)
    try:
        return chromereading.receive(body.model_dump())
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.post("/pair")
def api_pair(request: Request, origin: str | None = Header(default=None)):
    # Loopback, and an Origin only a Chrome extension can carry; pair()
    # checks it is this install's extension.
    if not _loopback(request):
        raise HTTPException(403, "the Chrome extension must call from this computer")
    out = chromereading.pair(origin)
    if "refused" in out:
        raise HTTPException(403, out["refused"])
    return out


class AllowReq(BaseModel):
    extension_id: str = Field(pattern=r"^[a-p]{32}$")


@router.post("/allow")
def api_allow(body: AllowReq):
    """Config card: allow an extension that asked to pair from a folder Vira
    did not expect (a copy elsewhere, or Windows)."""
    from . import settings
    ids = [i for i in (settings.get("chrome_reading_extension_ids") or []) if i != body.extension_id]
    settings.save({"chrome_reading_extension_ids": ids + [body.extension_id]})
    return {"allowed": body.extension_id}


@router.get("/status")
def api_status():
    return chromereading.status()


@router.post("/token")
def api_token():
    try:
        return chromereading.make_token()
    except RuntimeError as exc:
        raise HTTPException(503, f"could not store the token: {exc}")


@router.post("/file")
def api_file():
    # A pass is a handful of create-only note writes, so it runs here; the
    # cap keeps one press short when a big backlog arrived at once (the
    # Forge card's CLI run has no cap). Writes index the note, which is CPU.
    with admission.cpu("chromereading.file"):
        result = chromereading.file_pending(limit=25)
    return {**result, "line": chromereading.summary_line(result)}
