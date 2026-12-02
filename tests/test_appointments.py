"""Appointments (server/appointments.py): reminder texts and mail become one
calendar entry per appointment, with a travel buffer, in Today/Tomorrow.

Covers the deterministic parser (short-code SMS, booking-site mail, arrival
times, ranges, solicitations), the ledger's de-duplication of repeat
reminders and its cancellation/reschedule handling, the brief merge (a found
row plus a travel row, or an annotated calendar twin, and a meeting inside
the travel time flagged as a conflict), the join into brief._calendar so a
day with an appointment is never empty, and the calendar promotion through
calendarplan (one draft per appointment, the switch, a cancellation after
staging). Every source is patched: no chat.db, Calendar store or config.

Run: .venv/bin/python -m unittest tests.test_appointments
"""
import datetime as dt
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import appointments, brief, traveltime
from server import calendarplan as plans

# Fixed local dates, clear of any daylight-saving change; the machine's own
# zone is used throughout (no assistant_timezone), exactly as the brief does.
BASE = dt.datetime(2030, 10, 8, 9, 0).astimezone()          # message received
NOW = BASE.astimezone(dt.timezone.utc)


def _local(day, hour, minute=0):
    return dt.datetime(2030, 10, day, hour, minute).astimezone()


def _item(key, text, when=BASE, handle="29900", sender="Short code 29900", channel="imessage",
          subject=None):
    return {"key": key, "channel": channel, "handle": handle, "sender": sender,
            "subject": subject, "text": text, "when": when.isoformat()}


SMS_3DAY = ("Reminder: you have an appointment with Dr. Jane Roe at Example Medical Group "
            "on 10/10 at 2:30 PM. Reply C to confirm or call 212-555-0100 to cancel.")
SMS_1DAY = ("Example Medical Group: your appt with Dr. Roe is tomorrow, 10/10 at 2:30 PM. "
            "Location: 100 Example St, Suite 4.")
MAIL = ("Your appointment is confirmed. Dr. Jane Roe, Thursday, October 10 at 2:30 PM, "
        "100 Example St Suite 4. Manage it on the example booking site.")


