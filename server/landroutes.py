"""City, image queries and private, versioned studio workspaces for Lands."""
from contextlib import closing
from datetime import datetime, timezone
import base64
import binascii
import io
import json
from pathlib import Path
import re
import sqlite3
import uuid

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import admission, landgraph, landmodels, lands, localmodels

router = APIRouter(prefix="/api/lands")
PROJECTS = Path(__file__).resolve().parents[1] / "data" / "land-projects.sqlite"


def _private(value):
    return JSONResponse(value, headers={"Cache-Control":"private, no-store"})


@router.get("/city")
def city():
    return _private(landgraph.overview())


@router.post("/refresh")
def refresh():
    return _private({"working":landgraph.schedule(enable=True, manual=True, changed=True)})


@router.get("/discover")
def discover(place: str = "", q: str = "", label: str = "", related: str = "",
             kind: str = "all", page: int = 0, year: int | None = None, key: str = ""):
    if len(key)>4096 or len(q)>400 or len(related)>4096 or not any((place,q,label,related)):
        raise HTTPException(400, "Choose a district, idea, year within the archive, or related save.")
    try:
        with admission.cpu("Explore city"):
            return _private(landgraph.discover(place, q, label, related, kind, page, year, key))
    except (ValueError, OverflowError, KeyError) as error:
        raise HTTPException(400, "Invalid city selection.") from error
    except sqlite3.Error as error:
        raise HTTPException(503, "The private city index is being prepared.") from error


class Photo(BaseModel):
    image: str = Field(max_length=8_000_000)
    kind: str = "all"
    page: int = 0


@router.post("/picture")
def picture(body: Photo):
    """Use the supplied pixels as an ephemeral query. Never add them to the collection."""
    if body.kind not in ("all","note","photo","video"):
        raise HTTPException(400,"Choose a visual collection.")
    header, _, value = body.image.partition(",")
    if not re.fullmatch(r"data:image/(?:jpeg|png|webp);base64", header):
        raise HTTPException(400, "Use a JPEG, PNG or WebP picture.")
    try:
        from PIL import Image
        data = base64.b64decode(value, validate=True)
        with Image.open(io.BytesIO(data), formats=("PNG","JPEG","WEBP")) as image:
            if image.width*image.height > 16_000_000:
                raise HTTPException(413, "Choose a smaller picture.")
            image.verify()
    except (OSError, ValueError, binascii.Error, Image.DecompressionBombError) as error:
        raise HTTPException(400,"Could not read the picture.") from error
    try:
        vector = localmodels.siglip_embed_images([io.BytesIO(data)])[0]
    except (RuntimeError, ImportError, OSError, ValueError, TypeError):
        vector = None
    if vector is None:
        raise HTTPException(503,"Local visual search is unavailable.")
    with admission.cpu("Compare picture"):
        return _private(landgraph.locate(lands._visual(landgraph._sources(), "visual", vector, body.kind, body.page)))


class Selection(BaseModel):
    key: str = Field(min_length=3, max_length=4096)
    frame: str = Field(default="", max_length=4096)
    annotation: str = Field(default="", max_length=6000)
    term: str = Field(default="", max_length=160)
    place: str = Field(default="", max_length=32)
    text_only: bool = False
    x: float = Field(default=0, ge=0, le=1)
    y: float = Field(default=0, ge=0, le=1)
    angle: float = Field(default=0, ge=-180, le=180)
    scale: float = Field(default=1, ge=.3, le=3)


class Member(BaseModel):
    """A rectangular stock member. All offsets and dimensions in millimetres."""
    name: str = Field(default="Part", max_length=90)
    dimensions: tuple[float,float,float]
    center: tuple[float,float,float]
    rotation: tuple[float,float,float] = (0,0,0)
    material: str = "oak"


class Project(BaseModel):
    name: str = Field(min_length=1,max_length=120)
    description: str = Field(default="",max_length=12000)
    selections: list[Selection] = Field(default_factory=list,max_length=120)
    members: list[Member] = Field(default_factory=list,max_length=200)
    version: int = Field(default=0,ge=0)


def _open():
    PROJECTS.parent.mkdir(parents=True,exist_ok=True)
    db = sqlite3.connect(PROJECTS,timeout=4)
    db.row_factory = sqlite3.Row
    db.execute("""CREATE TABLE IF NOT EXISTS studios(
        id TEXT PRIMARY KEY, version INTEGER NOT NULL, name TEXT NOT NULL,
        updated TEXT NOT NULL, design TEXT NOT NULL)""")
    return db


@router.get("/projects")
def projects():
    with closing(_open()) as db:
        return _private([dict(r) for r in db.execute(
            "SELECT id,version,name,updated FROM studios ORDER BY updated DESC")])


