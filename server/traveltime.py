"""Drive times from home to a place a message names, from Apple Maps.

Appointments (server/appointments.py) used to put the same 30-minute buffer
before every in-person visit, so a restaurant three and a half hours away
got "leave by 5:15 PM". This module asks Apple Maps on this Mac for the
real drive from the `home_address` setting to the place, and judges the
answer:

  ok          a drive time the brief can turn into a leave-by time;
  far         longer than `appointment_far_minutes`: a day of travel, so
              the brief flags the place instead of printing a leave-by time;
  ambiguous   the name matches places far apart ("Springfield" with no state)
              and the message does not say which;
  not_found   Apple Maps knows no such place;
  failed / unavailable
              the helper could not answer (not a Mac, no Swift compiler,
              no network). Never cached: a failed read is not a fact.

The work is done by macos/traveltime/traveltime.swift, compiled once with
swiftc into data/bin (keyed by the source's hash, so a changed helper is
rebuilt). Apple Maps is the only service asked; the home address and the
place go to it and nowhere else. Answers are cached in
data/travel-times.json, a rebuildable cache (not in backup.FILES).
"""

import hashlib
import json
import math
import re
import shutil
import subprocess
import time

from . import jsonstore, settings
from .filelock import locked

HELPER_SRC = settings.ROOT / "macos" / "traveltime" / "traveltime.swift"
BIN_DIR = settings.ROOT / "data" / "bin"
CACHE = settings.ROOT / "data" / "travel-times.json"
# A drive time changes with roads, not with the hour, so two weeks is
# fresh enough; the cap keeps the file to the places of recent weeks.
CACHE_DAYS = 14
CACHE_CAP = 300
# The helper waits up to 20 s on each of its three Apple Maps calls.
HELPER_TIMEOUT_S = 75
# swiftc on a cold toolchain took about 7 s on an Apple-silicon Mac; three
# minutes leaves room for a slow first run without hanging the pass forever.
COMPILE_TIMEOUT_S = 180
# Two matches farther apart than this are different places, not two
# entrances of one ("Springfield" MA and IL are about 1,400 km apart).
AMBIGUOUS_KM = 40
# "MA", "MA 02446" or a ZIP: the message already said which town it meant.
STATED_RX = re.compile(r",\s*[A-Z]{2}\b|\b\d{5}(?:-\d{4})?\b")


def far_minutes():
    value = settings.get("appointment_far_minutes")
    return value if type(value) is int and 30 <= value <= 1440 else 120


def home():
    return (settings.get("home_address") or "").strip()


def _km(a, b):
    """Great-circle distance between two {"lat", "lon"} points."""
    lat1, lat2 = math.radians(a["lat"]), math.radians(b["lat"])
    dlat, dlon = lat2 - lat1, math.radians(b["lon"] - a["lon"])
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371 * 2 * math.asin(min(1.0, math.sqrt(h)))


def span(minutes):
    """194 -> "3 h 15 min"; 40 -> "40 min"."""
    minutes = int(round(minutes))
    hours, rest = divmod(minutes, 60)
    if not hours:
        return f"{rest} min"
    return f"{hours} h" + (f" {rest} min" if rest else "")


def _town(name):
    """"329 Example St, Springfield, MA 02446, United States" -> "Springfield, MA"."""
    parts = [p.strip() for p in name.split(",") if p.strip() and p.strip() != "United States"]
    if len(parts) >= 2:
        return f"{parts[-2]}, {parts[-1].split()[0]}"
    return name


def judge(raw, place):
    """The helper's raw answer -> {status, minutes, km, place, note}."""
    candidates = [c for c in (raw.get("candidates") or [])
                  if isinstance(c, dict) and isinstance(c.get("lat"), (int, float))
                  and isinstance(c.get("lon"), (int, float))]
    if not candidates:
        return {"status": "not_found", "minutes": None, "km": None, "place": "",
                "flag": f"{place}? Apple Maps cannot find it",
                "note": f'Apple Maps found no place called "{place}". Where is it?'}
    best = candidates[0]
    name = str(best.get("name") or place)[:120]
    apart = [c for c in candidates[1:3] if _km(best, c) > AMBIGUOUS_KM]
    if apart and not STATED_RX.search(place):
        names = "; ".join(str(c.get("name") or "")[:60] for c in [best] + apart)
        return {"status": "ambiguous", "minutes": None, "km": None, "place": name,
                "flag": f"Which {place}? More than one place has this name",
                "note": f'"{place}" could be more than one place ({names}). Which one?'}
    minutes = raw.get("minutes")
    if not isinstance(minutes, (int, float)):
        return {"status": "failed", "minutes": None, "km": None, "place": name,
                "note": "Apple Maps found the place but no drive to it"
                        + (f": {raw['route_error']}" if raw.get("route_error") else ".")}
    km = raw.get("km") if isinstance(raw.get("km"), (int, float)) else None
    if minutes > far_minutes():
        return {"status": "far", "minutes": round(minutes, 1), "km": km, "place": name,
                "flag": f"{_town(str(best.get('address') or name))}? This needs a day of travel "
                        f"({span(minutes)} by car)",
                "note": f"{name}? That is about {span(minutes)} away by car, so this needs "
                        "a day of travel, not a leave-by time. Check the place."}
    return {"status": "ok", "minutes": round(minutes, 1), "km": km, "place": name, "note": ""}