class Fixture(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.cfg = {"assistant_enabled": True, "assistant_calendar_name": "Personal test",
                    "appointment_calendar_entries": True, "appointment_minutes": 60,
                    "appointment_travel_minutes": 30}
        for p in (mock.patch.object(appointments, "STORE", self.dir / "appointments.json"),
                  mock.patch.object(appointments, "_now", return_value=NOW),
                  mock.patch.object(appointments.settings, "raw", side_effect=lambda: dict(self.cfg)),
                  mock.patch.object(appointments.settings, "fixture_mode", return_value=False),
                  mock.patch.object(appointments.settings, "sandboxed", return_value=False),
                  mock.patch.dict(appointments._last_refresh, {"at": 0.0, "status": None}),
                  # No test reaches a real model; NameFromMessage patches its own answer.
                  mock.patch("server.suggest.complete", side_effect=RuntimeError("no model in tests"))):
            p.start()
            self.addCleanup(p.stop)

    def feed(self, *items):
        got = {"items": list(items), "status": {"imessage": "ok", "mail": "ok"}}
        with mock.patch.object(appointments.admininbox, "collect", return_value=got) as collect:
            out = appointments.scan()
        collect.assert_called_once_with(None, include_hidden=True)
        return out


class Parse(Fixture):
    def test_short_code_reminder(self):
        p = appointments.parse(SMS_3DAY, BASE.isoformat(), "Short code 29900")
        self.assertEqual(p["kind"], "booked")
        self.assertEqual(p["start"], _local(10, 14, 30))
        self.assertIsNone(p["end"])
        self.assertEqual(p["doctor"], "Dr. Jane Roe")
        self.assertEqual(p["org"], "Example Medical Group")
        self.assertIn(p["quote"], SMS_3DAY)
        self.assertIn("10/10 at 2:30 PM", p["quote"])
        self.assertFalse(p["virtual"])

    def test_booking_site_mail_with_month_name_and_no_year(self):
        p = appointments.parse(MAIL, BASE.isoformat(), "Example Booking")
        self.assertEqual(p["start"], _local(10, 14, 30))
        self.assertEqual(p["location"], "100 Example St Suite 4")
        self.assertEqual(p["org"], "Example Booking")

    def test_arrival_time_yields_to_the_visit_time(self):
        p = appointments.parse("Please arrive by 2:15 PM for your 2:30 PM appointment tomorrow.",
                               BASE.isoformat())
        self.assertEqual(p["start"], _local(9, 14, 30))
        p = appointments.parse("Reminder: arrive 15 minutes early for your 2:30 PM visit on 10/9.",
                               BASE.isoformat())
        self.assertEqual(p["start"], _local(9, 14, 30))

    def test_stated_range_gives_the_end(self):
        p = appointments.parse("Your cleaning is scheduled 10/9, 2:30 - 3:15 PM.", BASE.isoformat())
        self.assertEqual((p["start"], p["end"]), (_local(9, 14, 30), _local(9, 15, 15)))
        self.assertTrue(p["end_stated"])

    def test_solicitation_is_not_an_appointment(self):
        self.assertIsNone(appointments.parse(
            "Time to book your annual exam! Call us Mon-Fri 9am-5pm.", BASE.isoformat()))

    def test_no_time_or_no_appointment_word(self):
        self.assertIsNone(appointments.parse("Your appointment is on 10/10.", BASE.isoformat()))
        self.assertIsNone(appointments.parse("Your order ships 10/10 at 2 PM.", BASE.isoformat()))

    def test_spent_appointment_is_ignored(self):
        self.assertIsNone(appointments.parse(
            "Thanks for your visit on 10/2 at 3 PM. Rate us!", BASE.isoformat()))

    def test_video_visit_has_no_travel_buffer(self):
        p = appointments.parse("Your video visit with Dr. Roe is tomorrow at 9:00 AM.", BASE.isoformat())
        self.assertTrue(p["virtual"])
        self.assertEqual(appointments.travel_minutes(p), 0)
        self.assertEqual(appointments.travel_minutes({"virtual": False}), 30)

    def test_self_named_service_credentialed_clinician_and_stated_length(self):
        text = ("Hi, it's Example Care. You have an appointment with JANE Q ROE, MD on Thursday, "
                "October 10, 2030, at 3:30 PM. It may last up to 45 minutes.")
        p = appointments.parse(text, BASE.isoformat(), "Short code 29900")
        self.assertEqual((p["org"], p["doctor"]), ("Example Care", "Jane Q Roe, MD"))
        self.assertEqual((p["start"], p["end"]), (_local(10, 15, 30), _local(10, 16, 15)))
        self.assertEqual(appointments.title_for(p), "Appointment: Jane Q Roe, MD (Example Care)")
        p = appointments.parse("Example Care here. See you tomorrow at 3:30 PM; we will send your "
                               "visit link an hour before.", BASE.isoformat(), "Short code 29900")
        self.assertEqual(p["org"], "Example Care")
        self.assertTrue(p["virtual"])

    def test_cancellation_without_a_time(self):
        p = appointments.parse("Your appointment has been cancelled. Call to rebook.", BASE.isoformat())
        self.assertEqual(p, {"kind": "cancelled", "start": None})


class Ledger(Fixture):
    def test_repeat_reminders_and_mail_copy_are_one_appointment(self):
        out = self.feed(_item("a1", SMS_3DAY, when=BASE - dt.timedelta(days=2)),
                        _item("a2", SMS_1DAY),
                        _item("a3", MAIL, handle="no-reply@example.com", sender="Example Booking",
                              channel="email", subject="Appointment confirmed"))
        self.assertEqual(out["added"], 1)
        rows = appointments.upcoming()
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual([s["key"] for s in row["sources"]], ["a1", "a2", "a3"])
        self.assertEqual(row["title"], "Appointment: Dr. Jane Roe (Example Medical Group)")
        self.assertEqual(row["location"], "100 Example St, Suite 4")
        self.assertEqual(dt.datetime.fromisoformat(row["end"]), _local(10, 15, 30))
        # A second scan over the same messages changes nothing.
        self.assertEqual(self.feed(_item("a1", SMS_3DAY), _item("a2", SMS_1DAY))["added"], 0)
        self.assertEqual(len(appointments.upcoming()[0]["sources"]), 3)

    def test_cancellation_retires_and_a_newer_confirmation_rearms(self):
        self.feed(_item("a1", SMS_3DAY, when=BASE - dt.timedelta(days=1)),
                  _item("c1", "Your appointment on 10/10 at 2:30 PM has been cancelled."))
        self.assertEqual(appointments.upcoming(), [])
        self.assertEqual(appointments.upcoming(include_closed=True)[0]["status"], "cancelled")
        self.feed(_item("a2", SMS_1DAY, when=BASE + dt.timedelta(hours=2)))
        self.assertEqual(len(appointments.upcoming()), 1)

    def test_timeless_cancellation_retires_the_senders_one_appointment(self):
        self.feed(_item("a1", SMS_3DAY, when=BASE - dt.timedelta(days=1)),
                  _item("c1", "Your appointment has been cancelled."))
        self.assertEqual(appointments.upcoming(), [])

    def test_reschedule_supersedes_the_earlier_time(self):
        self.feed(_item("a1", SMS_3DAY, when=BASE - dt.timedelta(days=1)),
                  _item("r1", "Your appointment has been rescheduled to 10/11 at 9:00 AM."))
        rows = appointments.upcoming()
        self.assertEqual([dt.datetime.fromisoformat(r["start"]) for r in rows], [_local(11, 9)])
        old = [r for r in appointments.upcoming(include_closed=True) if r["status"] == "superseded"]
        self.assertEqual(len(old), 1)

    def test_dismiss(self):
        self.feed(_item("a1", SMS_3DAY))
        appt = appointments.upcoming()[0]
        appointments.dismiss(appt["id"])
        self.assertEqual(appointments.upcoming(), [])
        self.assertEqual(appointments.merge([], _local(10, 0).replace(tzinfo=None),
                                            _local(11, 0).replace(tzinfo=None)), [])


def _event(title, start, end, **extra):
    return dict({"title": title, "calendar": "Home", "family": False, "birthday": False,
                 "all_day": False, "start": start.replace(tzinfo=None).isoformat(),
                 "end": end.replace(tzinfo=None).isoformat(), "start_hm": "", "end_hm": "",
                 "conflict": False, "remote": False}, **extra)


DAY = (_local(10, 0).replace(tzinfo=None), _local(11, 0).replace(tzinfo=None))


class Merge(Fixture):
    def setUp(self):
        super().setUp()
        self.feed(_item("a1", SMS_3DAY))

    def test_found_row_and_travel_row(self):
        rows = appointments.merge([], *DAY)
        self.assertEqual([r["title"] for r in rows], [
            "Travel to Dr. Jane Roe (Example Medical Group)",
            "Appointment: Dr. Jane Roe (Example Medical Group)"])
        travel, appt = rows
        self.assertTrue(travel["travel"])
        self.assertEqual(travel["start"], _local(10, 14).replace(tzinfo=None).isoformat())
        self.assertTrue(appt["appointment_found"])
        self.assertEqual(appt["leave_by_hm"], "2:00 PM")
        self.assertEqual(appt["busy_end"], _local(10, 16).replace(tzinfo=None).isoformat())

    def test_calendar_twin_is_annotated_not_duplicated(self):
        twin = _event("Dr Roe", _local(10, 14, 30), _local(10, 15, 30))
        rows = appointments.merge([twin], *DAY)
        appts = [r for r in rows if not r.get("travel")]
        self.assertEqual(len(appts), 1)
        self.assertTrue(appts[0]["appointment"])
        self.assertNotIn("appointment_found", appts[0])
        self.assertEqual(appts[0]["leave_by_hm"], "2:00 PM")

    def test_unrelated_event_at_the_same_time_is_not_a_twin(self):
        other = _event("Quarterly planning", _local(10, 14, 30), _local(10, 15, 30))
        rows = appointments.merge([other], *DAY)
        self.assertTrue(any(r.get("appointment_found") for r in rows))

    def test_meeting_in_the_travel_time_is_a_conflict(self):
        meeting = _event("Team sync", _local(10, 13, 45), _local(10, 14, 15))
        rows = brief._flag_conflicts(appointments.merge([meeting], *DAY))
        by_title = {r["title"]: r for r in rows}
        self.assertTrue(by_title["Team sync"]["conflict"])
        self.assertTrue(by_title["Appointment: Dr. Jane Roe (Example Medical Group)"]["conflict"])
        self.assertFalse(by_title["Travel to Dr. Jane Roe (Example Medical Group)"]["conflict"])

    def test_cancelled_appointment_tags_its_calendar_twin(self):
        self.feed(_item("c1", "Your appointment on 10/10 at 2:30 PM has been cancelled.",
                        when=BASE + dt.timedelta(hours=1)))
        twin = _event("Appointment: Dr. Jane Roe (Example Medical Group)",
                      _local(10, 14, 30), _local(10, 15, 30))
        rows = appointments.merge([twin], *DAY)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["appointment_status"], "cancelled")


