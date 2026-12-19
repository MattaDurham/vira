// The iPad's light desk, run from the shipped files: the 3D backgrounds rest,
// the constellation paints less often, a parked World tile draws only what
// shows, and the costly layers are dropped. A Mac must see none of it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = name => fs.readFileSync('static/' + name, 'utf8').replace(/\r\n/g, '\n');
const flush = () => new Promise(resolve => setImmediate(resolve));
const between = (text, from, to) => {
  const a = text.indexOf(from), b = text.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'found: ' + from);
  return text.slice(a, b);
};

// ---- the background picker --------------------------------------------------
function desk(tablet, shared, here) {
  const store = new Map([['vira-background', shared]]);
  if (here) store.set('vira-background-here', here);
  const synced = [], made = [], imported = [];
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.on = {};
      this.style = { vars: {}, setProperty(k, v) { this.vars[k] = v; } }; this.parts = new Map(); }
    append(...n) { n.forEach(c => { c.parent = this; this.children.push(c); }); }
    appendChild(n) { this.append(n); return n; }
    prepend(n) { n.parent = this; this.children.unshift(n); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
    setAttribute(k, v) { this[k] = v; }
    addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
    click() { (this.on.click || []).forEach(fn => fn({ target: this })); }
    focus() {}
    all() { return this.children.flatMap(c => [c, ...c.all()]).concat([...this.parts.values()].flatMap(c => [c, ...c.all()])); }
    querySelectorAll() { return this.all().filter(c => c.dataset.scene); }
    querySelector(s) {
      const id = s.match(/^\[data-scene="(.+)"\]$/);
      if (id) return this.all().find(c => c.dataset.scene === id[1]);
      if (s === 'img') return this.children.find(c => c.tag === 'img');
      if (!this.parts.has(s)) this.parts.set(s, new Node('part'));
      return this.parts.get(s);
    }
  }
  const body = new Node('body'), trigger = new Node('button');
  const document = { body, hidden: false, createElement: tag => new Node(tag), addEventListener() {},
    removeEventListener() {}, getElementById: id => id === 'background-btn' ? trigger : null };
  const reduced = { matches: false, addEventListener() {} };
  const module = kind => async () => { imported.push(kind); return { create: options => {
    const engine = () => { made.push('stopped'); };
    engine.motion = on => made.push(on); engine.look = () => {}; engine.options = options;
    sandbox.engine = engine; return engine; } }; };
  const sandbox = { window: { VIRA_TOUCH_TABLET: tablet }, document, matchMedia: () => reduced,
    addEventListener() {}, console, Image: class { set src(v) { queueMicrotask(() => this.onload()); } } };
  vm.runInNewContext(read('desktop-backgrounds.js'), sandbox);
  sandbox.window.ViraBackgrounds.init({
    read: (key, fallback) => store.has(key) ? store.get(key) : fallback,
    write: (key, value) => { store.set(key, { ...value }); synced.push(key); },
    writeHere: (key, value) => { store.set(key, value); },
    aquarium: module('aquarium'), pond3D: module('koi'),
    constellation: () => { const stop = () => {}; stop.motion = on => made.push(on); return stop; } });
  const panel = body.children.find(c => c.id === 'background-picker');
  return { store, synced, made, imported, sandbox,
    motion: panel.querySelector('.background-motion'),
    status: panel.querySelector('.background-status'),
    choose: id => panel.querySelector(`[data-scene="${id}"]`).click(),
    host: () => body.children.find(c => c.id === 'desktop-background') };
}

