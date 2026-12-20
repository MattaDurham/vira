// Run the shipped iPad desk code against stand-ins for Safari: turning the
// screen, window positions, holding a finger, and giving memory back.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = (name) => fs.readFileSync('static/' + name, 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), html = read('index.html'), atlas = read('atlas.js'), library = read('library.js');
// from the first line given up to and including the next line that is `end`
function slice(text, start, end = '\n}\n') {
  const a = text.indexOf(start);
  assert.ok(a >= 0, 'the page still has: ' + start);
  return text.slice(a, text.indexOf(end, a) + end.length);
}
function clock() {
  let now = 0, next = 1;
  const waiting = new Map();
  return {
    setTimeout: (fn, ms) => { waiting.set(next, { fn, at: now + ms }); return next++; },
    clearTimeout: (id) => waiting.delete(id),
    run(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...waiting].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        waiting.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = end;
    },
  };
}
function events() {
  const on = {};
  return {
    on,
    addEventListener: (type, fn, opts) => (on[type] ||= []).push({ fn, opts }),
    fire: (type, e = {}) => (on[type] || []).forEach((l) => l.fn(e)),
  };
}

// ---- turning the screen ----
// device: points across. honours: does Safari follow a changed page width?
function tablet(device, { honours = true, stored = {}, flag = true } = {}) {
  const t = clock(), win = events(), mq = events();
  const s = { device, reloads: 0, writes: 0, scrollY: 0, stored, told: [] };
  let content = 'width=device-width, initial-scale=1, viewport-fit=cover';
  const width = () => {
    const asked = honours && content.match(/width=(\d+)/);
    if (!asked) return s.device;
    return /initial-scale=1/.test(content) ? Math.max(+asked[1], s.device) : +asked[1];
  };
  const window = Object.assign(win, {
    VIRA_TOUCH_TABLET: flag,
    matchMedia: () => ({ addEventListener: mq.addEventListener, get matches() { return width() >= 1100; } }),
    visualViewport: { get width() { return width(); }, get scale() { return s.device / width(); } },
    get scrollY() { return s.scrollY; }, scrollTo: (x, y) => { s.scrollY = y; },
  });
  vm.runInNewContext(html.match(/<script id="touch-layout">([\s\S]*?)<\/script>/)[1], {
    window, setTimeout: t.setTimeout, clearTimeout: t.clearTimeout,
    location: { reload: () => s.reloads++ },
    sessionStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; }, removeItem: (k) => { delete stored[k]; } },
    document: { querySelector: () => ({ get content() { return content; },
      set content(v) { const was = width() >= 1100; content = v; s.writes++;
        if (was !== width() >= 1100) mq.fire('change'); win.fire('resize'); } }) },
  });
  const api = window.ViraTouchLayout;
  s.api = api;
  if (api) { api.watch((x) => s.told.push({ ...x })); api.built(width() >= 1100); }
  s.roomy = () => width() >= 1100;
  s.turn = (w) => { const was = width() >= 1100; s.device = w; win.fire('resize'); win.fire('orientationchange');
    if (was !== width() >= 1100) mq.fire('change'); t.run(3000); return s.told.at(-1); };
  t.run(3000);
  return s;
}
function turning() {
  const desk = tablet(1194);
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(desk.turn(i % 2 ? 1194 : 834), { mode: 'desk', held: true, real: i % 2 ? 1194 : 834 });
    assert.equal(desk.roomy(), true, 'the desk stays a desk');
  }
  assert.equal(desk.reloads, 0);
  const column = tablet(834);
  assert.deepEqual(column.turn(1194), { mode: 'column', held: true, real: 1194 });
  assert.equal(column.roomy(), false, 'the phone layout stays one');
  assert.equal(column.reloads, 0);
  // Safari ignores the request: say so, change nothing else, do not go round
  const deaf = tablet(1194, { honours: false });
  const before = deaf.writes;
  assert.deepEqual(deaf.turn(834), { mode: 'desk', held: false, real: 834 });
  assert.ok(deaf.writes - before <= 2, 'asked once, not forever');
  assert.equal(deaf.reloads, 0, 'and never reloads by itself');
  assert.equal(deaf.turn(1194).held, true, 'turning back is enough');
  // the same session remembers; the switch forgets, and only then reloads
  const again = tablet(834, { stored: { 'vira-layout-here': 'desk' } });
  assert.equal(again.roomy(), true, 'a reload while turned keeps the desk');
  again.api.switchLayout();
  assert.equal(again.reloads, 1);
  assert.equal(again.stored['vira-layout-here'], undefined, 'the next load picks by the screen');
  // remembered but not possible: what was really built wins
  const stuck = tablet(834, { honours: false, stored: { 'vira-layout-here': 'desk' } });
  assert.equal(stuck.told.at(-1).mode, 'column');
  assert.equal(stuck.told.at(-1).held, true);
  assert.equal(tablet(1512, { flag: false }).api, undefined, 'a Mac never gets any of this');

  for (const [isTablet, want] of [[true, 0], [false, 1]]) {
    const mq = events(); let reloads = 0;
    vm.runInNewContext(slice(app, 'DESKTOP_MQ.addEventListener("change"', '\n});\n'), {
      DESKTOP_MQ: mq, window: { VIRA_TOUCH_TABLET: isTablet }, $: () => null, location: { reload: () => reloads++ } });
    mq.fire('change');
    assert.equal(reloads, want, isTablet ? 'an iPad does not reload' : 'a Mac still does');
  }
}
function offers() {
  const t = clock(); let bar = null, switched = 0;
  const node = () => ({ kids: [], on: {}, setAttribute() {}, appendChild(n) { this.kids.push(n); }, append(...n) { this.kids.push(...n); },
    addEventListener(type, fn) { this.on[type] = fn; }, remove() { if (bar === this) bar = null; } });
  const box = { ...t, $: () => bar, el: (tag, cls, text) => Object.assign(node(), { text }),
    window: { ViraTouchLayout: { switchLayout: () => switched++ } }, document: { body: { appendChild: (n) => { bar = n; } } } };
  vm.runInNewContext(slice(app, 'const TOUCH_NARROW = 700') + 'this.offer = touchLayoutOffer;', box);
  box.offer({ mode: 'desk', held: true, real: 1194 }); assert.equal(bar, null);
  box.offer({ mode: 'desk', held: true, real: 834 }); assert.match(bar.kids[0].text, /Still showing the desk/);
  t.run(10000); assert.equal(bar, null, 'a suggestion goes by itself');
  box.offer({ mode: 'desk', held: true, real: 1194 }); box.offer({ mode: 'desk', held: true, real: 834 });
  assert.equal(bar, null, 'and is made once');
  box.offer({ mode: 'desk', held: true, real: 500 }); assert.match(bar.kids[0].text, /narrow/);
  t.run(60000); assert.ok(bar, 'one that matters stays');
  box.offer({ mode: 'desk', held: false, real: 834 }); assert.match(bar.kids[0].text, /could not keep the desk/);
  assert.equal(switched, 0); bar.kids[1].on.click(); assert.equal(switched, 1, 'only the button switches');
}