class BriefJoin(Fixture):
    """The idea's acceptance test: the brief never says nothing scheduled on
    a day whose only appointment lives in a text."""

    def test_tomorrow_shows_the_appointment(self):
        self.feed(_item("a1", SMS_3DAY))
        bounds = {0: (_local(9, 0).replace(tzinfo=None), DAY[0]), 1: DAY}
        with mock.patch.object(brief, "_day_bounds", side_effect=lambda o: bounds.get(o, DAY)), \
                mock.patch.object(brief, "_occurrences", return_value=[]), \
                mock.patch.object(brief, "_m365_events",
                                  return_value={"today": [], "tomorrow": [], "status": None}), \
                mock.patch.object(appointments, "refresh", return_value="ok"):
            cal = brief._calendar()
        self.assertEqual(cal["today"], [])
        titles = [e["title"] for e in cal["tomorrow"]]
        self.assertIn("Appointment: Dr. Jane Roe (Example Medical Group)", titles)
        self.assertEqual(cal["appointments"], "ok")


class Promotion(Fixture):
    def setUp(self):
        super().setUp()
        self.path = self.dir / "calendar-plans.json"
        for p in (mock.patch.object(plans, "STORE", self.path),
                  mock.patch.object(plans, "_now", return_value=NOW),
                  mock.patch.object(plans.settings, "IS_MAC", True),
                  mock.patch.object(plans, "_destination_cache", {"at": 0, "value": None}),
                  mock.patch.object(plans, "_metadata_native", return_value={"calendars": [
                      {"id": "calendar-test", "native_id": "calendar-test", "name": "Personal test",
                       "writable": True, "is_default": True}], "default_id": "calendar-test"}),
                  mock.patch.object(appointments, "_on_calendar", return_value=False)):
            p.start()
            self.addCleanup(p.stop)
        self.create = mock.patch.object(plans, "_calendar_create", return_value={"uid": "evt-1"}).start()
        self.addCleanup(mock.patch.stopall)
        self.feed(_item("a1", SMS_3DAY, when=BASE - dt.timedelta(days=1)), _item("a2", SMS_1DAY))

    def tick(self):
        with mock.patch.object(appointments.admininbox, "collect",
                               return_value={"items": [], "status": {}}):
            return appointments.tick()

    def test_one_entry_for_repeat_reminders_with_travel_note(self):
        out = self.tick()
        self.assertEqual(out["created"], 1)
        self.create.assert_called_once()
        draft = self.create.call_args[0][0]
        self.assertEqual(draft["schedule_kind"], "appointment")
        self.assertEqual(draft["attendees"], [])
        self.assertEqual(dt.datetime.fromisoformat(draft["start"]), _local(10, 14, 30))
        description = plans._description(draft)
        self.assertIn("Leave by 2:00 PM (30-minute travel buffer)", description)
        self.assertIn("2 reminders for this appointment were merged", description)
        self.assertIn("no end time", description)
        # The next pass writes nothing again.
        self.assertEqual(self.tick()["created"], 0)
        self.create.assert_called_once()

    def test_switch_off_keeps_a_suggestion(self):
        self.cfg["appointment_calendar_entries"] = False
        out = self.tick()
        self.assertEqual(out["created"], 0)
        self.create.assert_not_called()
        drafts = plans.list_drafts()
        self.assertEqual(len(drafts), 1)
        self.assertEqual(drafts[0]["status"], "blocked")
        self.assertIn("Automatic appointment entries are off", drafts[0]["reason"])
        # An explicit owner click still creates it.
        self.assertEqual(plans.create_owner_event(drafts[0]["id"], automatic=False)["status"], "created")

    def test_cancelled_after_staging_is_never_written(self):
        self.cfg["appointment_calendar_entries"] = False
        self.tick()
        draft_id = plans.list_drafts()[0]["id"]
        self.feed(_item("c1", "Your appointment on 10/10 at 2:30 PM has been cancelled.",
                        when=BASE + dt.timedelta(hours=1)))
        out = plans.create_owner_event(draft_id, automatic=False)
        self.assertEqual(out["status"], "blocked")
        self.assertIn("cancelled", out["reason"])
        self.create.assert_not_called()

    def test_already_on_the_calendar_stages_nothing(self):
        with mock.patch.object(appointments, "_on_calendar", return_value=True):
            out = self.tick()
        self.assertEqual(out["staged"], 0)
        self.assertEqual(plans.list_drafts(include_closed=True), [])

    def test_travel_buffer_is_busy_for_work_block_planning(self):
        # A 30-minute block wanted at 13:55 cannot sit in the 14:00 travel
        # time, the 14:30-15:30 visit, or the 15:30-16:00 trip back.
        self.cfg["appointment_calendar_entries"] = False
        self.tick()
        later = _local(10, 13, 50).astimezone(dt.timezone.utc)
        with mock.patch.object(plans, "_now", return_value=later), \
                mock.patch.object(plans, "_calendar_busy", return_value=[]):
            slot = plans._free_slot(_local(10, 23))
        self.assertEqual(slot[0], _local(10, 16))