def _get(db, project_id):
    row = db.execute("SELECT * FROM studios WHERE id=?", (project_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Project not found.")
    return dict(json.loads(row["design"]), id=row["id"], version=row["version"], updated=row["updated"])


@router.get("/projects/{project_id}")
def project(project_id: str):
    with closing(_open()) as db:
        return _private(_get(db,project_id))


def _reference(selection):
    try:
        if selection.term and selection.place in landgraph.PLACES:
            found = landgraph.discover(place=selection.place, query=selection.term, key=selection.key)
            item = next(iter(found["items"]), None)
        else:
            item = landgraph.resolve(selection.key)
    except (ValueError, KeyError, OSError, OverflowError):
        return None
    if not item:
        return None
    if selection.frame:
        item["images"].sort(key=lambda i:i["path"]!=selection.frame)
        if not item["images"] or item["images"][0]["path"]!=selection.frame:
            return None
        item["images"][0]["matched"] = True
    elif item["kind"]=="note" or selection.text_only:
        item["images"] = []  # text reference, never silently substitute the first frame
    if selection.text_only:
        item["textOnly"] = True
    return item


@router.post("/reference")
def reference(selection: Selection):
    item = _reference(selection)
    if not item:
        raise HTTPException(404, "Saved source or selected frame is unavailable.")
    return _private(item)


@router.put("/projects/{project_id}")
def save(project_id: str, body: Project):
    if not body.name.strip():
        raise HTTPException(400, "Name the project.")
    for part in body.members:
        if (part.material not in {"oak","pine","steel","glass","concrete","walnut"} or
                not all(.1 <= n <= 100000 for n in part.dimensions) or
                not all(-100000 <= n <= 100000 for n in part.center) or
                not all(-360 <= n <= 360 for n in part.rotation)):
            raise HTTPException(400, "Check member material, dimensions and position.")
    new = project_id=="new"
    if new:
        project_id = uuid.uuid4().hex
    with closing(_open()) as db:
        previous = None if new else _get(db,project_id)
        if body.version != (previous["version"] if previous else 0):
            raise HTTPException(409, "Project changed in another window. Reopen it to see the latest version.")
        known = {(s["key"],s["frame"]) for s in previous["selections"]} if previous else set()
        for selection in body.selections:
            if (selection.key,selection.frame) not in known and not _reference(selection):
                raise HTTPException(400,"Reference is no longer in the library.")
        data = body.model_dump(exclude={"version"})
        data["name"] = data["name"].strip()
        args = (data["name"], datetime.now(timezone.utc).isoformat(), json.dumps(data), project_id)
        with db:
            if new:
                db.execute("INSERT INTO studios(name,updated,design,id,version) VALUES(?,?,?,?,1)",args)
            else:
                done = db.execute("UPDATE studios SET name=?,updated=?,design=?,version=version+1 "
                                  "WHERE id=? AND version=?", (*args,body.version))
                if not done.rowcount:
                    raise HTTPException(409, "Another window saved first. Reopen the project.")
        return _private(_get(db,project_id))


@router.get("/library")
def library(shelf: str = "library", source: str = "", folder: str = "", q: str = "", page: int = 0):
    from . import landlibrary
    try:
        with admission.cpu("Browse library"):
            return _private(landlibrary.browse(shelf, source, folder, q, page))
    except (OSError, ValueError, RuntimeError, sqlite3.Error) as error:
        raise HTTPException(404, "Collection unavailable. Check the connected source or index.") from error


@router.get("/message/{seq}")
def message(seq: int):
    from . import landlibrary
    try:
        return _private(landlibrary._messages("", 0, seq))
    except (OSError, ValueError, OverflowError, sqlite3.Error) as error:
        raise HTTPException(404, "Message unavailable.") from error


@router.get("/models")
def models():
    return _private(landmodels.catalogue())


@router.get("/models/{key}")
def model(key: str):
    try:
        return _private(landmodels.get(key))
    except KeyError as error:
        raise HTTPException(404, "Model unavailable.") from error


@router.get("/models/{key}/source")
def model_source(key: str):
    from . import landlibrary
    try:
        item = landmodels.get(key)
        if item.get("ref"):
            original = landlibrary.resolve(item["ref"])
        else:
            original = _reference(Selection(key=item["key"], frame=item["frame"]))
        if not original:
            raise ValueError("Unavailable")
        return _private(original)
    except (KeyError, ValueError, RuntimeError, OSError, sqlite3.Error) as error:
        raise HTTPException(404, "Original unavailable.") from error


@router.post("/models")
def request_model(body: landmodels.Request, study: bool = False):
    try:
        return _private(landmodels.dovetail(body) if study else landmodels.request(body))
    except ValueError as error:
        raise HTTPException(400, "Check the model name and search term.") from error


@router.post("/models/{key}/build")
def build_model(key: str, revision: int):
    try:
        return _private(landmodels.build(key, revision))
    except KeyError as error:
        raise HTTPException(404, "Model unavailable.") from error
    except ValueError as error:
        raise HTTPException(409, "Model changed or geometry was invalid. Your request is saved.") from error
    except Exception as error:
        raise HTTPException(503, "Vira could not build this model. Your request is saved.") from error