// ---- window positions ----
function positions() {
  const make = (isTablet, local, bar = 63) => {
    const pushed = [], posted = [], store = { ...local };
    const resize = events();
    const box = { window: { VIRA_TOUCH_TABLET: isTablet }, REDUCED_MOTION: false, ...clock(), addEventListener: resize.addEventListener,
      AbortSignal: { timeout: () => null }, UI_SYNC_KEYS: ['vira-desktop', 'vira-layout'],
      localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
      uiPush: (k, raw) => pushed.push(k), post: async (u, b) => { posted.push(b.keys); },
      fetch: async () => ({ json: async () => ({ instance: 'a', keys: box.server }) }), server: {},
      $: () => ({ getBoundingClientRect: () => ({ bottom: bar }) }) };
    vm.runInNewContext(slice(app, 'function lsGet(') + slice(app, 'function lsSet(')
      + slice(app, 'const DESK_KEY =', '\n\n') + slice(app, 'function desktopStore(') + slice(app, 'function saveWinState(')
      + slice(app, 'async function syncUiState(') + slice(app, 'let deskTopSeen') + slice(app, 'function deskLayoutTop(')
      + slice(app, 'function setWinRect(') + slice(app, 'const inlineRect =')
      + 'function roundRect(r) { return { ...r }; } Object.assign(this, { desktopStore, saveWinState, syncUiState, deskTop, deskLayoutTop, setWinRect, winRect });', box);
    return Object.assign(box, { pushed, posted, store });
  };
  const shared = JSON.stringify({ people: { x: 900, open: true } });
  const pad = make(true, { 'vira-desktop': shared, 'vira-instance': 'a' });
  assert.equal(pad.desktopStore().people.x, 900, 'starts from the shared positions');
  pad.saveWinState('people', { x: 20 });
  assert.equal(pad.desktopStore().people.x, 20);
  assert.equal(pad.desktopStore().people.open, true, 'the rest of the shared picture came along');
  assert.equal(pad.store['vira-desktop'], shared); assert.deepEqual(pad.pushed, []);
  const mac = make(false, { 'vira-desktop': shared, 'vira-instance': 'a' });
  mac.saveWinState('people', { x: 20 });
  assert.equal(JSON.parse(mac.store['vira-desktop']).people.x, 20); assert.deepEqual(mac.pushed, ['vira-desktop']);
  assert.equal(mac.store['vira-desktop-here'], undefined);

  const rect = { x: 5, y: 46, w: 300, h: 200 }, node = () => ({ style: {}, classList: { add() {}, remove() {} } });
  const a = node(), b = node();
  pad.setWinRect(a, rect); mac.setWinRect(b, rect);
  assert.deepEqual([a.style.top, a.style.height], ['63px', '183px'], 'below the iPad bar, same bottom edge');
  assert.deepEqual([b.style.top, b.style.height], ['46px', '200px'], 'the Mac draws what was saved');
  assert.equal(rect.y, 46, 'the saved rect is not touched');
  assert.deepEqual({ ...pad.winRect(a) }, rect, 'saving a layout on the iPad keeps the shared rect');
  a.style.top = '90px';
  assert.equal(pad.winRect(a).y, 90, 'a window that was moved saves where it is');
  assert.deepEqual({ ...mac.winRect(b) }, rect);
  assert.deepEqual([pad.deskTop(), pad.deskLayoutTop()], [63, 71]);
  assert.deepEqual([mac.deskTop(), mac.deskLayoutTop()], [44, 52]);

  return (async () => {
    // an older iPad copy must not be sent over what the Mac has since saved
    const newer = JSON.stringify({ people: { x: 1 } });
    for (const [box, sent, kept] of [[pad, undefined, newer], [mac, mac.store['vira-desktop'], mac.store['vira-desktop']]]) {
      box.server = { 'vira-desktop': newer, 'vira-layout': '{"mode":"stage"}' };
      box.store['vira-layout'] = '{"mode":"freeform"}';
      await box.syncUiState();
      assert.equal(box.posted[0]['vira-desktop'], sent);
      assert.equal(box.posted[0]['vira-layout'], '{"mode":"freeform"}', 'layouts are shared as before');
      assert.equal(box.store['vira-desktop'], kept);
    }
    // the first load of this version: an iPad already in use keeps its own desk
    const used = make(true, { 'vira-desktop': '{"people":{"x":33}}', 'vira-instance': 'a' });
    used.server = { 'vira-desktop': newer };
    await used.syncUiState(); await used.syncUiState();
    assert.equal(used.desktopStore().people.x, 33);
    const fresh = make(true, { 'vira-instance': 'a' });
    fresh.server = { 'vira-desktop': newer };
    await fresh.syncUiState();
    assert.equal(fresh.desktopStore().people.x, 1, 'a new iPad starts from the shared one');
    pad.store['vira-instance'] = 'old';
    await pad.syncUiState();
    assert.equal(pad.store['vira-desktop-here'], undefined, 'positions from another Vira are dropped');
  })();
}

