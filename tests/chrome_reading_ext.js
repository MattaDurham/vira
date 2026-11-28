// The Chrome reading list extension's pass (bridge/chrome-reading-list/
// queue.js) against a stubbed chrome.readingList and a stubbed Vira.
// Run: node tests/chrome_reading_ext.js
"use strict";

const assert = require("assert");
const path = require("path");
const Q = require(path.join(__dirname, "..", "bridge", "chrome-reading-list", "queue.js"));

function world(entries, statuses, cfg = {}) {
  const list = entries.map((e) => Object.assign({ hasBeenRead: false }, e));
  const calls = { update: [], remove: [], clips: [], extracted: [] };
  const kv = {};
  return {
    calls, list, kv,
    deps: {
      now: () => new Date(2026, 10, 28, 9, 0).getTime(),
      readingList: {
        query: async () => list.map((e) => Object.assign({}, e)),
        updateEntry: async (u) => { calls.update.push(u); },
        removeEntry: async (u) => { calls.remove.push(u); },
      },
      extract: async (url) => {
        calls.extracted.push(url);
        if (url.includes("broken")) throw new Error("timed out");
        return { title: "T " + url, markdown: "body" };
      },
      post: async (p, body) => {
        if (p.endsWith("/check")) {
          const out = {};
          body.urls.forEach((u) => { out[u] = statuses[u] || "new"; });
          return Object.assign({ statuses: out, after_filed: "mark_read", per_pass: 5 }, cfg);
        }
        calls.clips.push(body);
        return { status: body.error ? "failed" : "received" };
      },
      store: { get: async (k) => kv[k], set: async (k, v) => { kv[k] = v; } },
    },
  };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("a filed page is marked read; nothing else is touched in Chrome", async () => {
  const w = world([{ url: "https://a.example/1" }, { url: "https://a.example/2" },
                   { url: "https://a.example/3" }],
                  { "https://a.example/1": "filed", "https://a.example/2": "received",
                    "https://a.example/3": "thin" });
  const { report } = await Q.runPass(w.deps);
  assert.deepStrictEqual(w.calls.update, [{ url: "https://a.example/1", hasBeenRead: true }]);
  assert.deepStrictEqual(w.calls.remove, []);
  assert.deepStrictEqual(w.calls.extracted, []);   // received and thin are Vira's already
  assert.strictEqual(report.marked, 1);
});

test("remove and leave are the owner's choice from Vira", async () => {
  const s = { "https://a.example/1": "filed" };
  let w = world([{ url: "https://a.example/1" }], s, { after_filed: "remove" });
  await Q.runPass(w.deps);
  assert.deepStrictEqual(w.calls.remove, [{ url: "https://a.example/1" }]);
  w = world([{ url: "https://a.example/1" }], s, { after_filed: "leave" });
  await Q.runPass(w.deps);
  assert.deepStrictEqual(w.calls.update, []);
  assert.deepStrictEqual(w.calls.remove, []);
});

test("new pages are read oldest first, a few per pass, and read entries are ignored", async () => {
  const w = world([{ url: "https://a.example/new", creationTime: 30 },
                   { url: "https://a.example/old", creationTime: 10 },
                   { url: "https://a.example/mid", creationTime: 20 },
                   { url: "https://a.example/done", creationTime: 1, hasBeenRead: true }],
                  {}, { per_pass: 2 });
  const { report } = await Q.runPass(w.deps);
  assert.deepStrictEqual(w.calls.extracted, ["https://a.example/old", "https://a.example/mid"]);
  assert.strictEqual(report.unread, 3);
  assert.strictEqual(report.skipped, 1);
  assert.strictEqual(w.calls.clips[0].added, new Date(10).toISOString());
});

test("a failure is sent to Vira, not dropped, and not retried the same day", async () => {
  const w = world([{ url: "https://a.example/broken" }], {});
  const first = await Q.runPass(w.deps);
  assert.strictEqual(first.report.failed, 1);
  assert.strictEqual(w.calls.clips[0].error, "timed out");
  // Vira now says "failed": the same day, the page is left alone.
  w.deps.post = (orig => async (p, b) => {
    if (p.endsWith("/check")) return { statuses: { "https://a.example/broken": "failed" }, per_pass: 5 };
    return orig(p, b);
  })(w.deps.post);
  await Q.runPass(w.deps);
  assert.strictEqual(w.calls.extracted.length, 1);
  // The next day it is tried again.
  w.deps.now = () => new Date(2026, 10, 29, 9, 0).getTime();
  await Q.runPass(w.deps);
  assert.strictEqual(w.calls.extracted.length, 2);
});

test("a page gone from the list is forgotten", async () => {
  const w = world([{ url: "https://a.example/broken" }], {});
  await Q.runPass(w.deps);
  assert.ok(w.kv.tried["https://a.example/broken"]);
  w.list.length = 0;
  await Q.runPass(w.deps);
  assert.deepStrictEqual(w.kv.tried, {});
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log("ok   " + name); }
    catch (e) { failed += 1; console.log("FAIL " + name + "\n" + e.stack); }
  }
  if (failed) { console.log(failed + " failed"); process.exit(1); }
  console.log(tests.length + " passed");
})();
