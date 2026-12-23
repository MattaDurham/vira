// ==================== Reader: three sections, filters, sorting ==============
//
// The Reader held three sets with three jobs in one list: things saved from
// outside, documents written for the owner, and the log of what sessions did.
// Counted on 2026-11-30 the log was 2,472 of 4,463 rows and buried the other
// two, nothing changed the order, and what filtered the list sat behind one
// button. This file is the part of the fix that decides things:
//
//   - which SECTION a row belongs to (Saved, Dossiers, Work log);
//   - whether a row passes the section's FILTERS, and how many rows each
//     choice of a filter would leave;
//   - the ORDER, by whichever column heading was clicked;
//   - the Work log's SHAPE: weeks, the days in them, each day's rollups and
//     sessions, with a day's runs of one routine folded into one row.
//
// It draws nothing and reads nothing from the page, so the same code runs
// under node for the tests (tests/test_reader_sections.py). app.js draws what
// these functions return.

(function (root) {
  "use strict";

  const SECTIONS = [
    { id: "saved", label: "Saved",
      blurb: "What you saved from outside: videos, posts, pages, recordings and notes.",
      views: ["list", "explore", "shelves"] },
    { id: "dossiers", label: "Dossiers",
      blurb: "What was written for you: dossiers, deep dives and plans.",
      views: ["list", "explore", "shelves"] },
    { id: "worklog", label: "Work log",
      blurb: "What sessions did: week and day rollups, session retros and old briefs.",
      views: ["list"] },
  ];

  // A capture belongs to Saved. A document says its own section (the server
  // sets it); an older server's row falls back on its kind.
  function sectionOf(it) {
    if (it.capture) return "saved";
    if (it.section) return it.section;
    return it.kind === "retro" || it.kind === "brief" ? "worklog" : "dossiers";
  }

  // ------------------------------------------------------------- columns

  // `text` columns sort A to Z on the first click; the rest sort newest or
  // largest first.
  const COLUMNS = {
    saved: [
      { id: "name", label: "Name", text: true },
      { id: "source", label: "Source", text: true },
      { id: "saved", label: "Saved" },
      { id: "length", label: "Length" },
    ],
    dossiers: [
      { id: "name", label: "Name", text: true },
      { id: "project", label: "Project", text: true },
      { id: "written", label: "Written" },
      { id: "updated", label: "Updated" },
    ],
    worklog: [
      { id: "name", label: "Name", text: true },
      { id: "project", label: "Project", text: true },
      { id: "day", label: "Day" },
      { id: "sessions", label: "Sessions" },
    ],
  };
  const DEFAULT_SORT = {
    saved: { col: "saved", dir: "desc" },
    dossiers: { col: "updated", dir: "desc" },
    worklog: { col: "day", dir: "desc" },
  };

  // What a click on a column heading does to the order: a new column starts
  // in its natural direction, the same column again reverses.
  function nextSort(section, sort, col) {
    const def = (COLUMNS[section] || []).find((c) => c.id === col);
    if (!def) return sort;
    if (sort && sort.col === col) {
      return { col, dir: sort.dir === "asc" ? "desc" : "asc" };
    }
    return { col, dir: def.text ? "asc" : "desc" };
  }

  // ------------------------------------------------------------ row facts

  const ORIGIN_LABEL = { youtube: "YouTube", instagram: "Instagram", x: "X",
    recording: "Recording", web: "Web page", note: "Your note",
    document: "Document" };
  // How it was saved, by the routine that fetched it.
  const VIA_LABEL = { youtube: "subscription", x: "bookmark",
    notes: "saved through Notes", "chrome-reading": "Chrome reading list",
    plaud: "Plaud", "voice-memo": "Voice Memos", instagram: "Instagram saves",
    "reading-room": "reading room", other: "added by hand" };

  // "Instagram, saved through Notes": where it is from, then how it came.
  function sourceLabel(it) {
    const from = ORIGIN_LABEL[it.origin] || "";
    const via = VIA_LABEL[it.via] || "";
    return from && via ? from + ", " + via : from || via || "";
  }

  // Minutes this takes: a video's running time when it is known, else the
  // reading time of the summary.
  function lengthMinutes(it) {
    if (it.seconds) return it.seconds / 60;
    return it.minutes || 0;
  }

  function lengthLabel(it) {
    if (it.pending) return "Summary pending";
    if (it.seconds) {
      const m = Math.round(it.seconds / 60);
      if (m < 1) return "under 1 min video";
      if (m < 60) return m + " min video";
      return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0") + " video";
    }
    return it.minutes ? it.minutes + " min read" : "";
  }

  const LENGTHS = [
    { id: "short", label: "Under 5 min", test: (m) => m > 0 && m < 5 },
    { id: "medium", label: "5 to 20 min", test: (m) => m >= 5 && m <= 20 },
    { id: "long", label: "Over 20 min", test: (m) => m > 20 },
  ];

  function lengthBand(it) {
    const m = lengthMinutes(it);
    const band = LENGTHS.find((b) => b.test(m));
    return band ? band.id : "";
  }

  function dayOf(v) { return String(v || "").slice(0, 10); }

  // The day a row is dated for the When filter: a dossier by its last
  // change, everything else by when it was saved or written.
  function rowDay(it, section) {
    if (section === "worklog") return (it.log || {}).day || dayOf(it.created);
    if (section === "dossiers") return dayOf(it.updated) || dayOf(it.created);
    return dayOf(it.created) || dayOf(it.added);
  }

  function projectOf(it, section) {
    if (section === "worklog") return (it.log || {}).project || "";
    return it.project || "";
  }

  // ---------------------------------------------------------------- when

  const WHENS = [
    { id: "", label: "Any time" },
    { id: "today", label: "Today" },
    { id: "7d", label: "Last 7 days" },
    { id: "30d", label: "Last 30 days" },
    { id: "year", label: "This year" },
    { id: "range", label: "Between two days" },
  ];

  function addDays(day, n) {
    const d = new Date(day + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  // `today` is passed in ("YYYY-MM-DD", the owner's local day) so the rule
  // can be checked without a clock.
  function whenMatches(day, f, today) {
    const when = (f && f.when) || "";
    if (!when) return true;
    if (!day) return false;
    if (when === "today") return day === today;
    if (when === "7d") return day > addDays(today, -7) && day <= today;
    if (when === "30d") return day > addDays(today, -30) && day <= today;
    if (when === "year") return day.slice(0, 4) === today.slice(0, 4);
    if (when === "range") {
      if (f.from && day < f.from) return false;
      if (f.to && day > f.to) return false;
      return true;
    }
    return true;
  }

  function whenLabel(f) {
    const when = (f && f.when) || "";
    if (when === "range") {
      if (f.from && f.to) return f.from + " to " + f.to;
      if (f.from) return "Since " + f.from;
      if (f.to) return "Up to " + f.to;
      return "Any time";
    }
    return (WHENS.find((w) => w.id === when) || WHENS[0]).label;
  }

  // -------------------------------------------------------------- search

  // Fold both sides the same way so punctuation stops mattering.
  function fold(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }

  // Terms AND together; a "quoted phrase" is one term.
  function terms(q) {
    return (String(q || "").match(/"[^"]+"|\S+/g) || [])
      .map((t) => fold(t.replace(/"/g, ""))).filter(Boolean);
  }

  // What the search box reads of a row, folded once per row: the chip
  // counts ask for it several times on every keystroke.
  const hays = new WeakMap();
  function haystack(it) {
    let hay = hays.get(it);
    if (hay === undefined) {
      const log = it.log || {};
      hay = fold([it.title, it.blurb, it.summary, log.headline, log.run,
        log.project, it.project, sourceLabel(it),
        (it.subjects || []).join(" "),
        (it.film || {}).subject, (it.film || {}).description,
        Object.values(it.tags || {}).flat().join(" ")].join(" "));
      hays.set(it, hay);
    }
    return hay;
  }

  function matchesSearch(it, q) {
    const ts = terms(q);
    if (!ts.length) return true;
    const hay = haystack(it);
    return ts.every((t) => hay.includes(t));
  }

  // -------------------------------------------------------------- filters

  // The filters a section has, with nothing chosen.
  function blankFilters() {
    return { origins: [], subjects: [], projects: [], kinds: [], when: "",
      from: "", to: "", length: "", stubs: false, converted: false,
      eachRun: false };
  }

  // One test per filter, so a filter's counts can be taken with that one
  // filter left out (what each of its choices would leave on screen).
  const TESTS = {
    when: (it, f, s, ctx) => whenMatches(rowDay(it, s), f, ctx.today),
    origins: (it, f, s) => s !== "saved" || !f.origins.length
      || f.origins.includes(it.origin),
    length: (it, f, s) => s !== "saved" || !f.length
      || lengthBand(it) === f.length,
    stubs: (it, f, s) => s !== "saved" || f.stubs || !it.stub,
    // "" stands for a row that has no subject yet.
    subjects: (it, f, s) => s === "worklog" || !f.subjects.length
      || (it.subjects && it.subjects.length ? it.subjects : [""])
        .some((x) => f.subjects.includes(x)),
    projects: (it, f, s) => s === "saved" || !f.projects.length
      || f.projects.includes(projectOf(it, s)),
    kinds: (it, f, s) => s !== "dossiers" || !f.kinds.length
      || f.kinds.includes(it.kind),
    converted: (it, f, s) => s !== "dossiers" || f.converted || !it.converted,
  };

  function passes(it, section, f, ctx, except) {
    for (const name in TESTS) {
      if (name === except) continue;
      if (!TESTS[name](it, f, section, ctx)) return false;
    }
    return true;
  }

  // The rows of one section that the filters and the search box leave.
  function filterRows(rows, section, f, ctx) {
    return rows.filter((it) => sectionOf(it) === section
      && passes(it, section, f, ctx) && matchesSearch(it, ctx.q));
  }

  // For one filter, how many rows each of its values holds among the rows
  // every OTHER filter and the search leave. A chip's count is then what
  // choosing it would show.
  function facet(rows, section, f, ctx, name, valuesOf) {
    const out = {};
    rows.forEach((it) => {
      if (sectionOf(it) !== section) return;
      if (!passes(it, section, f, ctx, name)) return;
      if (!matchesSearch(it, ctx.q)) return;
      valuesOf(it).forEach((v) => { out[v] = (out[v] || 0) + 1; });
    });
    return out;
  }

  function facets(rows, section, f, ctx) {
    const one = (v) => (v ? [v] : []);
    const out = {
      subjects: facet(rows, section, f, ctx, "subjects",
        (it) => (it.subjects && it.subjects.length ? it.subjects : [""])),
      projects: facet(rows, section, f, ctx, "projects",
        (it) => [projectOf(it, section)]),
    };
    if (section === "saved") {
      out.origins = facet(rows, section, f, ctx, "origins", (it) => one(it.origin));
      out.length = facet(rows, section, f, ctx, "length", (it) => one(lengthBand(it)));
      out.stubs = facet(rows, section, f, ctx, "stubs", (it) => (it.stub ? ["stub"] : []));
    }
    if (section === "dossiers") {
      out.kinds = facet(rows, section, f, ctx, "kinds", (it) => one(it.kind));
      out.converted = facet(rows, section, f, ctx, "converted",
        (it) => (it.converted ? ["converted"] : []));
    }
    return out;
  }

  // True when any filter of this section is set.
  function anyFilter(section, f) {
    if (f.when) return true;
    if (section === "saved") {
      return !!(f.origins.length || f.subjects.length || f.length || f.stubs);
    }
    if (section === "dossiers") {
      return !!(f.projects.length || f.subjects.length || f.kinds.length
        || f.converted);
    }
    return !!(f.projects.length || f.eachRun);
  }

  // ---------------------------------------------------------------- order

  function sortValue(it, section, col) {
    const log = it.log || {};
    switch (col) {
      case "name": return fold(section === "worklog" ? logName(it) : it.title);
      case "source": return fold(sourceLabel(it));
      case "saved": return dayOf(it.created) || dayOf(it.added);
      case "length": return lengthMinutes(it);
      case "project": return fold(projectOf(it, section));
      case "written": return String(it.created || "");
      case "updated": return String(it.updated || it.created || "");
      case "day": return (log.day || dayOf(it.created)) + " " + (log.time || "");
      // A rollup row carries the count of the sessions it covers.
      case "sessions": return it.runs ? it.runs.length : (it.sessionCount || 1);
      default: return "";
    }
  }

  // Sorted copy. A row with no value for the column goes last whichever way
  // the column runs; ties keep the order the rows came in (newest first).
  function sortRows(rows, section, sort) {
    const col = (sort && sort.col) || DEFAULT_SORT[section].col;
    const sign = sort && sort.dir === "asc" ? 1 : -1;
    return rows.map((it, i) => ({ it, i, v: sortValue(it, section, col) }))
      .sort((a, b) => {
        const ae = a.v === "" || a.v === 0 || a.v == null;
        const be = b.v === "" || b.v === 0 || b.v == null;
        if (ae !== be) return ae ? 1 : -1;
        if (a.v < b.v) return -sign;
        if (a.v > b.v) return sign;
        return a.i - b.i;
      })
      .map((x) => x.it);
  }

  // ------------------------------------------------------------- work log

  // A session folder's name stands in for a title with `:` written `-`.
  function runTitle(run) {
    return String(run || "").replace(/(\S)- /g, "$1: ");
  }

  // What a Work log row is called: the session's own title where it has
  // one, else what kind of rollup it is.
  function logName(it) {
    const log = it.log || {};
    if (it.runs) return runTitle(log.run);
    if (log.level === "week") return weekLabel(log.day);
    if (log.level === "cross") return "All projects";
    if (log.level === "day") return "Day rollup: " + (log.project || "");
    if (log.level === "brief") return "Morning brief";
    return runTitle(log.run) || it.title || "";
  }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep",
    "Oct", "Nov", "Dec"];
  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function shortDay(day) {
    const d = new Date(day + "T12:00:00Z");
    if (isNaN(d)) return day || "";
    return d.getUTCDate() + " " + MON[d.getUTCMonth()];
  }

  function dayLabel(day) {
    const d = new Date(day + "T12:00:00Z");
    if (isNaN(d)) return day || "Undated";
    return DOW[d.getUTCDay()] + " " + shortDay(day) + " " + d.getUTCFullYear();
  }

  // A week rollup is dated by its last day and covers the seven days ending
  // on it.
  function weekLabel(end) {
    const start = addDays(end, -6);
    const sameMonth = start.slice(0, 7) === end.slice(0, 7);
    return "Week of " + (sameMonth ? String(+start.slice(8)) : shortDay(start))
      + " to " + shortDay(end);
  }

  // The last day of the week a day falls in. Weeks end on the weekday the
  // week rollups are dated; with no rollup to go by, on Saturday.
  function weekEnd(day, endDow) {
    const d = new Date(day + "T12:00:00Z");
    if (isNaN(d)) return "";
    return addDays(day, (endDow - d.getUTCDay() + 7) % 7);
  }

  // Fold a day's runs of one routine into one row. `rows` are session rows
  // of one day; a row whose title recurs (`log.repeated`) joins the others
  // of the same project and title that day. The folded row is dated and
  // described by its newest run. A routine that ran once that day stays a
  // plain row.
  function foldRuns(rows) {
    const out = [];
    const at = new Map();
    rows.forEach((it) => {
      const log = it.log || {};
      if (!log.repeated || !log.run) { out.push(it); return; }
      const key = log.project + "\u0000" + log.run;
      if (!at.has(key)) {
        const head = { id: "fold:" + log.day + ":" + key, kind: "retro",
          section: "worklog", title: it.title, runs: [],
          log: Object.assign({}, log) };
        at.set(key, head);
        out.push(head);
      }
      const head = at.get(key);
      head.runs.push(it);
      if ((log.time || "") > (head.log.time || "")) {
        head.log = Object.assign({}, log);
        head.title = it.title;
      }
    });
    return out.map((it) => {
      if (!it.runs) return it;
      // One run that day is just that run: nothing to open it to.
      if (it.runs.length === 1) return it.runs[0];
      it.runs.sort((a, b) => ((b.log || {}).time || "")
        .localeCompare((a.log || {}).time || ""));
      it.log.shipped = it.runs.reduce((n, r) => n + ((r.log || {}).shipped || 0), 0);
      return it;
    });
  }

  // "Mail check: Read the mail, 2 runs"
  function foldLabel(it) {
    const n = it.runs.length;
    return runTitle((it.log || {}).run) + ", " + n + " run" + (n === 1 ? "" : "s");
  }

  // The Work log as weeks of days. `rows` are the section's rows after the
  // filters; `eachRun` leaves repeated runs as single rows.
  //   [{ end, label, rollup, sessions,
  //      days: [{ day, label, rollups: [...], entries: [...], sessions }] }]
  // Newest week first, newest day first inside it; in a day the rollups
  // lead (all projects, then each project), then sessions and briefs,
  // latest first.
  function worklogTree(rows, eachRun) {
    const weekRows = rows.filter((it) => (it.log || {}).level === "week");
    let endDow = 6;
    if (weekRows.length) {
      const d = new Date(weekRows[0].log.day + "T12:00:00Z");
      if (!isNaN(d)) endDow = d.getUTCDay();
    }
    const weeks = new Map();
    const weekAt = (end) => {
      if (!weeks.has(end)) {
        weeks.set(end, { end, label: end ? weekLabel(end) : "Undated",
          rollup: null, sessions: 0, days: new Map() });
      }
      return weeks.get(end);
    };
    weekRows.forEach((it) => { weekAt(it.log.day).rollup = it; });
    rows.forEach((it) => {
      const log = it.log || {};
      if (log.level === "week") return;
      const day = log.day || dayOf(it.created);
      const week = weekAt(weekEnd(day, endDow));
      if (!week.days.has(day)) {
        week.days.set(day, { day, label: dayLabel(day), rollups: [],
          entries: [], sessions: 0 });
      }
      const d = week.days.get(day);
      if (log.level === "cross" || log.level === "day") d.rollups.push(it);
      else d.entries.push(it);
      if (log.level === "session") { d.sessions++; week.sessions++; }
    });
    const out = [...weeks.values()].sort((a, b) => b.end.localeCompare(a.end));
    out.forEach((w) => {
      w.days = [...w.days.values()].sort((a, b) => b.day.localeCompare(a.day));
      w.days.forEach((d) => {
        d.rollups.sort((a, b) =>
          (a.log.level === "cross" ? 0 : 1) - (b.log.level === "cross" ? 0 : 1)
          || (a.log.project || "").localeCompare(b.log.project || ""));
        d.entries.sort((a, b) => ((b.log || {}).time || "")
          .localeCompare((a.log || {}).time || ""));
        if (!eachRun) d.entries = foldRuns(d.entries);
      });
    });
    return out;
  }

  // ------------------------------------------------------------- pictures

  function pictureOf(it) {
    return (it.film || {}).thumb || it.thumb || "";
  }

  // The picture views show only rows that have a picture; the rest are
  // counted so the screen can say how many are in the list instead.
  function splitPictures(rows) {
    const withPic = [], without = [];
    rows.forEach((it) => (pictureOf(it) ? withPic : without).push(it));
    return { withPic, without };
  }

  // ---------------------------------------------------------- found in text

  // Rows a text search found that the title search did not: each hit's row
  // in this section (and passing its filters), with the hit's snippet, plus
  // how many hits belong to each other section.
  function textFinds(rows, hits, section, f, ctx, shown) {
    const have = new Set(shown.map((it) => it.id));
    const byLoc = new Map();
    rows.forEach((it) => { if (it.locator) byLoc.set(it.locator, it); });
    const found = [], elsewhere = {};
    (hits || []).forEach((h) => {
      const it = byLoc.get(h.locator);
      if (!it || have.has(it.id)) return;
      const s = sectionOf(it);
      if (s !== section) { elsewhere[s] = (elsewhere[s] || 0) + 1; return; }
      if (!passes(it, section, f, ctx)) return;
      have.add(it.id);
      found.push(Object.assign({}, it, { snippet: h.snippet || "" }));
    });
    return { found, elsewhere };
  }

  // What an empty section says. Saved arrives after the documents, so
  // while it is on its way, or could not be read, it does not say that
  // nothing was saved. `saved` is "loading", "failed" or "ready".
  function emptyText(section, saved) {
    if (section === "saved") {
      if (saved === "loading") return "Loading what you saved\u2026";
      if (saved === "failed") {
        return "What you saved could not be read just now. Scan tries again.";
      }
      return "Nothing saved yet. What the capture routines bring in shows "
        + "here the moment it is saved.";
    }
    if (section === "dossiers") {
      return "No dossiers or plans yet. They show here as they are written.";
    }
    return "No retros yet. Scan looks for them.";
  }

  const api = { SECTIONS, COLUMNS, DEFAULT_SORT, WHENS, LENGTHS, ORIGIN_LABEL,
    VIA_LABEL, sectionOf, nextSort, sourceLabel, lengthMinutes, lengthLabel,
    lengthBand, rowDay, projectOf, addDays, whenMatches, whenLabel, fold,
    terms, matchesSearch, blankFilters, passes, filterRows, facets, anyFilter,
    sortRows, runTitle, logName, shortDay, dayLabel, weekLabel, weekEnd,
    foldRuns, foldLabel, worklogTree, pictureOf, splitPictures, textFinds,
    emptyText };
  root.RDR = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
