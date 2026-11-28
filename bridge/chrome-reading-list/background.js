/* Service worker: runs a pass (queue.js) on a timer and when a page is
   added to the Chrome reading list, with the real chrome.* calls.

   Pages are read in a separate minimized window that this extension opens
   for the pass and closes after it, so the owner's own tabs are never
   touched. Each page is loaded with the owner's own sign-ins, given a few
   seconds to finish rendering, read with Defuddle (the Obsidian Web
   Clipper's extraction library, vendor/defuddle.js), and closed. */
"use strict";

importScripts("queue.js");

const ALARM = "vira-chrome-reading-pass";
const DEFAULT_BASE = "http://localhost:8377";
// Bounds on one page: the load itself, then a pause for pages that draw
// their article with scripts after "complete".
const LOAD_TIMEOUT_MS = 45000;
const SETTLE_MS = 2500;
// A Vira call that takes longer than this is treated as Vira being away.
const FETCH_TIMEOUT_MS = 20000;

let running = false;

const store = {
  async get(key) { return (await chrome.storage.local.get(key))[key]; },
  async set(key, value) { await chrome.storage.local.set({ [key]: value }); },
};

async function options() {
  const o = await chrome.storage.local.get(["base", "token"]);
  return { base: (o.base || DEFAULT_BASE).replace(/\/+$/, ""), token: o.token || "" };
}

// Ask Vira for the pairing token. Vira answers only this extension (it
// checks the Origin Chrome stamps on the call), only from this computer.
async function pair() {
  const { base } = await options();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + "/api/chrome-reading/pair", { method: "POST", signal: ctl.signal });
    let body = {};
    try { body = await res.json(); } catch (_) { /* not JSON */ }
    if (!res.ok || !body.token) throw new Error("Vira did not pair: " + (body.detail || res.status));
    await chrome.storage.local.set({ token: body.token });
    return body.token;
  } finally {
    clearTimeout(timer);
  }
}

async function post(path, body, retried = false) {
  let { base, token } = await options();
  if (!token) token = await pair();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + path, {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", "x-vira-token": token },
      body: JSON.stringify(body),
    });
    if (res.status === 401 && !retried) {
      // The token was replaced in Vira (a new one made on the Config card).
      await chrome.storage.local.remove("token");
      return post(path, body, true);
    }
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (_) { /* not JSON */ }
      throw new Error(`Vira answered ${res.status}: ${detail}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

let passWindow = null;

async function pageTab(url) {
  if (passWindow == null) {
    // A blank first tab holds the window open while page tabs come and go.
    const w = await chrome.windows.create({ url: "about:blank", focused: false, state: "minimized" });
    passWindow = w.id;
  }
  const tab = await chrome.tabs.create({ windowId: passWindow, url, active: true });
  return tab.id;
}

function loaded(tabId) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listen); clearTimeout(timer); resolve(); };
    const listen = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const timer = setTimeout(done, LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(listen);
    chrome.tabs.get(tabId).then((t) => { if (t.status === "complete") done(); }, done);
  });
}

// Runs inside the page (isolated world), after vendor/defuddle.js.
function readPage() {
  /* global Defuddle */
  const r = new Defuddle(document, { markdown: true, url: location.href, useAsync: false }).parse();
  return { final_url: location.href, title: r.title || document.title || "",
           author: r.author || "", site: r.site || "", published: r.published || "",
           description: r.description || "", markdown: r.content || "" };
}

async function extract(url) {
  const tabId = await pageTab(url);
  try {
    await loaded(tabId);
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    await chrome.scripting.executeScript({ target: { tabId }, files: ["vendor/defuddle.js"] });
    const [out] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage });
    if (!out || !out.result) throw new Error("the page could not be read");
    return out.result;
  } finally {
    chrome.tabs.remove(tabId).catch(() => {});
  }
}

async function pass(reason) {
  if (running) return;
  running = true;
  let report;
  try {
    const out = await ViraQueue.runPass({ readingList: chrome.readingList, extract, post, store });
    report = out.report;
    const every = Math.max(5, out.config.interval_min | 0 || 30);
    const alarm = await chrome.alarms.get(ALARM);
    if (!alarm || alarm.periodInMinutes !== every) {
      await chrome.alarms.create(ALARM, { periodInMinutes: every, delayInMinutes: every });
    }
  } catch (err) {
    report = { at: new Date().toISOString(), error: String((err && err.message) || err) };
  } finally {
    if (passWindow != null) {
      chrome.windows.remove(passWindow).catch(() => {});
      passWindow = null;
    }
    running = false;
  }
  report.reason = reason;
  await store.set("lastPass", report);
  chrome.action.setBadgeText({ text: report.error ? "!" : "" });
  chrome.action.setTitle({ title: report.error ? "Vira: " + report.error
    : `Vira: last pass ${report.at}, ${report.sent} sent, ${report.marked + report.removed} done` });
  return report;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM, { periodInMinutes: 30, delayInMinutes: 1 });
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM, { periodInMinutes: 30, delayInMinutes: 1 });
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) pass("timer"); });
// A page saved for later is read about a minute after it is added, which
// also gives Chrome sync time to bring in entries saved on the phone.
chrome.readingList.onEntryAdded.addListener(() => {
  chrome.alarms.create(ALARM + "-soon", { delayInMinutes: 1 });
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM + "-soon") pass("added"); });
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === "pass-now") { pass("by hand").then(reply); return true; }
  return false;
});
