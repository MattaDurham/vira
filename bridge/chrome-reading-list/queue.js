/* One pass over the Chrome reading list, with every Chrome and network
   call passed in, so tests/chrome_reading_ext.js can run it in Node with
   stubs. background.js supplies the real chrome.* calls.

   A pass:
     1. list the unread entries (chrome.readingList.query)
     2. ask Vira which of them it already has (POST /api/chrome-reading/check)
     3. for each one Vira has saved to the vault ("filed"): mark it read,
        remove it, or leave it, as the owner chose in Vira's settings.
        Only a filed page is touched, so a crash anywhere earlier leaves
        the entry unread and it is sent again.
     4. read a few new pages (or ones that failed on an earlier day) and
        send each to Vira (POST /api/chrome-reading/clip).
   Vira owns the rules (how many failed days give up, what is too short);
   the extension only remembers which day it last tried a page, so a page
   that failed this morning is not reopened every half hour. */
"use strict";

const ViraQueue = (() => {
  const SEND = new Set(["new", "failed"]);

  function localDay(now) {
    const d = new Date(now);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // Which entries to read this pass: Vira wants them, not tried today,
  // oldest first (the order they were added), at most perPass.
  function choose(unread, statuses, tried, today, perPass) {
    return unread
      .filter((e) => SEND.has(statuses[e.url]) && tried[e.url] !== today)
      .sort((a, b) => (a.creationTime || 0) - (b.creationTime || 0))
      .slice(0, Math.max(0, perPass | 0));
  }

  async function runPass(deps) {
    const { readingList, extract, post, store, now = Date.now } = deps;
    const report = { at: new Date(now()).toISOString(), unread: 0, marked: 0,
                     removed: 0, sent: 0, failed: 0, skipped: 0, error: "" };
    const all = await readingList.query({});
    const unread = all.filter((e) => !e.hasBeenRead);
    report.unread = unread.length;
    const answer = await post("/api/chrome-reading/check", { urls: unread.map((e) => e.url) });
    const statuses = answer.statuses || {};
    const after = answer.after_filed || "mark_read";

    for (const e of unread) {
      if (statuses[e.url] !== "filed") continue;
      if (after === "mark_read") {
        await readingList.updateEntry({ url: e.url, hasBeenRead: true });
        report.marked += 1;
      } else if (after === "remove") {
        await readingList.removeEntry({ url: e.url });
        report.removed += 1;
      }
    }

    const today = localDay(now());
    const tried = (await store.get("tried")) || {};
    const todo = choose(unread, statuses, tried, today, answer.per_pass || 5);
    report.skipped = unread.filter((e) => SEND.has(statuses[e.url])).length - todo.length;
    for (const e of todo) {
      tried[e.url] = today;
      let page;
      try {
        page = await extract(e.url);
      } catch (err) {
        page = { error: String((err && err.message) || err || "extraction failed").slice(0, 400) };
      }
      const body = Object.assign({ url: e.url, title: e.title || "",
                                   added: e.creationTime ? new Date(e.creationTime).toISOString() : "" },
                                 page || {});
      if (!body.title) body.title = e.title || "";
      await post("/api/chrome-reading/clip", body);
      if (body.error) report.failed += 1; else report.sent += 1;
    }
    // Only urls still on the list are remembered, so the map stays small.
    const live = new Set(unread.map((e) => e.url));
    for (const u of Object.keys(tried)) if (!live.has(u)) delete tried[u];
    await store.set("tried", tried);
    return { report, config: answer };
  }

  return { runPass, choose, localDay };
})();

if (typeof module !== "undefined") module.exports = ViraQueue;