// ---- holding a finger still ----
function holding() {
  class Element { constructor(skip) { this.skip = skip; this.isConnected = true; this.got = []; }
    closest(sel) { return this.skip && sel.includes(this.skip) ? this : null; }
    dispatchEvent(e) { this.got.push(e.type); return !(e.type === this.refuse); } }
  const doc = events(), t = clock(); let selected = '', menu = null;
  const Event = class { constructor(type, o) { Object.assign(this, o, { type }); } };
  vm.runInNewContext(slice(app, 'const DESK_HOLD_MS') + 'initDeskHold();', { ...t, document: { ...doc, querySelector: () => menu },
    Element, MouseEvent: Event, PointerEvent: Event, selectedText: () => selected });
  const press = (target, over = {}) => doc.fire('pointerdown', { target, pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50, ...over });
  const click = () => { let stopped = false; doc.fire('click', { preventDefault() { stopped = true; }, stopPropagation() {} }); return stopped; };
  const hold = (n, over, between) => { press(n, over); t.run(300); between?.(); t.run(1000); return n.got; };
  assert.deepEqual(hold(new Element()), ['pointercancel', 'vira-hold', 'contextmenu']);
  let moved = false;
  doc.fire('pointermove', { pointerId: 1, stopPropagation() { moved = true; } });
  assert.ok(moved, 'the rest of that press drags nothing');
  doc.fire('pointerup', {}); assert.equal(click(), true, 'lifting the finger is not a tap'); assert.equal(click(), false, 'the next tap is');
  const own = new Element(); own.refuse = 'vira-hold';
  assert.deepEqual(hold(own), ['pointercancel', 'vira-hold'], 'a surface can answer a hold itself');
  assert.deepEqual(hold(new Element(), { pointerType: 'mouse' }), []);
  assert.deepEqual(hold(new Element(), { isPrimary: false }), []);
  assert.deepEqual(hold(new Element(), {}, () => doc.fire('pointermove', { pointerId: 1, clientX: 70, clientY: 50 })), [], 'a drag is not a hold');
  const over = (yes) => ({ target: { contains: () => yes } });
  assert.deepEqual(hold(new Element(), {}, () => doc.fire('scroll', over(true))), [], 'scrolling under the finger ends it');
  assert.equal(hold(new Element(), {}, () => doc.fire('scroll', over(false))).length, 3, 'a session following its output elsewhere does not');
  assert.deepEqual(hold(new Element(), {}, () => doc.fire('pointerup', {})), [], 'a tap is not a hold');
  for (const skip of ['textarea', 'a[href]', '.lp-tile']) assert.deepEqual(hold(new Element(skip)), []);
  selected = 'words'; assert.deepEqual(hold(new Element()), [], 'selecting text has its own menu'); selected = '';
  menu = { contains: () => false }; assert.deepEqual(hold(new Element()), [], 'a card that already opened its menu keeps it');
  menu = { contains: () => true }; assert.equal(hold(new Element()).length, 3, 'a menu row can be held');
}
function doubleTap() {
  for (const [isTablet, pointerType, want] of [[true, 'touch', 0], [true, 'mouse', 1], [false, 'mouse', 1]]) {
    const doc = events(); let closed = 0;
    vm.runInNewContext(slice(app, 'let lastPressTouch', '\n  closeAllModules();\n});\n'), { document: doc, window: { VIRA_TOUCH_TABLET: isTablet },
      editing: false, isDesktopOpenSpace: () => true, closeCtxPops() {}, closeAllModules: () => closed++ });
    doc.fire('pointerdown', { pointerType });
    doc.fire('dblclick', { button: 0, target: { closest: () => null }, preventDefault() {} });
    assert.equal(closed, want);
  }
}
function dragScroll() {
  const doc = events(), host = events();
  const box = { document: doc, isDesktop: true, lpHost: () => Object.assign(host, { querySelector: () => null }), lpDrag: null,
    lpPointerDown() {}, lpPointerMove() {}, lpPointerEnd() {}, setReorg() {} };
  vm.runInNewContext(slice(app, 'function refuseScrollWhileDragging(') + slice(app, 'function initReorg(') + 'initReorg();', box);
  assert.equal(doc.on.touchmove, undefined, 'the page itself never holds up a scroll');
  let refused = 0; const move = { preventDefault: () => refused++ };
  host.fire('touchmove', move); assert.equal(refused, 0);
  box.lpDrag = {}; host.fire('touchmove', move); assert.equal(refused, 1, 'an icon being carried still does');
}
function libraryTaps() {
  for (const [isTablet, width, ms, openedAtOnce] of [[true, 1194, 0, true], [true, 834, 300, false], [false, 402, 300, false]]) {
    const t = clock(), cv = events(), did = [];
    vm.runInNewContext(slice(library, '  function bindMap() {', '\n  }\n') + 'bindMap();', { ...t, dom: { cv, tip: {}, stage: {} }, animating: false,
      S: { data: {} }, DR: { kids: [{ g: 7 }] }, hitPage: () => null, hitBox: () => 0, clickT: 0, TAP_DELAY_MS: 300, narrow: () => true,
      window: { VIRA_TOUCH_TABLET: isTablet, innerWidth: width }, openGroup: (g) => did.push('open ' + g), breakApart: (g) => did.push('break ' + g) });
    cv.fire('click', { detail: 1 });
    assert.equal(did.length === 1, openedAtOnce);
    t.run(ms); assert.deepEqual(did, ['open 7']);
    let claimed = false; cv.fire('vira-hold', { preventDefault() { claimed = true; } });
    assert.deepEqual(did, ['open 7', 'break 7']); assert.ok(claimed, 'so the right-click menu stays away');
  }
}

