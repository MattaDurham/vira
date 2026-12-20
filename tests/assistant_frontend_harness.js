"use strict";

// Run the shipped script against a small DOM and mocked HTTP boundary. No
// real sources, notification channels or calendars are available here.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.parentNode = null;
    this.dataset = {}; this.attributes = {}; this.listeners = {};
    this.className = ""; this.textContent = ""; this.style = {};
    this.disabled = false; this.open = false;
    this.classList = { add() {}, remove() {}, contains: (cls) => this.className.split(" ").includes(cls) };
  }
  appendChild(child) {
    child.remove(); this.children.push(child); child.parentNode = this; return child;
  }
  prepend(child) {
    child.remove(); this.children.unshift(child); child.parentNode = this;
  }
  insertBefore(child, at) {
    child.remove(); this.children.splice(this.children.indexOf(at), 0, child); child.parentNode = this; return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((n) => n !== this);
    this.parentNode = null;
  }
  replaceChildren() { this.children.forEach((n) => { n.parentNode = null; }); this.children = []; }
  get childElementCount() { return this.children.length; }
  get parentElement() { return this.parentNode; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
  async emit(name) {
    for (const fn of this.listeners[name] || []) await fn({ preventDefault() {} });
  }
  querySelectorAll(selector) {
    const out = [];
    const matches = (n) => selector === "[data-assistant-id]" ? !!n.dataset.assistantId
      : selector.startsWith(".") ? n.className.split(" ").includes(selector.slice(1))
      : selector === n.tag;
    const visit = (n) => n.children.forEach((c) => { if (matches(c)) out.push(c); visit(c); });
    visit(this); return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getClientRects() { return [1]; }
  scrollIntoView(options) { this.scroll = options; }
}

const host = new Element("section"), pane = new Element("div");
const fixture = {
  enabled: true, active: true, worker_running: true, notification_ready: true,
  instance: { kind: "branch", id: "ui-test", url: "http://localhost:8392" }, fixture: false, last_success: "2030-01-01T12:00:00+00:00",
  settings: { assistant_enabled: true, assistant_contact_updates: true,
    mail_body_index: false,
    assistant_notify: false, assistant_quiet_start: 22, assistant_quiet_end: 8,
    assistant_timezone: "", assistant_notify_daily_cap: 3, assistant_stale_days: 3,
    assistant_due_soon_hours: 24, assistant_catchup_days: 14,
    assistant_calendar_work_start: 9, assistant_calendar_work_end: 17,
    assistant_calendar_block_minutes: 30,
    assistant_calendar_id: "", assistant_calendar_name: "Personal", assistant_calendar_auto_create: false },
  reminders: [{ id: "r1", status: "open", person_id: "sample", person_name: "Example Contact",
    owed_by: "me", what: "Send the agenda", priority: "high", due: "2030-01-01",
    evidence: [{ quote: "I will send the agenda tomorrow", channel: "email", when: "2029-12-31" }] }],
  calendar: { destinations: { available: true, default_id: "personal-id", selection: "configured_name",
    selected: { id: "personal-id", name: "Personal", writable: true, is_default: true },
    calendars: [{ id: "personal-id", name: "Personal", writable: true, is_default: true },
      { id: "work-id", name: "Work", writable: true, is_default: false },
      { id: "holidays-id", name: "Holidays", writable: false, is_default: false }] },
    drafts: [{ id: "c1", title: "Plan the week", status: "suggested",
    owner_only: true, start: "2030-01-02T10:00:00+00:00", end: "2030-01-02T11:00:00+00:00",
    can_create: true, can_export: true, attendees: [], quote: "Block my calendar tomorrow from 10am to 11am" },
  { id: "c2", title: "Meet Example Contact", status: "suggested", owner_only: false,
    attendees: ["Example Contact"], can_create: false, can_export: true }] },
  contact: { index_available: false, mail_body_index: false, errors: [] },
  coverage: ["Email body indexing is off."],
};
let snapshot = structuredClone(fixture), getError = "", actionResult = null, tick;
let requests = [], posts = [], opened = [];
let mailResponse = {}, mailError = "", mailGate = null, clipboardError = "";
const copied = [];
const document = { hidden: false, createElement: (tag) => new Element(tag),
  querySelector: (selector) => selector === "#assistant-body" ? host : selector === "#attention-day-pane" ? pane : null };
const context = vm.createContext({ document, URL, URLSearchParams,
  navigator: { clipboard: { writeText: async (value) => {
    if (clipboardError) throw Error(clipboardError);
    copied.push(value);
  } } },
  window: { matchMedia: () => ({ matches: true }) },
  setInterval: (callback) => { tick = callback; }, setTimeout: () => {},
  api: async (url) => { requests.push(url); if (getError) throw Error(getError);
    if (url.startsWith("/api/mail/message?")) {
      if (mailGate) await mailGate;
      if (mailError) throw Error(mailError);
      return structuredClone(mailResponse);
    }
    return structuredClone(url.startsWith("/api/assistant/calendars") ? snapshot.calendar.destinations : snapshot); },
  post: async (url, data) => {
    posts.push({ url, data: JSON.parse(JSON.stringify(data)) });
    if (url.endsWith("/config")) { snapshot.settings = { ...snapshot.settings, ...data }; return structuredClone(snapshot.settings); }
    if (data.action === "done" || data.action === "snooze") {
      snapshot.reminders = [];
      return { status: data.action === "done" ? "closed" : "snoozed" };
    }
    if (data.action === "date") {
      snapshot.reminders[0] = { ...snapshot.reminders[0], deadline_review: null, due: data.due, stage: "due" };
      return { id: snapshot.reminders[0].id, status: "open", due: data.due };
    }
    snapshot.calendar.drafts[0] = { ...snapshot.calendar.drafts[0], ...actionResult };
    return actionResult;
  },
  openPerson: (id) => opened.push(id), openApp: (id) => opened.push(id), refreshAlerts() {},
});
const root = path.resolve(__dirname, "..");
vm.runInContext(fs.readFileSync(path.join(root, "static", "assistant.js"), "utf8"), context);
const ui = context.window.ViraAssistant;
const text = (n = host) => [n.textContent, ...n.children.map(text)].join(" ");
const button = (label, parent = host) => parent.querySelectorAll("button").find((n) => n.textContent === label);
const field = (name) => [...host.querySelectorAll("input"), ...host.querySelectorAll("select")].find((n) => n.name === name);
const card = (id) => host.querySelectorAll("[data-assistant-id]").find((n) => n.dataset.assistantId === id);

// A second copy of the screen, drawn from `read()` on each load.
function screen(read) {
  const body = new Element("section");
  const box = vm.createContext({ URL, URLSearchParams, navigator: {},
    document: { hidden: false, createElement: (tag) => new Element(tag),
      querySelector: (s) => s === "#assistant-body" ? body : s === "#attention-day-pane" ? new Element("div") : null },
    window: { matchMedia: () => ({ matches: true }) }, setInterval() {}, setTimeout() {},
    api: async () => structuredClone(read()), post: async () => ({ status: "suggested", reason: "Still blocked" }),
    openPerson() {}, openApp() {} });
  vm.runInContext(fs.readFileSync(path.join(root, "static", "assistant.js"), "utf8"), box);
  return { body, ui: box.window.ViraAssistant };
}
const drawn = (n) => [n.tag, n.className, n.textContent, n.disabled, n.open, n.href, n.value,
  n.dataset.assistantId, n.attributes, n.children.map(drawn)];

// A poll redraws only what changed, and nothing on screen goes stale: every
// single value in the answer is changed in turn, and the screen that was
// already up must read exactly like one drawn from scratch.
async function redraws() {
  const full = structuredClone(fixture);
  Object.assign(full, { last_run: "2030-01-01T12:00:00Z", last_error: "Scan failed" });
  Object.assign(full.contact, { last_success: "2030-01-01T11:00:00Z", last_error: "Contact read failed",
    pending_contacts: 3, pending_messages: 4, counters: { processed: 5, facts: 6, loops: 7, closed: 8, summary: 9 },
    errors: [{ person_id: "sample", error: "ValueError", retry_at: 1900000000 }] });
  Object.assign(full.calendar, { error: "Drafts need repair", last_error: "Calendar refused" });
  Object.assign(full.reminders[0], { stage: "review", reason: "Overdue by a day", resources_note: "Source moved",
    snoozed_until: "2030-01-05T12:00:00Z",
    deadline_review: { text: "next Friday", proposed: "2030-01-04", reason: "Confirm which Friday" },
    resources: [{ kind: "payment", label: "Pay", url: "https://pay.example.test/1" },
      { kind: "email", label: "Open email", account: "owner@example.test", rowid: "7", subject: "Invoice" }] });
  full.reminders.push({ ...structuredClone(full.reminders[0]), id: "r2", person_id: null, status: "snoozed" });
  Object.assign(full.calendar.drafts[0], { lane: "family", time_chosen_by: "assistant", due: "2030-01-03",
    deadline_authority: "owner", person_name: "Example Contact", attendees: ["One", "Two"], location: "Library",
    description: "Bring the agenda", reason: "Quoted in the message", status: "created", event_calendar: "Personal",
    event_lane: "family", schedule_kind: "commitment", evidence: [{ quote: "By January 3", channel: "email", when: "2030-01-01" }] });
  full.calendar.drafts.push({ ...structuredClone(full.calendar.drafts[0]), id: "c9", status: "uncertain", owner_only: false, lane: "" });

  // A healthy answer shows what an error in the full one hides, and the
  // empty one shows the lines that stand in for missing cards.
  const healthy = { ...structuredClone(fixture), last_error: "", reminders: [],
    settings: { ...fixture.settings, assistant_notify: true } };
  Object.assign(healthy.calendar, { error: "", last_error: "", drafts: [] });
  Object.assign(healthy.contact, { last_error: "" });

  let now = structuredClone(full);
  const kept = screen(() => now);
  await kept.ui.load();
  const changes = (v) => typeof v === "boolean" ? [!v] : typeof v === "number" ? [v + 1, null]
    : typeof v === "string" ? [v + "x", "", /^\d{4}-/.test(v) ? v.replace("2030", "2031") : "dismissed"] : [null];
  let redrawn = 0;
  for (const base of [healthy, full]) {
    const paths = [];
    (function walk(value, at) {
      paths.push(at);
      if (value && typeof value === "object") Object.keys(value).forEach((key) => walk(value[key], [...at, key]));
    })(base, []);
    for (const at of paths.slice(1)) {
      for (const value of changes(at.reduce((v, key) => v[key], base))) {
        if (value === null && /^(reminders|drafts|errors|evidence|resources)$/.test(at.at(-2))) continue;   // a null row never arrives
        now = structuredClone(base);
        await kept.ui.load();
        now = structuredClone(base);
        at.slice(0, -1).reduce((v, key) => v[key], now)[at.at(-1)] = value;
        await kept.ui.load();
        const scratch = screen(() => now);
        await scratch.ui.load();
        assert.deepEqual(drawn(kept.body), drawn(scratch.body), "stale after changing " + at.join("."));
        redrawn += 1;
      }
    }
  }
  now = structuredClone(full);
  await kept.ui.load();
  assert.ok(redrawn > 200);

  // What moves every minute leaves the cards, and what is open in them, alone.
  const of = (id) => kept.body.querySelectorAll("[data-assistant-id]").find((n) => n.dataset.assistantId === id);
  const before = [of("r1"), of("c1"), kept.body.querySelector(".assistant-head")];
  before[0].querySelector(".assistant-evidence").open = true;
  now.last_run = now.last_success = "2030-01-01T12:09:00Z";
  now.contact.last_success = "2030-01-01T12:09:00Z"; now.contact.counters.processed = 99;
  now.calendar.destinations.default_id = "work-id";
  const coverage = kept.body.querySelector(".assistant-coverage");
  coverage.open = true;
  await kept.ui.load();
  assert.deepEqual([of("r1"), of("c1"), kept.body.querySelector(".assistant-head")].map((n, i) => n === before[i]),
    [true, true, true], "a scan time moving rebuilds no card");
  assert.notEqual(kept.body.querySelector(".assistant-coverage"), coverage, "the coverage part is redrawn");
  assert.equal(kept.body.querySelector(".assistant-coverage").open, true, "and stays open");
  assert.match(text(kept.body), /Messages processed 99/);

  // A changed reminder redraws the reminders and not the calendar, and the
  // evidence the owner opened stays open.
  now.reminders[1].what = "Send the second agenda";
  await kept.ui.load();
  assert.notEqual(of("r1"), before[0]);
  assert.equal(of("r1").querySelector(".assistant-evidence").open, true);
  assert.equal(of("c1"), before[1]);

  // An action whose row reads the same afterwards must not leave its button dead.
  now.calendar.drafts[0] = { ...now.calendar.drafts[0], status: "suggested" };
  await kept.ui.load();
  for (let i = 0; i < 2; i++) {
    await button("Dismiss", of("c1")).emit("click");
    now.last_run = "2030-01-01T12:1" + i + ":00Z";
    await kept.ui.load();
    assert.equal(button("Dismiss", of("c1")).disabled, false, "the button works again after press " + (i + 1));
  }
}

(async () => {
  await ui.load();
  assert.deepEqual(requests, ["/api/assistant"]);
  assert.equal(posts.length, 0, "viewing status cannot write anything");
  assert.match(text(), /Running/);
  assert.match(text(), /Message index Unavailable/);
  assert.match(text(), /Email body indexing Off/);
  assert.equal(button("Create my event", card("c2")), undefined, "meetings cannot offer personal creation");
  assert.match(text(card("c2")), /Add invitees in your calendar/);

  const evidence = card("r1").querySelector(".assistant-evidence");
  evidence.open = true;
  await ui.load();
  assert.equal(card("r1").querySelector(".assistant-evidence"), evidence, "unchanged polling preserves the open evidence DOM");

  const fold = () => host.querySelector(".assistant-fold");
  assert.equal(fold().open, true, "the section starts unfolded");
  assert.equal(fold().children[0].tag, "summary", "the heading is the fold's arrow");
  const clicks = [];
  const refreshClick = { preventDefault() { clicks.push("prevented"); } };
  for (const fn of button("Refresh").listeners.click) await fn(refreshClick);
  assert.deepEqual(clicks, ["prevented"], "Refresh in the heading does not also fold the section");
  fold().open = false;
  await fold().emit("toggle");
  snapshot.last_success = "2030-01-01T12:05:00+00:00";
  await ui.load(true);
  assert.equal(fold().open, false, "a folded section stays folded through a repaint");
  await ui.reveal("r1");
  assert.equal(fold().open, true, "opening a reminder from elsewhere unfolds the section");
  snapshot.last_success = fixture.last_success;
  await ui.load(true);
  assert.equal(fold().open, true, "an unfold from a reminder link survives the next repaint");
  card("r1").querySelector(".assistant-evidence").open = true;

  snapshot.contact.errors = [{ person_id: "sample", error: "ValueError", retry_at: 1900000000 }];
  await ui.load();
  assert.match(text(), /Needs attention/);
  assert.equal(card("r1").querySelector(".assistant-evidence").open, true);
  await button("Open affected contact").emit("click");
  assert.deepEqual(opened, ["sample"]);

  // Settings moved to Config (2026-10-13): Attention only says where, and
  // the status words sit next to the links so "Paused" is never a mystery.
  assert.match(text(), /Assistant on · texts off · texts only\. Settings live in Config/);
  assert.equal(host.querySelector("form"), null, "no settings form in Attention");
  assert.equal(field("assistant_notify"), undefined);
  assert.equal(field("mail_body_index"), undefined);
  await button("Assistant settings").emit("click");
  assert.equal(opened.at(-1), "setup");
  await button("Notifications").emit("click");
  assert.equal(opened.at(-1), "setup");
  opened.length = 1;

  const done = button("Done", card("r1"));
  await done.emit("click");
  await done.emit("click");
  assert.equal(posts.length, 1, "repeated action gestures submit only once");
  assert.deepEqual(posts[0], { url: "/api/assistant/reminders/r1", data: { action: "done" } });
  assert.equal(card("r1"), undefined, "completed reminders update");
  assert.match(text(), /Commitment marked done\./);

  // The calendar card Config mounts: lane pickers, work hours, auto-create,
  // saving through /api/assistant/config. Nothing about texts or email.
  const calendarHost = new Element("div");
  await ui.calendarCard(calendarHost);
  assert.equal(requests.at(-1), "/api/assistant/settings", "the card never fetches the reminder list");
  const cfield = (name, parent = calendarHost) =>
    [...parent.querySelectorAll("input"), ...parent.querySelectorAll("select")].find((n) => n.name === name);
  assert.equal(cfield("assistant_calendar_id").value, "saved-name");
  assert.equal(cfield("assistant_calendar_name"), undefined, "calendar destinations never require typing an exact name");
  assert.equal(cfield("assistant_notify"), undefined, "reminder texts are not a calendar setting");
  assert.equal(cfield("mail_body_index"), undefined, "the email index is not a calendar setting");
  assert.equal(cfield("assistant_timezone"), undefined, "the time zone lives under You");
  const calendarForm = calendarHost.querySelector("form");
  const beforeCalendarEdit = posts.length;
  await calendarForm.emit("input");
  assert.equal(posts.length, beforeCalendarEdit, "editing alone writes nothing");
  await calendarForm.emit("submit");
  assert.equal(posts.at(-1).url, "/api/assistant/config");
  assert.equal(posts.at(-1).data.assistant_calendar_id, "");
  assert.equal(posts.at(-1).data.assistant_calendar_name, "Personal", "saving unrelated settings preserves a legacy destination");
  assert.equal(posts.at(-1).data.assistant_calendar_work_start, 9);
  assert.equal(posts.at(-1).data.assistant_calendar_work_end, 17);
  assert.equal(posts.at(-1).data.assistant_calendar_block_minutes, 30);
  assert.equal(posts.at(-1).data.assistant_calendar_auto_create, false);
  assert.equal("assistant_notify" in posts.at(-1).data, false, "the calendar card never writes notification keys");
  assert.match(text(calendarHost), /Saved\./);
  cfield("assistant_calendar_id").value = "id:work-id";
  await calendarForm.emit("submit");
  assert.equal(posts.at(-1).data.assistant_calendar_id, "work-id");
  assert.equal(posts.at(-1).data.assistant_calendar_name, "");
  assert.equal(button("Save calendar settings", calendarHost).disabled, false, "branch instances can change calendar settings");

  actionResult = { status: "uncertain", reason: "Check Calendar.app before retrying", can_create: false };
  await button("Create my event", card("c1")).emit("click");
  assert.match(text(host.querySelector(".assistant-feedback")), /Check Calendar.app/);
  assert.doesNotMatch(text(host.querySelector(".assistant-feedback")), /Event created/);
  assert.equal(button("Create my event", card("c1")), undefined);

  snapshot = structuredClone(fixture);
  await ui.load();
  actionResult = { status: "created", event_calendar: "Personal", can_create: false };
  await button("Create my event", card("c1")).emit("click");
  assert.match(text(), /Event created in Personal/);
  snapshot.reminders = structuredClone(fixture.reminders);
  await ui.load();
  await button("Snooze 1 day", card("r1")).emit("click");
  assert.match(text(), /snoozed for one day/);

  getError = "temporarily offline";
  await ui.load();
  assert.match(text(), /Assistant status unavailable: temporarily offline/);
  assert.match(text(), /snoozed for one day/, "a read failure must not erase the confirmed action result");
  getError = "";
  snapshot.active = false;
  await ui.load();
  assert.match(text(), /Inactive/);
  assert.equal(host.querySelector(".assistant-load-error"), null);
  snapshot.active = true;
  snapshot.calendar.error = "Calendar drafts need repair.";
  await ui.load();
  assert.match(text(host.querySelector(".assistant-head")), /Needs attention/);
  assert.match(text(), /Calendar drafts need repair/);
  delete snapshot.calendar.error;
  snapshot.settings.assistant_contact_updates = false;
  await ui.load();
  assert.match(text(), /Contact facts and summaries are paused/);
  assert.match(text(), /still checks messages for commitments/);
  assert.doesNotMatch(text(), /Reminders use the profiles already saved/);
  snapshot.settings.assistant_contact_updates = true;
  assert.equal(button("Dismiss", card("c2")).disabled, false, "branch instances can act on reminders");
  snapshot.fixture = true;
  await ui.load();
  assert.match(text(), /Sample data/);
  assert.equal(button("Dismiss", card("c2")).disabled, true);
  const fixtureCalendar = new Element("div");
  await ui.calendarCard(fixtureCalendar);
  assert.equal(button("Save calendar settings", fixtureCalendar).disabled, true);
  const beforePreviewSubmit = posts.length;
  await fixtureCalendar.querySelector("form").emit("submit");
  assert.equal(posts.length, beforePreviewSubmit, "fixture form submission is guarded even without a mouse click");
  await ui.reveal("c2");
  assert.equal(card("c2").scroll.behavior, "auto", "reveal respects reduced motion");
  snapshot.reminders = Array.from({length: 12}, (_, i) => ({ ...fixture.reminders[0], id: "many" + i }));
  await ui.load();
  assert.equal(host.querySelector(".assistant-more").open, false);
  assert.match(text(), /Show 4 more commitments/);
  await ui.reveal("many11");
  assert.equal(host.querySelector(".assistant-more").open, true, "Attention deep links reveal reminders beyond the initial list");
  snapshot.reminders = [{ ...fixture.reminders[0], person_id: null, person_name: "Inbox", subject_key: "service:sample" }];
  snapshot.calendar.drafts = [{ ...fixture.calendar.drafts[0], schedule_kind: "commitment",
    time_chosen_by: "assistant", due: "2030-01-03", person_name: "Inbox",
    evidence: [{ quote: "Please send the agenda by January 3", channel: "email" }] }];
  await ui.load();
  assert.match(text(card("r1")), /Inbox/);
  assert.equal(button("Inbox", card("r1")), undefined, "a service commitment has no fake contact link");
  assert.match(text(card("c1")), /Time chosen by Vira/);
  assert.match(text(card("c1")), /Task due 2030-01-03/);
  assert.match(text(card("c1")), /Please send the agenda by January 3/);
  assert.doesNotMatch(text(card("c1")), /Deadline corrected by you/);
  snapshot.calendar.drafts[0].due = "2030-01-04";
  snapshot.calendar.drafts[0].deadline_authority = "owner";
  await ui.load();
  assert.match(text(card("c1")), /Task due 2030-01-04/);
  assert.match(text(card("c1")), /Deadline corrected by you/);
  assert.match(text(card("c1")), /Please send the agenda by January 3/, "owner corrections preserve original source evidence");
  snapshot.calendar.drafts[0].start = "";
  snapshot.calendar.drafts[0].end = "";
  await ui.load();
  assert.match(text(card("c1")), /has not found a time/);
  snapshot.fixture = false;
  snapshot.reminders[0] = { ...snapshot.reminders[0], stage: "review",
    deadline_review: {text: "next Friday", proposed: "2030-01-04", reason: "Confirm which Friday was intended."} };
  await ui.load();
  assert.match(text(card("r1")), /Original timing: next Friday/);
  assert.match(text(card("r1")), /Proposed date: 2030-01-04/);
  assert.match(text(card("r1")), /Confirm which Friday/);
  const beforeDate = posts.length;
  await card("r1").querySelector("form").emit("submit");
  assert.equal(posts.length, beforeDate, "an unresolved proposed date is never silently accepted");
  const due = card("r1").querySelector("input");
  assert.equal(due.value, "", "owner correction is an explicit date choice");
  due.value = "2030-01-11";
  await due.emit("input");
  snapshot.last_run = "2030-01-01T12:01:00+00:00";
  await ui.load();
  assert.equal(card("r1").querySelector("input").value, "2030-01-11", "polling preserves an unfinished deadline correction");
  await card("r1").querySelector("form").emit("submit");
  assert.deepEqual(posts.at(-1), {url:"/api/assistant/reminders/r1",data:{action:"date",due:"2030-01-11"}});
  assert.match(text(), /Deadline set to 2030-01-11/);
  assert.equal(card("r1").querySelector(".assistant-deadline"), null);

  snapshot = structuredClone(fixture);
  await ui.load();
  let calHost = new Element("div");
  await ui.calendarCard(calHost);
  const cf = (name, parent = calHost) =>
    [...parent.querySelectorAll("input"), ...parent.querySelectorAll("select")].find((n) => n.name === name);
  const destination = cf("assistant_calendar_id");
  assert.match(text(destination), /Auto - Personal \(system default\)/);
  assert.equal(destination.children.find((o) => o.value === "id:holidays-id").disabled, true);
  destination.value = "id:work-id";
  await destination.emit("change");
  cf("assistant_calendar_block_minutes").value = "45";
  const editsBeforeRefresh = calHost.querySelector("form");
  snapshot.calendar.destinations.calendars.push({id:"new-id",name:"New calendar",writable:true});
  const beforeDiscovery = posts.length;
  await button("Refresh calendars", calHost).emit("click");
  assert.equal(requests.at(-1), "/api/assistant/calendars?refresh=true");
  assert.equal(posts.length, beforeDiscovery, "discovering destinations never saves a setting");
  assert.equal(calHost.querySelector("form"), editsBeforeRefresh);
  assert.equal(cf("assistant_calendar_id").value, "id:work-id");
  assert.equal(cf("assistant_calendar_block_minutes").value, "45");
  assert.match(text(destination), /New calendar/);
  await ui.load();
  assert.equal(calHost.querySelector("form"), editsBeforeRefresh, "Attention polling never touches the Config card");
  await calHost.querySelector("form").emit("submit");
  assert.equal(posts.at(-1).data.assistant_calendar_id, "work-id");
  assert.equal(posts.at(-1).data.assistant_calendar_name, "", "an explicit ID selection clears the legacy typed name");
  cf("assistant_calendar_id").value = "";
  await cf("assistant_calendar_id").emit("change");
  await calHost.querySelector("form").emit("submit");
  assert.equal(posts.at(-1).data.assistant_calendar_id, "");
  assert.equal(posts.at(-1).data.assistant_calendar_name, "", "Auto saves blank settings, never an inferred ID");
  snapshot.settings.assistant_calendar_id = "gone-id";
  snapshot.calendar.destinations = { available: false, calendars: [], selected: null, error: "Calendar access is unavailable." };
  calHost = new Element("div");
  await ui.calendarCard(calHost);
  assert.equal(cf("assistant_calendar_id").value, "id:gone-id");
  assert.match(text(calHost), /Saved calendar \(unavailable\)/);
  assert.match(text(calHost), /Calendar access is unavailable/);
  snapshot.settings.assistant_calendar_id = "";
  snapshot.calendar.destinations = { available: true, default_id: "", selected: null,
    calendars: fixture.calendar.destinations.calendars.filter((c) => c.writable).map((c) => ({...c,is_default:false})) };
  calHost = new Element("div");
  await ui.calendarCard(calHost);
  assert.match(text(calHost), /No system default was found. Choose a writable calendar above/);

  snapshot = structuredClone(fixture);
  snapshot.reminders[0].resources = [
    {kind:"email",label:"Open email",source_id:"mail:source",account:"owner@example.test",rowid:"imap:42",message_id:"<invoice@example.test>",graph_id:"",subject:"Workshop invoice"},
    {kind:"payment",label:"Pay now",url:"https://pay.example.test/invoice/42",domain:"misleading.example.test"},
    {kind:"document",label:"Open invoice",url:"https://docs.example.test/invoice.pdf"},
    {kind:"web",label:"View booking",url:"https://events.example.test/booking"},
    {kind:"web",label:"Unsafe javascript",url:"javascript:alert(1)"},
    {kind:"web",label:"Unsafe data",url:"data:text/html,unsafe"},
    {kind:"web",label:"Unsafe relative",url:"//other.example.test/"},
    {kind:"web",label:"Unsafe credentials",url:"https://name:secret@example.test/"},
  ];
  const mailRequests = () => requests.filter((url) => url.startsWith("/api/mail/message?"));
  await ui.load();
  assert.equal(mailRequests().length, 0, "rendering resources never fetches email");
  assert.equal(copied.length, 0, "rendering resources never touches the clipboard");
  assert.match(text(card("r1")), /Take action/);
  assert.match(text(card("r1")), /owner@example.test/);
  assert.doesNotMatch(text(card("r1")), /Unsafe|misleading.example.test/);
  const payment = card("r1").querySelectorAll("a").find((a) => a.textContent === "Open payment page");
  assert.equal(payment.href, "https://pay.example.test/invoice/42");
  assert.equal(payment.target, "_blank");
  assert.equal(payment.rel, "noopener noreferrer");
  assert.equal(payment.referrerPolicy, "no-referrer");
  assert.match(text(card("r1")), /pay.example.test/);
  const resourceMore = card("r1").querySelector(".assistant-resource-more");
  resourceMore.open = true;
  await resourceMore.emit("toggle");
  mailResponse = {subject:"Workshop invoice",account:"owner@example.test",from_name:"Workshop team",from_addr:"billing@example.test",when:"2030-01-01T12:00:00Z",
    text:'Invoice details. <img src="https://tracking.example.test/pixel">', html:'<script>unexpected()</script>',
    links:[{kind:"payment",label:"Pay",url:"https://billing.example.test/pay"},
      {kind:"document",label:"Open receipt",url:"https://docs.example.test/receipt.pdf"},
      {kind:"link",label:"Unsafe email link",url:"javascript:unexpected()"}],
    mail_actions:[{kind:"mailbox",label:"Open mailbox",url:"https://mail.example.test/inbox"},
      {kind:"link",label:"Duplicate payment",url:"https://billing.example.test/pay"}]};
  await button("Open email", card("r1")).emit("click");
  assert.equal(mailRequests().length, 1);
  const mailQuery = new URL(mailRequests()[0], "http://localhost").searchParams;
  assert.equal(mailQuery.get("account"), "owner@example.test");
  assert.equal(mailQuery.get("rowid"), "imap:42");
  assert.equal(mailQuery.get("mid"), "<invoice@example.test>");
  assert.equal(mailQuery.has("graph_id"), false, "blank locators are omitted");
  const emailContent = card("r1").querySelector(".assistant-email-content");
  assert.match(text(emailContent), /Workshop team/);
  assert.match(text(emailContent), /Links in this email/);
  assert.match(text(emailContent), /Open receipt/);
  assert.match(text(emailContent), /Open mailbox/);
  assert.doesNotMatch(text(emailContent), /Unsafe email link|unexpected\(\)|Duplicate payment/);
  assert.equal(emailContent.querySelectorAll("img").length, 0, "email content never creates tracking images");
  assert.match(text(emailContent), /<img src=/, "email text is shown literally");
  emailContent.querySelector(".assistant-email-text").scrollTop = 61;
  snapshot.last_run = "2030-01-01T12:02:00Z";
  await ui.load();
  assert.equal(mailRequests().length, 1);
  assert.equal(card("r1").querySelector(".assistant-email-content"), emailContent, "polling preserves the opened email DOM");
  assert.equal(emailContent.querySelector(".assistant-email-text").scrollTop, 61);
  assert.equal(card("r1").querySelector(".assistant-resource-more").open, true);
  await button("Copy details", card("r1")).emit("click");
  assert.match(copied[0], /Send the agenda\nDue: 2030-01-01/);
  assert.match(copied[0], /I will send the agenda tomorrow/);
  assert.match(copied[0], /https:\/\/billing.example.test\/pay/);
  assert.doesNotMatch(copied[0], /javascript:|data:text|name:secret/);
  assert.match(text(card("r1")), /Details copied/);
  clipboardError = "Clipboard permission denied";
  await button("Copy details", card("r1")).emit("click");
  assert.match(text(card("r1")), /Could not copy details: Clipboard permission denied/);
  clipboardError = "";
  await button("Hide email", card("r1")).emit("click");
  await button("Open email", card("r1")).emit("click");
  assert.equal(mailRequests().length, 1, "reopening a loaded source does not refetch it");

  snapshot.reminders[0].resources = [{kind:"email",label:"Open email",source_id:"mail:graph",account:"other@example.test",graph_id:"graph/+id",rowid:"",message_id:""}];
  await ui.load();
  mailError = "Source no longer available";
  await button("Open email", card("r1")).emit("click");
  assert.match(text(card("r1")), /Email could not be opened: Source no longer available/);
  const graphQuery = new URL(mailRequests().at(-1), "http://localhost").searchParams;
  assert.equal(graphQuery.get("graph_id"), "graph/+id");
  assert.equal(graphQuery.has("mid"), false);
  assert.equal(graphQuery.has("rowid"), false);
  snapshot.last_run = "2030-01-01T12:03:00Z";
  await ui.load();
  assert.equal(mailRequests().length, 2, "polling does not retry a failed email fetch");
  assert.match(text(card("r1")), /Source no longer available/);
  mailError = "";
  let releaseMail;
  mailGate = new Promise((resolve) => { releaseMail = resolve; });
  const retrying = button("Try opening email again", card("r1")).emit("click");
  assert.match(text(card("r1")), /Opening email/);
  await button("Hide email", card("r1")).emit("click");
  await button("Open email", card("r1")).emit("click");
  assert.equal(mailRequests().length, 3, "opening during an existing fetch cannot duplicate it");
  releaseMail();
  await retrying;
  mailGate = null;
  assert.match(text(card("r1")), /Links in this email/);
  snapshot.fixture = true;
  snapshot.reminders[0].resources = [{kind:"email",label:"Open email",source_id:"mail:preview",account:"preview@example.test",rowid:"42"}];
  await ui.load();
  const previewEmail = button("Open email", card("r1"));
  assert.equal(previewEmail.disabled, true);
  await previewEmail.emit("click");
  assert.equal(mailRequests().length, 3, "sample data cannot fetch a real email, even through a programmatic click");
  snapshot.reminders[0].resources = [];
  snapshot.reminders[0].resources_note = "The original message is no longer indexed.";
  await ui.load();
  assert.match(text(card("r1")), /The original message is no longer indexed/);
  assert.ok(button("Copy details", card("r1")), "a source without a URL can still be copied");

  const count = requests.length;
  document.hidden = true;
  tick();
  assert.equal(requests.length, count, "hidden tabs do not poll");
  document.hidden = false;
  tick();
  assert.equal(requests.length, count + 1);

  await redraws();

  // The focused page loads the exact same component without desktop boot.
  const landing = fs.readFileSync(path.join(root, "static", "assistant-page.html"), "utf8");
  assert.deepEqual([...landing.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]),
    ["/assistant-page.js", "/assistant.js"]);
  let ready;
  const landingRequests = [], navigations = [];
  const landingContext = vm.createContext({
    document: { addEventListener: (name, callback) => { assert.equal(name, "DOMContentLoaded"); ready = callback; } },
    window: { ViraAssistant: { load: () => vm.runInContext('api("/api/assistant")', landingContext) } },
    fetch: async (url, options) => { landingRequests.push({url, options}); return {ok:true,json:async()=>({})}; },
    location: { assign: (url) => navigations.push(url) },
  });
  vm.runInContext(fs.readFileSync(path.join(root, "static", "assistant-page.js"), "utf8"), landingContext);
  assert.equal(landingRequests.length, 0);
  ready();
  assert.deepEqual(landingRequests.map((r) => r.url), ["/api/assistant"], "focused boot never fetches unrelated modules");
  vm.runInContext('openPerson("sample/id"); openApp("setup"); openApp("setup", "notifications")', landingContext);
  assert.deepEqual(navigations, ["/#person/sample%2Fid", "/#setup/assistant", "/#setup/notifications"],
    "the focused page deep-links into the Config row that owns the setting");
})().catch((error) => { console.error(error); process.exitCode = 1; });