# ---------- the helper ----------

def _helper():
    """Path to the compiled helper, building it when the source changed."""
    if not settings.IS_MAC:
        raise RuntimeError("Drive times need Apple Maps, which is only on a Mac.")
    source = HELPER_SRC.read_bytes()
    target = BIN_DIR / ("traveltime-" + hashlib.sha256(source).hexdigest()[:12])
    if target.exists():
        return target
    swiftc = shutil.which("swiftc")
    if not swiftc:
        raise RuntimeError("Drive times need the Swift compiler (xcode-select --install).")
    BIN_DIR.mkdir(parents=True, exist_ok=True)
    partial = target.with_suffix(".building")
    done = subprocess.run([swiftc, "-O", "-suppress-warnings", str(HELPER_SRC), "-o", str(partial)],
                          capture_output=True, text=True, encoding="utf-8",
                          timeout=COMPILE_TIMEOUT_S)
    if done.returncode or not partial.exists():
        raise RuntimeError("Could not build the drive-time helper: "
                           + (done.stderr.strip()[-300:] or "swiftc failed"))
    partial.replace(target)
    for old in BIN_DIR.glob("traveltime-*"):
        if old != target:
            old.unlink(missing_ok=True)
    return target


def _ask(origin, place):
    done = subprocess.run([str(_helper()), origin, place], capture_output=True, text=True,
                          encoding="utf-8", timeout=HELPER_TIMEOUT_S)
    try:
        out = json.loads(done.stdout or "{}")
    except ValueError:
        out = {}
    if done.returncode or not isinstance(out, dict) or out.get("error"):
        raise RuntimeError((out.get("error") if isinstance(out, dict) else "")
                           or done.stderr.strip()[-300:] or "the drive-time helper failed")
    return out


# ---------- cache ----------

def _key(origin, place):
    return hashlib.sha256(f"{origin}\n{place}".lower().encode("utf-8")).hexdigest()[:24]


def _cached(key):
    row = (jsonstore.read(CACHE, {}) or {}).get(key)
    if isinstance(row, dict) and time.time() - row.get("at", 0) < CACHE_DAYS * 86400:
        return row.get("result")
    return None


def _remember(key, result):
    with locked(CACHE):
        state = jsonstore.read(CACHE, {}) or {}
        state[key] = {"at": int(time.time()), "result": result}
        if len(state) > CACHE_CAP:
            state = dict(sorted(state.items(), key=lambda kv: kv[1].get("at", 0))[-CACHE_CAP:])
        jsonstore.write_atomic(CACHE, state, indent=1, ensure_ascii=False)


def lookup(place):
    """The judged drive from home to `place`. Never raises."""
    origin, place = home(), (place or "").strip()
    if not origin:
        return {"status": "no_home", "minutes": None, "km": None, "place": "",
                "note": "Set your home address in Config > Calendar for drive times."}
    if not place:
        return {"status": "not_found", "minutes": None, "km": None, "place": "",
                "note": "The message names no place."}
    if settings.fixture_mode():
        return {"status": "unavailable", "minutes": None, "km": None, "place": "",
                "note": "Drive times are off in a sample-data instance."}
    key = _key(origin, place)
    hit = _cached(key)
    if hit:
        return hit
    try:
        result = judge(_ask(origin, place), place)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        status = "unavailable" if not settings.IS_MAC else "failed"
        return {"status": status, "minutes": None, "km": None, "place": "",
                "note": f"No drive time: {str(exc)[:200]}"}
    if result["status"] != "failed":
        _remember(key, result)
    return result


def main(argv=None):
    import sys
    args = list(sys.argv[1:] if argv is None else argv)
    if not args:
        print("usage: python -m server.traveltime <place>")
        return 2
    print(json.dumps(lookup(" ".join(args)), indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