// ---- giving memory back ----
function frames() {
  const t = clock(); let src = '/maps/a.html', fields = [], loaded = null, scrolled = null;
  const frame = { getAttribute: () => src, removeAttribute: () => { src = null; }, set src(v) { src = v; }, addEventListener: (n, fn) => { loaded = fn; },
    contentDocument: { querySelectorAll: () => fields }, contentWindow: { scrollY: 420, scrollTo: (x, y) => { scrolled = y; } } };
  const box = { ...t, window: { VIRA_TOUCH_TABLET: true }, winState: { maps: { open: false } }, $: (sel) => (sel === '#none' ? null : frame) };
  vm.runInNewContext(slice(app, 'const RESTING_FRAMES') + slice(app, 'function wakeFrame(') + 'Object.assign(this, { restFrame, wakeFrame });', box);
  box.restFrame('maps'); t.run(59000); assert.ok(src, 'closed for under a minute: nothing happens');
  box.wakeFrame('maps'); t.run(120000); assert.ok(src, 'opened again in time');
  box.restFrame('maps'); t.run(61000); assert.equal(src, null);
  box.wakeFrame('maps'); assert.equal(src, '/maps/a.html'); loaded(); assert.equal(scrolled, 420, 'where it was left');
  fields = [{ value: 'typed', defaultValue: '' }];
  box.restFrame('maps'); t.run(61000); assert.ok(src, 'a page with typing in it is kept'); fields = [];
  box.winState.maps.open = true; box.restFrame('maps'); t.run(61000); assert.ok(src, 'an open window is kept'); box.winState.maps.open = false;
  for (const id of ['design', 'attention']) { box.restFrame(id); t.run(61000); assert.ok(src, id + ' can hold unsaved work'); }
  box.window.VIRA_TOUCH_TABLET = false; box.restFrame('maps'); t.run(61000); assert.ok(src, 'a Mac keeps its pages');
}
function afterTurning() {
  const style = (o) => ({ style: o, dataset: {}, classList: { contains: () => false }, offsetWidth: 400 });
  const low = style({ left: '40px', top: '1090px' }), fitted = { ...style({ top: '63px' }), classList: { contains: () => true } };
  const term = style({ left: '1000px', top: '1300px', width: '400px' }), parked = style({ left: '1px', top: '2000px' });
  parked.dataset.termParked = '1';
  const closed = style({}), t = clock(), page = events();
  const box = { ...t, window: { VIRA_TOUCH_TABLET: true, ...page }, isDesktop: true, editing: false, layoutMode: 'freeform', innerWidth: 1100, innerHeight: 1575,
    winState: { people: { el: low }, work: { el: fitted } }, desktopStore: () => ({ people: { x: 40, y: 1064 } }), deskTop: () => 63,
    freeformRect: (id, st) => ({ x: st.x, y: Math.min(st.y, box.innerHeight - 140) }), setWinRect: (n, r) => { n.style.top = r.y + 'px'; },
    document: { activeElement: null, querySelectorAll: () => [term, parked, closed] } };
  vm.runInNewContext(slice(app, 'function keepDeskReachable(') + slice(app, 'if (window.VIRA_TOUCH_TABLET && isDesktop) {'), box);
  Object.assign(box, { innerWidth: 1194, innerHeight: 834 }); page.fire('resize'); t.run(500);
  assert.equal(low.style.top, '694px', 'back on the screen');
  assert.deepEqual([term.style.left, term.style.top], ['1000px', '770px'], 'a session window too');
  assert.equal(fitted.style.top, '63px'); assert.equal(parked.style.top, '2000px', 'its own reflow places it'); assert.equal(closed.style.top, undefined);
  Object.assign(box, { innerWidth: 1100, innerHeight: 1575 }); page.fire('resize'); t.run(500);
  assert.equal(low.style.top, '1064px', 'turning back returns it');
  box.document.activeElement = { matches: () => true };
  box.innerHeight = 900; page.fire('resize'); t.run(500);
  assert.equal(low.style.top, '1064px', 'the on-screen keyboard moves nothing');
}
async function world() {
  for (const isTablet of [true, false]) {
    const t = clock(); const log = [];
    const look = { shown: 'none', three: true };
    const view = { dispose: () => log.push('dispose'), setGraph: () => log.push('graph'), setRunning: (on) => log.push('run ' + on) };
    const box = { ...t, window: { VIRA_TOUCH_TABLET: isTablet }, document: { hidden: false }, refuse: false,
      canvas: { style: { set display(v) { look.shown = v; } } }, stage: { classList: { remove: () => { look.three = false; } } }, S: { visible: false, loading: null, imgs: new Map([[1, 1]]), graph: {} }, view,
      loadFaces: () => log.push('faces'), resize() {}, draw() {}, wake() {}, loadWorld: async () => log.push('asked the server') };
    vm.runInNewContext('let R3 = view; async function ensure3D() { R3 = refuse ? false : view; return R3; }\n' + slice(atlas, '  const REST_MS', '\n  // ---------- data')
      + '\n' + slice(atlas, '  function atlasLoad(', '\n  }\n') + 'Object.assign(this, { rest3D, atlasLoad, held: () => R3 });', box);
    box.S.loading = {}; box.rest3D(); t.run(61000); assert.ok(box.held(), 'not while it is still loading'); box.S.loading = null;
    box.S.visible = true; t.run(61000); assert.ok(box.held(), 'not while it is on screen'); box.S.visible = false;
    box.rest3D(); t.run(61000);
    assert.equal(box.held() === null, isTablet, isTablet ? 'the 3D view is given back' : 'a Mac keeps it');
    if (!isTablet) { assert.deepEqual(log, []); continue; }
    assert.equal(box.S.imgs.size, 0); box.S.visible = true;
    await box.atlasLoad();
    assert.deepEqual(log, ['dispose', 'graph', 'run true', 'faces'], 'redrawn from what the page already has');
    // Safari has no 3D memory to give: flat for now, and asked again next time
    const rest = () => { box.S.visible = false; box.rest3D(); t.run(61000); log.length = 0; box.S.visible = true; };
    look.shown = 'none'; look.three = true; rest(); box.refuse = true;
    await box.atlasLoad();
    assert.deepEqual([look.shown, look.three], ['', false]);
    box.refuse = false; await box.atlasLoad();
    assert.deepEqual(log, ['graph', 'run true', 'faces']);
    // given back before any graph arrived: ask the server, there is nothing to redraw
    rest(); box.S.graph = null; await box.atlasLoad();
    assert.deepEqual(log, ['asked the server']);
  }
}
(async () => {
  turning(); offers(); await positions(); holding(); doubleTap(); dragScroll(); libraryTaps(); afterTurning(); frames(); await world();
  console.log('ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