async function backgrounds() {
  const tank = { scene: 'aquarium', look: 'wireframe', paused: false, dim: 0 };
  let d = desk(true, tank); await flush();
  assert.deepEqual(d.imported, [], 'an iPad does not load the tank');
  assert.match(d.host().style.backgroundImage, /aquarium-wireframe-midnight\.webp/, 'it shows the still picture');
  assert.equal(d.motion.textContent, 'Run it live on this iPad');
  assert.match(d.status.textContent, /^Still on this iPad/);
  d.motion.click(); await flush();
  assert.deepEqual(d.imported, ['aquarium'], 'asked to, it runs the tank');
  assert.equal(d.made.at(-1), true);
  assert.equal(d.store.get('vira-background-here'), 'live');
  assert.equal(d.motion.textContent, 'Keep it still on this iPad');
  d.motion.click(); await flush();
  assert.equal(d.made.at(-1), 'stopped'); assert.ok(d.host(), 'the picture stays');
  assert.equal(d.store.get('vira-background-here'), '');
  assert.deepEqual(d.synced, [], 'nothing the iPad chose here reached the shared setting');
  assert.deepEqual(d.store.get('vira-background'), tank);

  d = desk(true, tank, 'live'); await flush();
  assert.deepEqual(d.imported, ['aquarium'], 'the choice survives a reload');
  d = desk(true, { ...tank, paused: true }, 'live'); await flush();
  assert.equal(d.made.at(-1), true, 'live here is not undone by a pause on the Mac');

  for (const scene of ['specimens', 'koi']) {
    d = desk(true, { scene }); await flush(); await flush();
    assert.deepEqual(d.imported, [], scene + ' rests too');
    assert.ok(d.host());
  }
  d = desk(true, { scene: 'koi' }, 'live'); await flush(); await flush();
  assert.deepEqual(d.imported, ['koi']);
  d.sandbox.engine.options.onPause();
  assert.equal(d.made.at(-1), false, 'the pond\'s own pause button works');
  assert.equal(d.store.get('vira-background-here'), 'paused');
  d.sandbox.engine.options.onPause(); assert.equal(d.made.at(-1), true);
  assert.deepEqual(d.synced, []);

  // The lighter scenes still move on an iPad, and its pause stays on it.
  d = desk(true, { scene: 'constellation' });
  assert.equal(d.made.at(-1), true); assert.equal(d.motion.textContent, 'Pause motion');
  d.motion.click(); assert.equal(d.made.at(-1), false);
  assert.equal(d.store.get('vira-background-here'), 'paused');
  d.motion.click(); assert.equal(d.made.at(-1), true);
  assert.deepEqual(d.synced, []);
  d = desk(true, { scene: 'constellation', paused: true });
  assert.equal(d.made.at(-1), false, 'a shared pause still holds an iPad that has said nothing');
  d.motion.click(); assert.equal(d.made.at(-1), true, 'and can be resumed there alone');
  assert.deepEqual(d.synced, []);

  // A Mac: the tank runs, a stray local key means nothing, and pause is shared.
  d = desk(false, tank, 'paused'); await flush();
  assert.deepEqual(d.imported, ['aquarium']); assert.equal(d.made.at(-1), true);
  assert.equal(d.motion.textContent, 'Pause motion');
  d.motion.click();
  assert.equal(d.made.at(-1), false); assert.deepEqual(d.synced, ['vira-background']);
  assert.equal(d.store.get('vira-background').paused, true);
  assert.equal(d.store.get('vira-background-here'), 'paused', 'the Mac never writes the local key');
}

// ---- the constellation ------------------------------------------------------
function constellation(tablet) {
  let next, paints = 0, moves = 0;
  const ctx = new Proxy({}, { get: (_, name) => name === 'clearRect' ? () => { paints++; } : () => {}, set: () => true });
  const sandbox = { REDUCED_MOTION: false, innerWidth: 400, innerHeight: 300, window: { VIRA_TOUCH_TABLET: tablet },
    performance: { now: () => 0 }, addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: fn => { next = fn; return 1; }, cancelAnimationFrame() {},
    Math: Object.create(Math, { hypot: { value: (...a) => { moves++; return Math.hypot(...a); } } }),
    document: { hidden: false, body: { prepend() {} }, createElement: () => ({ getContext: () => ctx, remove() {} }),
      addEventListener() {}, removeEventListener() {}, documentElement: { addEventListener() {}, removeEventListener() {} } } };
  for (const name of Object.getOwnPropertyNames(Math))
    if (!(name in {}) && name !== 'hypot') Object.defineProperty(sandbox.Math, name, { value: Math[name] });
  vm.runInNewContext(between(read('app.js'), 'function initConstellation()', '// ==================== Omni')
    + '\nthis.stop = initConstellation();', sandbox);
  let moved = 0;
  for (let i = 1; i <= 120; i++) { const before = moves; next(i * 1000 / 120); if (moves > before) moved++; }
  const running = paints;
  sandbox.stop.motion(false);
  return { paints: running, moved, still: paints - running };
}

