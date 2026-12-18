// Exercise the real Galaxy loader, Library handoff and filters on the flat canvas.
import assert from "node:assert/strict";

const ctx = new Proxy({}, { get: () => () => ({ width: 1, addColorStop() {} }) });
class Element {
  style = {}; classList = { toggle() {}, contains() { return false; } };
  children = []; handlers = {}; dataset = {};
  clientWidth = 1100; clientHeight = 700;
  addEventListener(type, fn) { this.handlers[type] = fn; }
  setAttribute() {}
  append(...items) { this.children.push(...items); }
  appendChild(child) { this.append(child); return child; }
  set innerHTML(value) { this.children = []; }
  getContext() { return ctx; }
}
const elements = new Map(), requests = [], layouts = [];
const $ = key => {
  if (!elements.has(key)) elements.set(key, new Element());
  return elements.get(key);
};
let view = "orbits", fail = true, polls = 0;
Object.assign(globalThis, {
  window: globalThis, devicePixelRatio: 1, REDUCED_MOTION: true, $,
  document: { addEventListener() {}, createTextNode: String,
    createElement: () => new Element(), querySelectorAll: () => [] },
  ResizeObserver: class { observe() {} }, IntersectionObserver: class { observe() {} },
  el: (tag, cls, text) => Object.assign(new Element(), {textContent: text}),
  fmtTime: String, initials: String, errText: e => e.message,
  lsGet: (key, fallback) => fallback, lsSet() {},
  setWorldView: v => { view = v; },
  setTimeout: fn => queueMicrotask(fn),
  api: async path => {
    if (path === "/api/world/subsets") return {subsets: []};
    requests.push(path);
    if (fail) throw Error("offline");
    if (++polls <= 65) return {status: "building", ticket: "same", message: "Reading"};
    return {status: "ok", generated: "now", layout: {basis: "test"},
      kinds: [{id: "note", label: "Notes", count: 3}], lenses: [],
      nodes: ["a", "b", "c"].map(id => ({id, name: id, kind: "note"})),
      edges: [{a: "a", b: "b", weight: 1, signals: []}]};
  },
  post: async (path, {ids}) => {
    assert.equal(path, "/api/world/subsets/layout");
    layouts.push(ids);
    return {status: "ok", positions: {}, layout: {},
      lens: {id: "clusters", label: "Clusters", bands: [], node_band: {}}};
  },
});
await import("../static/atlas.js");
const request = {name: "Two notes", ids: ["a", "b"]};
assert.equal(await worldOpenSubset(request), null);
const empty = $("#atlas-empty");
assert.match(empty.children[0].textContent, /offline/);
fail = false;
empty.children[1].handlers.click();
const loading = atlasLoad();
const result = await worldOpenSubset(request);
assert.equal(await loading, true, empty.children[0]?.textContent);
assert.deepEqual(result, {id: null});
assert.equal(view, "galaxy");
assert.equal(requests.filter(p => p === "/api/world/display").length, 2);
assert.equal(requests.filter(p => p.endsWith("?ticket=same")).length, 65);
assert.deepEqual(layouts, [["a", "b"]]);
assert.match($("#atlas-meta").textContent, /^2 items/);
$("#atlas-subset-bar").children.at(-1).handlers.click();
assert.match($("#atlas-meta").textContent, /^3 items/);
$("#atlas-search").handlers.input({target: {value: "b"}});
const shown = $("#atlas-subset-shown");
assert.equal(shown.disabled, false);
shown.handlers.click();
await Promise.resolve();
assert.deepEqual(layouts.at(-1), ["b"]);
assert.match($("#atlas-meta").textContent, /^1 item /);