class ParseFixes(Fixture):
    def test_newsletter_link_is_not_a_visit(self):
        text = ("Live Piano This Thursday. Join us this Thursday, October 10, for live piano, "
                "5:45-8:45 PM. Example Bistro VISIT OUR WEBSITE 1 Example St, Exampletown, MA 02446")
        self.assertIsNone(appointments.parse(text, BASE.isoformat(), "Example Bistro"))

    def test_bare_hour_opens_a_range(self):
        p = appointments.parse("Reminder: Thursday, October 10th will be our class morning "
                               "from 9-9:20am. We begin the visit at the main entrance.", BASE.isoformat())
        self.assertEqual((p["start"], p["end"]), (_local(10, 9, 0), _local(10, 9, 20)))
        p = appointments.parse("Your session is on 10/10 from 5-6pm.", BASE.isoformat())
        self.assertEqual((p["start"], p["end"]), (_local(10, 17, 0), _local(10, 18, 0)))

    def test_street_keeps_its_town(self):
        p = appointments.parse("Your appointment is confirmed for 10/10 at 2 PM at "
                               "12 Example Ave, Exampletown, MA 02446.", BASE.isoformat())
        self.assertEqual(p["location"], "12 Example Ave, Exampletown, MA 02446")

    def test_subject_names_what_it_is(self):
        self.assertEqual(appointments.subject_what("Spring Concert Rehearsal Reminder"),
                         "Spring Concert Rehearsal")
        self.assertEqual(appointments.subject_what("Re: Spring Concert"), "Spring Concert")
        self.assertEqual(appointments.subject_what("Your next visit is in 3 days"), "")
        row = {"what": "Spring Concert Rehearsal", "org": "Jane Example via ParentSquare"}
        self.assertEqual(appointments.title_for(row), "Spring Concert Rehearsal, Jane Example (ParentSquare)")