// ---- World's parked tile ----------------------------------------------------
function world() {
  const classes = new Set(['fwin', 'fwin-locked']);
  let changed, resized = 0;
  const win = { classList: { contains: c => classes.has(c) }, style: {} };
  const bodyEl = { parentElement: win, style: { zoom: '0.24' } };
  const stage = { parentElement: bodyEl, style: {}, closest: () => win };
  const make = tablet => {
    const sandbox = { stage, window: { VIRA_TOUCH_TABLET: tablet }, parseFloat, Math,
      R3: { resize: () => { resized++; } },
      MutationObserver: class { constructor(fn) { changed = fn; } observe(n) { assert.equal(n, win); } } };
    vm.runInNewContext(between(read('atlas.js'), '  let tileWin = null;', '  async function ensure3D()')
      + '\nwatchTile(); this.parkedTouch = parkedTouch; this.tileZoom = tileZoom;', sandbox);
    return sandbox;
  };
  const mac = make(false);
  assert.equal(mac.parkedTouch(), false); assert.equal(changed, undefined, 'a Mac watches nothing');
  const ipad = make(true);
  assert.equal(ipad.parkedTouch(), true); assert.equal(ipad.tileZoom(), 0.24);
  classes.add('open'); changed(); assert.equal(resized, 0, 'only parking and growing resize it');
  classes.delete('fwin-locked'); changed();
  assert.equal(resized, 1); assert.equal(ipad.parkedTouch(), false);
  classes.add('fwin-locked'); changed(); assert.equal(resized, 2);

  const src = read('atlas3d.js');
  const run = host => {
    const ratios = [], uScale = { value: 0 }, azimuth = { azimuthAngle: 0, update: () => false };
    const sandbox = { host, Math, ratios, stage: { clientWidth: 1500, clientHeight: 1300 }, W: 0, H: 0,
      fullRatio: 2, tileScale: 1, NAV: { fov: 50, driftRate: 1, driftAfter: 4 }, canvas: { style: {} },
      renderer: { setPixelRatio: r => ratios.push(r), setSize() {}, render() {} },
      edgeMat: { uniforms: { uHalfRes: { value: { set() {} } } } }, pointMat: { uniforms: { uScale } },
      camera: { updateProjectionMatrix() {}, quaternion: {} }, controls: azimuth, requestRender() {},
      running: true, raf: 0, requestAnimationFrame: () => 1, clock: { getDelta: () => 0.02 }, idleT: 10,
      S: { alpha: 0, display: { autoRotate: true }, sel: { size: 0 } }, interacted: true, restoredCam: false,
      _cq: { copy() {} }, nodeMeshes: new Map(), paintLabels() {}, scene: {}, needsRender: false };
    vm.runInNewContext(between(src, '  function frame() {', '  function setRunning(')
      + between(src, '  function resize() {', '  // ---------- input') + '\nthis.resize = resize; this.frame = frame;', sandbox);
    sandbox.resize(); sandbox.frame();
    return { ratios, scale: () => uScale.value, azimuth, sandbox };
  };
  let parked = true;
  const tile = run({ parkedTouch: () => parked, tileZoom: () => 0.24 });
  assert.deepEqual(tile.ratios, [0.48], 'a parked tile draws the pixels that show');
  assert.equal(tile.azimuth.azimuthAngle, 0, 'and does not orbit');
  const small = tile.scale();
  parked = false; tile.sandbox.resize(); tile.sandbox.frame();
  assert.deepEqual(tile.ratios, [0.48, 2], 'grown, it is sharp again');
  assert.ok(Math.abs(small / tile.scale() - 0.24) < 1e-9, 'dots keep their size');
  assert.ok(tile.azimuth.azimuthAngle > 0, 'and orbits again');
  const desktop = run({ parkedTouch: () => false, tileZoom: () => 0.24 });
  assert.deepEqual(desktop.ratios, [], 'a Mac\'s renderer is never touched');
  assert.ok(desktop.azimuth.azimuthAngle > 0);
}

