"""Contact photos: extract thumbnails from the local AddressBook stores and
map them to CRM person ids by shared email/phone. Deterministic sqlite reads;
thumbnails cached on disk and re-extracted whenever the AddressBook stores
change, so an updated contact photo reaches Vira without a restart.
"""
import shutil
import sqlite3
import subprocess
import threading
import time
from pathlib import Path

from . import runtimework

from . import data as crm
from . import fixtures, settings

AB_GLOB = Path.home() / "Library" / "Application Support" / "AddressBook" / "Sources"
CACHE = Path(__file__).resolve().parent.parent / "data" / "photo-cache"

# A second copy of each large photo for the avatars in lists: contact photos
# run to about 600 px a side and the largest avatar is 64 px, so a list of
# people held over 100 MB of decoded pictures. World keeps the full photo,
# because it zooms in. 256 covers 64 px on a 3x screen with room to spare.
SMALL_PX = 256


def _small(full):
    return CACHE / "small" / full.name


# how often the watcher re-stats the AddressBook stores for changes
RESCAN_S = 600

_index = {}
_built = threading.Event()


def _digits10(s):
    return crm.norm_digits(s)     # the CRM's canonical 10-digit norm


def _image_bytes(blob):
    """AddressBook thumbnails carry a small prefix before the real image data
    (a version byte, sometimes more). Slice to the JPEG/PNG signature."""
    for sig in (b"\xff\xd8\xff", b"\x89PNG"):
        i = blob.find(sig)
        if 0 <= i < 64:
            return blob[i:]
    return None


def _write_cache(pid, img):
    """Write/refresh one cached thumbnail. Rewrites when the bytes changed —
    an exists-check alone froze every avatar at its first extraction."""
    out = CACHE / f"{pid}.jpg"
    try:
        if out.exists() and out.read_bytes() == img:
            return out
    except OSError:
        pass
    out.write_bytes(img)
    return out


def _longest_side(src):
    res = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(src)],
                         capture_output=True, text=True, encoding="utf-8", timeout=30)
    sides = [int(line.split(":")[1]) for line in res.stdout.splitlines()
             if line.strip().startswith("pixel") and line.split(":")[1].strip().isdigit()]
    return max(sides, default=0)


def _write_small(src):
    """Keep SMALL's copy of one photo in step with it. A photo that is
    already small, or a machine without sips, has no copy and the full
    photo is served. Runs in the index build, never in a request."""
    out = _small(src)
    if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
        return
    out.unlink(missing_ok=True)           # never outlive the photo it was made from
    if not settings.IS_MAC or not shutil.which("sips") or _longest_side(src) <= SMALL_PX:
        return
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.stem + ".tmp.jpg")
    res = subprocess.run(["sips", "-Z", str(SMALL_PX), str(src), "--out", str(tmp)],
                         capture_output=True, text=True, encoding="utf-8", timeout=30)
    if res.returncode == 0 and tmp.exists():
        tmp.replace(out)
    else:
        tmp.unlink(missing_ok=True)


def _ab_stamp():
    """Newest mtime across the AddressBook stores (0.0 when none exist)."""
    return max((db.stat().st_mtime
                for db in AB_GLOB.glob("*/AddressBook-v22.abcddb")),
               default=0.0)


@runtimework.tracked("Contact photo indexing")
def build_index():
    """person_id -> cached thumbnail path. Safe to re-run. When a person's
    card exists in several AddressBook stores (On My Mac + iCloud), the most
    recently modified card wins — first-store-wins kept serving a photo the
    newer store had already replaced."""
    CACHE.mkdir(parents=True, exist_ok=True)
    handle_to_pid = crm._load()["by_handle"]
    best = {}                    # pid -> (card modification date, bytes)
    for db in AB_GLOB.glob("*/AddressBook-v22.abcddb"):
        try:
            con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
            rows = con.execute(
                """SELECT r.Z_PK, r.ZTHUMBNAILIMAGEDATA, r.ZMODIFICATIONDATE
                   FROM ZABCDRECORD r
                   WHERE r.ZTHUMBNAILIMAGEDATA IS NOT NULL""").fetchall()
            emails = {}
            for owner, addr in con.execute(
                    "SELECT ZOWNER, ZADDRESS FROM ZABCDEMAILADDRESS"):
                emails.setdefault(owner, []).append((addr or "").lower())
            phones = {}
            for owner, num in con.execute(
                    "SELECT ZOWNER, ZFULLNUMBER FROM ZABCDPHONENUMBER"):
                phones.setdefault(owner, []).append(_digits10(num))
            con.close()
        except sqlite3.Error:
            continue
        for pk, blob, mod in rows:
            pid = None
            for e in emails.get(pk, []):
                pid = handle_to_pid.get(e)
                if pid:
                    break
            if not pid:
                for ph in phones.get(pk, []):
                    pid = handle_to_pid.get(ph)
                    if pid:
                        break
            if not pid:
                continue
            img = _image_bytes(blob)
            if not img:
                continue
            mod = mod or 0.0
            if pid not in best or mod > best[pid][0]:
                best[pid] = (mod, img)
    for pid, (_mod, img) in best.items():
        try:
            _index[pid] = _write_cache(pid, img)
        except OSError:
            continue
    _built.set()
    for src in list(_index.values()):
        try:
            _write_small(src)
        except (OSError, ValueError, subprocess.SubprocessError):
            continue


def _watch_loop():
    """Build once, then rebuild whenever an AddressBook store's mtime moves —
    a synced contact-photo change lands within RESCAN_S without a restart."""
    stamp = _ab_stamp()
    build_index()
    while True:
        time.sleep(RESCAN_S)
        try:
            now = _ab_stamp()
            if now > stamp:
                stamp = now
                build_index()
        except Exception:  # noqa: BLE001 — never kill the watcher
            pass


def start_background_build():
    threading.Thread(target=_watch_loop, daemon=True, name="vira-photos").start()


def version(pid):
    """The version a list puts in a photo's address, "" without a photo. It
    moves whenever the photo does, because _write_cache rewrites the file only
    when the picture changed, and once more when the avatar copy is ready, so
    no browser keeps the full photo in its place. Ask when the list is sent,
    never store it."""
    p = photo_path(pid, small=True)
    try:
        return format(p.stat().st_mtime_ns, "x") if p else ""
    except OSError:
        return ""


def photo_path(pid, small=False):
    """The contact photo on disk, or None. `small` asks for the avatar copy
    and gets the full photo until one that matches it exists."""
    if settings.fixture_mode():
        return fixtures.avatar(pid)
    full = _index.get(pid)
    if not (full and full.exists()):
        full = CACHE / f"{pid}.jpg"
        if not full.exists():
            return None
    if small:
        copy = _small(full)
        try:
            if copy.stat().st_mtime >= full.stat().st_mtime:
                return copy
        except OSError:
            pass
    return full