def _raw(minutes, *candidates):
    return {"minutes": minutes, "km": 1.0, "candidates": list(candidates)}


def _cand(name, lat, lon, address=""):
    return {"name": name, "lat": lat, "lon": lon, "address": address}


class TravelJudge(Fixture):
    def test_far_place_is_a_day_of_travel(self):
        out = traveltime.judge(_raw(194, _cand("329 Example St", 42.3, -71.1,
                                               "329 Example St, Springfield, MA 02446, United States")),
                               "329 Example St, Springfield, MA 02446")
        self.assertEqual(out["status"], "far")
        self.assertEqual(out["flag"], "Springfield, MA? This needs a day of travel (3 h 14 min by car)")

    def test_same_name_far_apart_is_ambiguous_unless_the_state_is_given(self):
        raw = _raw(30, _cand("Main Street Diner", 41.0, -73.7), _cand("Main Street Diner", 42.3, -71.1))
        self.assertEqual(traveltime.judge(raw, "Main Street Diner")["status"], "ambiguous")
        self.assertEqual(traveltime.judge(raw, "Main Street Diner, Exampletown, NY")["status"], "ok")

    def test_near_drive_and_nothing_found(self):
        self.assertEqual(traveltime.judge(_raw(22.5, _cand("Clinic", 41.0, -73.7)), "Clinic")["minutes"], 22.5)
        self.assertEqual(traveltime.judge(_raw(None), "Nowhere")["status"], "not_found")

    def test_lookup_caches_answers_but_never_a_failure(self):
        self.cfg["home_address"] = "1 Home St, Exampletown, NY"
        with mock.patch.object(traveltime, "CACHE", self.dir / "tt.json"), \
                mock.patch.object(traveltime, "_ask", side_effect=RuntimeError("offline")) as ask:
            self.assertEqual(traveltime.lookup("Clinic")["status"], "failed")
            self.assertEqual(traveltime.lookup("Clinic")["status"], "failed")
            self.assertEqual(ask.call_count, 2)
            ask.side_effect = None
            ask.return_value = _raw(20, _cand("Clinic", 41.0, -73.7))
            self.assertEqual(traveltime.lookup("Clinic")["status"], "ok")
            self.assertEqual(traveltime.lookup("Clinic")["status"], "ok")
            self.assertEqual(ask.call_count, 3)