// ---- the stylesheets --------------------------------------------------------
function rules(name) {
  const css = read(name).replace(/\/\*[\s\S]*?\*\//g, ''), out = [], media = [];
  let buffer = '';
  for (const c of css) {
    if (c === '{') {
      const head = buffer.trim().replace(/\s+/g, ' '); buffer = '';
      media.push(head);
    } else if (c === '}') {
      const head = media.pop();
      if (!head.startsWith('@')) {
        const declared = {};
        for (const line of buffer.split(';')) {
          const at = line.indexOf(':');
          if (at > 0) declared[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/\s+/g, ' ');
        }
        for (const selector of head.split(/,(?![^(]*\))/)) out.push({ media: media.join(' '), selector: selector.trim(), declared });
      }
      buffer = '';
    } else if (c === ';' && !media.length) buffer = '';
    else buffer += c;
  }
  return out;
}
function styles() {
  const all = rules('style.css').map(r => ({ ...r, file: 'style.css' }));
  const forge = rules('forge.css'), light = rules('skins/light.css'), research = rules('research.css');
  const ipad = (list, selector, prop) => list.filter(r => r.selector === 'html.touch-tablet' + selector
    && r.media.includes('min-width: 1100px')).map(r => r.declared[prop]).filter(Boolean).at(-1);
  const blurred = (list, selector) => list.some(r => r.selector === selector && /blur/.test(r.declared['backdrop-filter'] || ''));
  for (const s of ['.fwin', '.dock', '.atlas-article-nav'])
    assert.ok(blurred(all, s), s + ' is still blurred on a Mac');
  for (const s of ['.research-claims-head', '.research-inspector-head']) assert.ok(blurred(research, s));
  for (const s of ['.fwin', '.dock', '.world-time', '.atlas-article-nav', '.research-claims-head', '.research-inspector-head'])
    for (const prop of ['backdrop-filter', '-webkit-backdrop-filter'])
      assert.equal(ipad(all, ' ' + s, prop), 'none', s + ' is not blurred on an iPad');
  for (const s of ['.forge-boardbar', '.forge-menu', '.forge-dialog-backdrop']) {
    assert.ok(blurred(forge, s)); assert.equal(ipad(forge, ' ' + s, 'backdrop-filter'), 'none'); }
  assert.equal(ipad(light, ' :is(.fwin, .fwin-bar, .card, .brief-card, .setup-card, .p-section)', 'backdrop-filter'), 'none');
  assert.match(ipad(light, ' .fwin', 'background'), /var\(--bg\) !important$/);
  assert.equal(ipad(all, ' .fwin', 'contain'), 'layout');
  assert.match(ipad(all, ' .fwin:not(.term-window)', 'background'), /var\(--bg\)$/);
  // stepping back: today's look unless the iPad says otherwise
  const recede = all.filter(r => r.declared.filter?.includes('--recede-filter'));
  assert.deepEqual([...new Set(recede.map(r => r.declared.filter))],
    ['var(--recede-filter, blur(3px) brightness(.72) saturate(.85))']);
  assert.equal(recede.length, 3);
  assert.equal(ipad(all, '', '--recede-filter'), 'brightness(.72) saturate(.85)');
  assert.deepEqual(all.filter(r => r.declared['--recede-filter']).map(r => r.selector), ['html.touch-tablet']);
  // shut panels, and only with the fade when fades are on
  assert.equal(ipad(all, ' .panel', 'visibility'), 'hidden');
  assert.equal(ipad(all, ' .panel.open', 'visibility'), 'visible');
  assert.equal(ipad(all, ' .panel.open', 'transition-delay'), '0s');
  assert.ok(all.filter(r => r.selector === 'html.touch-tablet .panel' && r.declared.transition)
    .every(r => r.media.includes('no-preference')), 'reduced motion still means no fade');
  assert.ok(!all.some(r => r.selector === '.panel' && r.declared.visibility), 'a Mac\'s shut panels stay findable');
}

(async () => {
  await backgrounds();
  const ipad = constellation(true), mac = constellation(false);
  assert.equal(mac.paints, 120, 'a Mac paints every frame');
  assert.ok(ipad.paints <= 25 && ipad.paints >= 20, 'an iPad paints about 24 times a second: ' + ipad.paints);
  assert.equal(ipad.moved, 120, 'and still moves them every frame');
  assert.equal(ipad.still, 1, 'pausing paints the resting frame');
  world();
  styles();
  console.log('ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
