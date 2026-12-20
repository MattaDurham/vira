// Lists and boards that keep what is already on screen: the ideas queue, the
// Forge board and its list, the people list and the build story's spine.
// The real functions run in a VM against a small DOM and synthetic rows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync('static/app.js', 'utf8');
const forge = fs.readFileSync('static/forge.js', 'utf8');
function section(src, start, end) {
  const i = src.indexOf(start);
  assert.notEqual(i, -1, 'missing section start: ' + start);
  const j = src.indexOf(end, i + start.length);
  assert.notEqual(j, -1, 'missing section end: ' + end);
  return src.slice(i, j);
}
let made = 0;
class Node {
  constructor(tag = 'div', cls = '', text = null) {
    made++;
    this.tagName = tag; this.className = cls || ''; this.kids = []; this.dataset = {}; this.style = {};
    this.attrs = {}; this.on = {}; this.parent = null; this.text = text == null ? '' : String(text);
    const has = (c) => this.className.split(' ').includes(c);
    this.classList = {
      contains: has, add: (...cs) => cs.forEach((c) => { if (!has(c)) this.className = (this.className + ' ' + c).trim(); }),
      remove: (c) => { this.className = this.className.split(' ').filter((x) => x !== c).join(' '); },
      toggle: (c, on = !has(c)) => { if (on) this.classList.add(c); else this.classList.remove(c); },
    };
  }
  set innerHTML(v) { this.kids.forEach((k) => { k.parent = null; }); this.kids = []; this.text = ''; }
  get textContent() { return this.text + this.kids.map((k) => k.textContent).join(''); }
  set textContent(v) { this.innerHTML = ''; this.text = String(v); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this); this.parent = null; }
  add(n, i) {
    for (const k of n.tagName === '#fragment' ? n.kids.slice() : [n]) { k.remove(); this.kids.splice(i++, 0, k); k.parent = this; }
    return n;
  }
  appendChild(n) { return this.add(n, this.kids.length); }
  append(...ns) { ns.forEach((n) => this.appendChild(n instanceof Node ? n : new Node('#text', '', n))); }
  insertBefore(n, at) { return this.add(n, this.kids.indexOf(at)); }
  replaceChildren(...ns) { this.innerHTML = ''; this.append(...ns); }
  replaceWith(n) { const p = this.parent, i = p.kids.indexOf(this); this.remove(); p.add(n, i); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  fire(t, e = {}) { (this.on[t] || []).forEach((f) => f({ target: this, preventDefault() {}, stopPropagation() {}, ...e })); }
  all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
  is(sel) {
    const [, classes, attr] = sel.match(/^((?:\.[\w-]+)*)(?:\[data-([\w-]+)\])?$/);
    return classes.split('.').filter(Boolean).every((c) => this.classList.contains(c))
      && (!attr || attr.replace(/-(\w)/g, (_, x) => x.toUpperCase()) in this.dataset);
  }
  querySelectorAll(sel) { return this.all().filter((n) => n.is(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let n = this; n; n = n.parent) if (n.is(sel)) return n; return null; }
  getBoundingClientRect() { return this.rect(); }
}
const el = (tag, cls, text) => new Node(tag, cls, text);
const documentStub = { createElement: (t) => new Node(t), createTextNode: (t) => new Node('#text', '', t),
  createDocumentFragment: () => new Node('#fragment') };
const drawn = (n) => [n.tagName, n.className, n.text, n.value, n.title, n.href, n.src, n.dataset, n.kids.map(drawn)];
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------- the ideas queue ----------
function ideas() {
  const nodes = { '#ideas-list': new Node(), '#idea-count': new Node(), '#idea-tagbtn': new Node() };
  const ctx = vm.createContext({ console, el, document: documentStub, Date, $: (s) => nodes[s] || null,
    localStorage: { getItem: () => null, setItem() {} }, lsGet: (k, d) => d, lsSet() {},
    longPress() {}, dropImages() {}, cardAction() {}, queueNotes: () => [], renderProjectControls() {} });
  ctx.runsState = { session: [] };
  for (const [a, b] of [['const fmtTime = ', 'const initials'], ['let ideasCache = [];', 'const ideaLaunching = new Map();'],
    ['function jobPhase(', '\n}\n'], ['function appendLinkified(', '\n}\n'], ['function ideaImageStrip(', '\n}\n'],
    ['function renderFiled(', '\n}\n'], ['function appendFiledPointer(', '\n}\n'],
    ['const ideaLaunching = new Map();', 'async function fetchRelated('], ['function toggleIdeaHistory(', '// The nudge the owner'],
    ['function clearIdeaFilters(', '// The foot of the queue names where']]) {
    vm.runInContext(section(app, a, b) + (b === '\n}\n' ? b : ''), ctx);
  }
  const run = (code) => vm.runInContext(code, ctx);
  return { ctx, run, list: nodes['#ideas-list'],
    set(items, projects = ['Vira', 'Other']) { ctx.next = items; ctx.names = projects; run('ideasCache = next; projectsCache = names;'); },
    row(id) { return nodes['#ideas-list'].querySelectorAll('.idea[data-idea-id]').find((n) => n.dataset.ideaId === id); } };
}
const started = Date.now() / 1000 - 300;
const idea = (id, extra = {}) => ({ id, text: 'Idea ' + id, status: 'open', project: 'Vira', source: 'chat', note: '',
  created: '2026-01-01T10:00:00Z', updated: '2026-01-0' + (1 + Number(id.at(-1))) + 'T10:00:00Z',
  tags: { theme: ['speed'], module: ['work'] }, images: [], ...extra });
{
  const q = ideas();
  q.set([idea('i1'), idea('i2'), idea('i3', { status: 'proposed' }), idea('i4', { status: 'deferred' })]);
  q.run('renderIdeas()');
  assert.deepEqual(q.list.querySelectorAll('.idea[data-idea-id]').map((n) => n.dataset.ideaId), ['i3', 'i2', 'i1']);
  const [one, two] = [q.row('i1'), q.row('i2')];
  // typing in the search: rows that still match are the rows already built
  made = 0;
  q.run('ideaQuery = "idea i1"; renderIdeas()');
  assert.equal(q.row('i1'), one);
  assert.equal(q.row('i2'), undefined);
  q.run('ideaQuery = ""; renderIdeas()');
  assert.equal(q.row('i2'), two, 'a row filtered out and back is the same row');
  assert.ok(made < 60, 'two search pauses rebuild no row, made ' + made);
  // a session moving swaps its own row and no other, in place
  q.ctx.runsState.session = [{ id: 'job1', idea_id: 'i1', status: 'running', started }];
  q.run('syncIdeaLive()');
  assert.equal(q.row('i2'), two);
  assert.notEqual(q.row('i1'), one);
  assert.match(q.row('i1').textContent, /Session working.*started 5 min ago/);
  assert.deepEqual(q.list.querySelectorAll('.idea[data-idea-id]').map((n) => n.dataset.ideaId), ['i3', 'i2', 'i1']);
  q.ctx.runsState.session = [{ id: 'job1', idea_id: 'i1', status: 'running', awaiting: 'ask', started }];
  q.run('syncIdeaLive()');
  assert.match(q.row('i1').textContent, /Session needs you.*Answer it/);
  // an edit in progress on one idea, and an open panel on another, outlive a third's session
  q.ctx.box = two;
  Node.prototype.focus = () => {};
  q.run('editIdea(box, ideasCache[1])');
  const form = q.list.querySelector('.idea-edit');
  assert.ok(form, 'the edit form is up');
  const third = q.row('i3');
  third.appendChild(new Node('div', 'idea-similar'));
  q.ctx.runsState.session = [];
  q.run('syncIdeaLive()');
  assert.doesNotMatch(q.row('i1').textContent, /Session/);
  assert.equal(q.list.querySelector('.idea-edit'), form, 'a half-typed edit survives');
  assert.equal(q.row('i3'), third);
  // a filed idea's row follows its session too
  q.run('ideaFiledView = true; renderIdeas()');
  q.ctx.runsState.session = [{ id: 'job4', idea_id: 'i4', status: 'running', started }];
  q.run('syncIdeaLive()');
  assert.match(q.row('i4').textContent, /Session working/);
}
{
  // everything a row shows: change it, and the list reads like one drawn from scratch
  const rich = { items: [idea('i1', { note: 'planned', images: [{ id: 'm1', name: 'shot', text: 'a chart' }] }), idea('i2')],
    projects: ['Vira', 'Other'], filter: ['theme:speed'], axes: [['module', 'Module'], ['theme', 'Theme']],
    session: [{ id: 'job12345', idea_id: 'i1', status: 'running', awaiting: 'reply', started }],
    launching: [['i2', { mode: 'plan', jid: null, at: Date.now() - 180000 }]] };
  const q = ideas();
  const items = clone(rich.items);
  const show = (w, v, list) => {
    list.forEach((it, i) => { for (const k of Object.keys(it)) delete it[k]; Object.assign(it, clone(v.items[i])); });
    w.set(list, clone(v.projects));
    w.ctx.v = clone(v);
    w.run('ideaTagFilter = v.filter; IDEA_AXES = v.axes; runsState.session = v.session;'
      + 'ideaLaunching.clear(); v.launching.forEach(([k, l]) => ideaLaunching.set(k, l)); renderIdeas()');
  };
  const spots = [];
  (function walk(v, at) {
    if (v && typeof v === 'object') Object.keys(v).forEach((k) => walk(v[k], [...at, k])); else spots.push(at);
  })(rich, []);
  let tried = 0;
  for (const at of spots) {
    const v = clone(rich), was = at.reduce((x, k) => x[k], v);
    const to = typeof was === 'number' ? was - 600 * (was > 1e12 ? 1000 : 1) : at.at(-1) === 'status' && at[0] === 'items' ? 'proposed'
      : at.at(-1) === 'updated' ? '2026-01-09T10:00:00Z' : at.at(-1) === 'awaiting' ? 'ask' : was + 'x';
    at.slice(0, -1).reduce((x, k) => x[k], v)[at.at(-1)] = to;
    show(q, rich, items);
    show(q, v, items);
    const fresh = ideas();
    show(fresh, v, clone(rich.items));
    assert.deepEqual(drawn(q.list), drawn(fresh.list), 'stale after changing ' + at.join('.'));
    tried++;
  }
  assert.ok(tried > 35, 'tried ' + tried);
  // a tag switched off as a filter loses its mark on the rows that stay
  show(q, rich, items);
  show(q, { ...rich, filter: [] }, items);
  const unfiltered = ideas();
  show(unfiltered, { ...rich, filter: [] }, clone(rich.items));
  assert.deepEqual(drawn(q.list), drawn(unfiltered.list), 'stale after clearing the tag filter');
  // Similar and History panels close on the next draw, as they always have
  show(q, rich, items);
  const row = q.row('i2');
  q.ctx.box = row; q.ctx.window = { ViraHistory: { mountFor() {} } };
  q.run('toggleIdeaHistory(box, ideasCache[1], document.createElement("button"))');
  assert.ok(row.querySelector('.idea-history'));
  q.run('renderIdeas()');
  assert.equal(q.list.querySelector('.idea-history'), null);
}

// ---------- the Forge board: pan and zoom move it, nothing is rebuilt ----------
{
  const nodes = { '#forge-viewport': new Node(), '#forge-world': new Node(), '#forge-zoom-value': new Node() };
  nodes['#forge-viewport'].rect = () => ({ left: 10, top: 20, width: 800, height: 600 });
  nodes['#forge-viewport'].setPointerCapture = () => {};
  const frames = [];
  const state = { zoom: 1, panX: 25, panY: 55, library: 'flows', everything: [], sources: {}, query: '', filter: 'all',
    groupBy: 'none', current: null, selectedRow: null };
  let boards = 0, libraries = 0, answer = { rows: [{ id: 'a', name: 'A', state: 'running' }], sources: { flows: { status: 'ok' } } };
  const ctx = vm.createContext({ state, q: (s) => nodes[s], requestAnimationFrame: (f) => frames.push(f), toast() {},
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)), renderBoard: () => { boards++; }, renderWires() {}, closeInspector() {},
    requestRaw: async () => clone(answer), JSON, String, Math });
  vm.runInContext(section(forge, '  function placeWorld(', '  function measureCards('), ctx);
  vm.runInContext(section(forge, '  function zoomAt(', '  /* ---------- keys and binding'), ctx);
  vm.runInContext('bindViewport()', ctx);
  const view = nodes['#forge-viewport'], world = nodes['#forge-world'];
  const on = { button: 0, pointerId: 1, target: { closest: () => null } };
  view.fire('pointerdown', { ...on, clientX: 100, clientY: 100 });
  for (let i = 1; i <= 10; i++) view.fire('pointermove', { pointerId: 1, clientX: 100 + i * 4, clientY: 100 - i });
  assert.equal(frames.length, 1, 'ten moves in one frame draw once');
  frames.shift()();
  assert.equal(world.style.transform, 'translate(65px, 45px) scale(1)');
  view.fire('pointermove', { pointerId: 1, clientX: 100, clientY: 100 });
  frames.shift()();
  assert.equal(world.style.transform, 'translate(25px, 55px) scale(1)', 'the next frame draws again');
  view.fire('wheel', { deltaY: -1, clientX: 210, clientY: 220 });
  frames.shift()();
  assert.match(world.style.transform, /scale\(1\.09\)$/);
  assert.equal(nodes['#forge-zoom-value'].textContent, '109%');
  assert.equal(boards, 0, 'no card or wire is rebuilt');

  // the list's 20-second read draws only when there is something new to show
  ctx.renderLibrary = () => { libraries++; state.everythingDrawn = vm.runInContext('everythingKey()', ctx); };
  vm.runInContext(section(forge, '  function everythingKey(', '  function sourceLine('), ctx);
  const read = (arg = '') => vm.runInContext(`loadEverything(${arg})`, ctx);
  (async () => {
    await read();
    assert.equal(libraries, 1);
    await read('{ timer: true }');
    assert.equal(libraries, 1, 'nothing new: the list is left alone');
    await read();
    assert.equal(libraries, 2, 'a read someone asked for always draws');
    for (const change of [() => { answer.rows[0].state = 'paused'; }, () => { answer.sources.flows.status = 'error'; },
      () => { answer.rows = []; }, () => { state.current = { id: 'f1', kind: 'flow' }; }, () => { state.selectedRow = 'a'; },
      () => { state.current.rowId = 'a'; }]) {
      const before = libraries;
      change();
      await read('{ timer: true }');
      assert.equal(libraries, before + 1, 'drawn after ' + change);
    }
    (async () => {
  // a status that could not be saved is not left showing on the kept row
  const q = ideas();
  q.ctx.put = async () => { throw new Error('busy'); }; q.ctx.alert = () => {};
  q.set([idea('i1')]); q.run('renderIdeas()');
  const shown = () => q.row('i1').querySelectorAll('.idea-status').at(-1);   // project, then status
  const status = shown();
  status.value = 'done'; status.fire('change');
  await new Promise(setImmediate);
  q.run('renderIdeas()');
  assert.equal(shown().value, 'open');
  console.log('Redraw UI passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
  })().catch((e) => { console.error(e); process.exitCode = 1; });
}

// ---------- people: one listener, the same rows ----------
{
  const list = new Node(); let opened = [], people = [{ id: 'p1', name: 'Pat Example', imsg_n: 1200, has_profile: true }, { id: 'p2', name: 'Sam Example' }];
  const ctx = vm.createContext({ el, document: documentStub, URLSearchParams, peopleSort: 'recent', $: () => list,
    avatarNode: () => new Node('div', 'avatar'), openPerson: (id) => opened.push(id), api: async () => ({ people }) });
  vm.runInContext('let peopleCache = [];' + section(app, 'async function loadPeople(q) {', '// ---------- the contact card'), ctx);
  (async () => {
    await vm.runInContext('loadPeople()', ctx);
    assert.equal(list.kids.length, 2);
    assert.match(list.kids[0].textContent, /^Pat Example1,200 msgsprofile$/);
    people = people.slice().reverse();
    await vm.runInContext('loadPeople()', ctx);
    list.fire('click', { target: list.kids[0].all()[0] });
    list.fire('click', { target: list.kids[1] });
    list.fire('click', { target: list });
    assert.deepEqual(opened, ['p2', 'p1']);
  })().catch((e) => { console.error(e); process.exitCode = 1; });
}

// ---------- the build story's spine: measure everything, then write ----------
{
  const body = new Node(), tl = new Node('div', 'bs-tl'), fill = new Node('div', 'bs-spine-fill');
  const log = [];
  const rect = (top, height) => () => { log.push('read'); return { top, height }; };
  body.rect = rect(0, 200); tl.rect = rect(-40, 900);
  fill.style = { set height(v) { log.push('write'); this.value = v; } };
  body.appendChild(tl); tl.appendChild(fill);
  const days = [60, 109, 111, 300].map((top) => { const d = new Node('div', 'bs-day'); d.rect = rect(top, 10); tl.appendChild(d); return d; });
  days[3].classList.add('lit');
  const ctx = vm.createContext({ $: () => body, Math });
  vm.runInContext(section(app, 'function bsOnScroll() {', '// Hand the story off'), ctx);
  vm.runInContext('bsOnScroll()', ctx);
  assert.match(fill.style.value, /^150(\.0+\d)?px$/);
  assert.deepEqual(days.map((d) => d.classList.contains('lit')), [true, true, false, false]);
  assert.ok(log.lastIndexOf('read') < log.indexOf('write'), log.join(' '));
}