class DriveTime(Fixture):
    """With a home address, each appointment gets the drive to its own place."""

    def setUp(self):
        super().setUp()
        self.cfg["home_address"] = "1 Home St, Exampletown, NY"
        for p in (mock.patch.object(appointments.settings, "IS_MAC", True),
                  mock.patch.object(traveltime, "CACHE", self.dir / "tt.json")):
            p.start()
            self.addCleanup(p.stop)
        self.feed(_item("a1", SMS_1DAY))

    def lookup(self, raw):
        with mock.patch.object(traveltime, "_ask", return_value=raw) as ask:
            appointments.fill_travel()
        return ask

    def test_real_drive_sets_the_leave_by_time(self):
        ask = self.lookup(_raw(41, _cand("Example Medical Group", 41.0, -73.7)))
        self.assertEqual(ask.call_args[0][1], "100 Example St, Suite 4")
        rows = appointments.merge([], *DAY)
        drive, appt = rows
        self.assertEqual(appt["travel_minutes"], 45)       # 41 rounded up to five
        self.assertEqual(appt["leave_by_hm"], "1:45 PM")
        self.assertEqual(drive["title"], "Drive to Example Medical Group")

    def test_far_place_gets_a_flag_and_no_leave_by_time(self):
        self.lookup(_raw(200, _cand("100 Example St", 42.3, -71.1, "100 Example St, Springfield, MA")))
        rows = appointments.merge([], *DAY)
        self.assertEqual(len(rows), 1)                     # no travel row
        self.assertEqual(rows[0]["leave_by_hm"], "")
        self.assertTrue(rows[0]["travel_flag"].startswith("Springfield, MA? This needs a day of travel"))

    def test_no_place_and_not_yet_looked_up_print_no_leave_by(self):
        appt = appointments.upcoming()[0]
        self.assertEqual((appt["travel_status"], appt["travel_minutes"]), ("pending", 0))
        self.feed(_item("b1", "Reminder: your visit is on 10/10 at 9 AM.", handle="29901"))
        other = [a for a in appointments.upcoming() if a["id"] != appt["id"]][0]
        self.assertEqual((other["travel_status"], other["travel_minutes"]), ("no_place", 0))

    def test_video_visit_has_no_drive(self):
        self.feed(_item("v1", "Your video visit with Dr. Roe is on 10/10 at 9:00 AM.", handle="29902"))
        video = [a for a in appointments.upcoming() if a["virtual"]][0]
        self.assertEqual((video["travel_status"], video["travel_minutes"]), ("virtual", 0))

    def test_school_platform_uses_the_school_place(self):
        self.cfg["places"] = ["school: 5 School Rd, Exampletown, NY"]
        self.feed(_item("s1", "Reminder: this Thursday, October 10th is our class morning from "
                              "9-9:20am; we begin the visit at the main entrance.",
                        sender="Jane Example via ParentSquare", handle="school@example.com",
                        channel="email", subject="Class Morning Reminder"))
        row = [a for a in appointments.upcoming() if "ParentSquare" in a["org"]][0]
        self.assertEqual(row["where"], "5 School Rd, Exampletown, NY")
        self.assertEqual(row["title"], "Class Morning, Jane Example (ParentSquare)")


class NameFromMessage(Fixture):
    def setUp(self):
        super().setUp()
        self.cfg.update(assistant_kids_names="Ava, Ben", places=["school: 5 School Rd, Exampletown, NY"])
        self.feed(_item("s1", "Reminder: Ava's parent-teacher conference with Ms. Example is on "
                              "10/10 at 3:00 PM in room 12.", sender="Jane Example via ParentSquare",
                        handle="school@example.com", channel="email", subject="Conference"),
                  _item("n1", "Join us for our Tasting Night session on 10/10 at 6 PM! "
                              "12 Example Ave, Exampletown, MA 02446", sender="Example Bistro",
                        handle="news@example.com", channel="email", subject="Tasting Night"))
        self.ids = {a["org"]: a["id"] for a in appointments.upcoming()}

    def name(self, items):
        import json
        with mock.patch("server.suggest.complete", return_value=json.dumps({"items": items})), \
                mock.patch.object(appointments.modelbudget, "context_chars", return_value=10**6), \
                mock.patch("server.calendarplan.dismiss") as dismiss:
            out = appointments.fill_names()
        return out, dismiss

    def test_named_from_the_body_and_grounded(self):
        school, bistro = self.ids["Jane Example via ParentSquare"], self.ids["Example Bistro"]
        out, _ = self.name([
            {"id": school, "is_appointment": True, "for": "Ava", "what": "Conference with Ms. Example",
             "place": "1 Invented Rd", "place_ref": "school", "virtual": False},
            {"id": bistro, "is_appointment": False, "for": "Zed", "what": "Tasting night",
             "place": "12 Example Ave, Exampletown, MA 02446", "place_ref": "", "virtual": False}])
        self.assertEqual(out, "named 2 of 2")
        rows = {a["id"]: a for a in appointments.upcoming(include_closed=True)}
        self.assertEqual(rows[school]["title"], "Ava: Conference with Ms. Example, at school")
        self.assertEqual(rows[school]["named"]["place"], "")       # not in the message: dropped
        self.assertEqual(rows[school]["where"], "5 School Rd, Exampletown, NY")
        self.assertIn("Appointment: Jane Example via ParentSquare", rows[school]["old_titles"])
        self.assertEqual(rows[bistro]["status"], "ignored")
        self.assertEqual(rows[bistro]["named"]["for"], "")          # not one of the children
        # Named once: the next pass has nothing to do until a new message arrives.
        self.assertEqual(appointments.fill_names(), "nothing to name")

    def test_calendar_entry_under_the_old_name_shows_the_new_one(self):
        school, bistro = self.ids["Jane Example via ParentSquare"], self.ids["Example Bistro"]
        self.name([{"id": school, "is_appointment": True, "for": "Ava",
                    "what": "Conference with Ms. Example", "place": "", "place_ref": "school"},
                   {"id": bistro, "is_appointment": False, "what": "Tasting night"}])
        old = _event("Appointment: Jane Example via ParentSquare", _local(10, 15), _local(10, 16))
        ad = _event("Appointment: Example Bistro", _local(10, 18), _local(10, 19))
        rows = appointments.merge([old, ad], *DAY)
        by_start = {r["start"]: r for r in rows if not r.get("travel")}
        self.assertEqual(by_start[old["start"]]["title"], "Ava: Conference with Ms. Example, at school")
        self.assertEqual(by_start[ad["start"]]["appointment_status"], "not an appointment")

    def test_model_down_keeps_the_rule_names(self):
        self.assertTrue(appointments.fill_names().startswith("model unavailable"))
        self.assertEqual(appointments.upcoming()[0]["status"], "upcoming")


class RenameWrittenEntry(Promotion):
    def test_entry_already_written_is_renamed_once(self):
        self.tick()
        appt_id = appointments.upcoming()[0]["id"]
        with appointments.locked(appointments.STORE):
            state = appointments._read()
            state["appointments"][appt_id]["named"] = {
                "fp": appointments._fingerprint(state["appointments"][appt_id]),
                "title": "Dental cleaning, at Example Medical Group", "what": "Dental cleaning"}
            appointments.jsonstore.write_atomic(appointments.STORE, state)
        done = mock.Mock(returncode=0, stdout='{"uid": "evt-1"}', stderr="")
        with mock.patch.object(plans.subprocess, "run", return_value=done) as run:
            self.assertEqual(self.tick()["renamed"], 1)
            self.assertEqual(self.tick()["renamed"], 0)
        run.assert_called_once()
        import json
        payload = json.loads(run.call_args[0][0][-1])
        self.assertEqual(payload["title"], "Dental cleaning, at Example Medical Group")
        self.assertEqual(payload["marker"], "Vira personal event: " + plans.list_drafts(include_closed=True)[0]["id"])


if __name__ == "__main__":
    unittest.main()
