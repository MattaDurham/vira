// Run app.js's own startup readers: windows opening together share a read, and
// anything that follows a change still asks for its own.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync('static/app.js', 'utf8');
function cut(from, to) {
  const a = app.indexOf(from), b = app.indexOf(to, a);
  assert.ok(a > 0 && b > a, from);
  return app.slice(a, b);
}
const asked = [], waiting = [], nodes = new Map(), drawn = { lane: [], journal: [], brief: [] };
const $ = (id) => nodes.get(id) || null;
const request = (url) => { asked.push(url); return new Promise((ok, no) => waiting.push({ url, ok, no })); };
const count = (url) => asked.filter((u) => u.startsWith(url)).length;
async function settle() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
async function reply(url, value) {
  const i = waiting.findIndex((w) => w.url.startsWith(url));
  assert.ok(i >= 0, 'nothing is waiting for ' + url);
  waiting.splice(i, 1)[0].ok(value); await settle();
}
let clock = 1_000_000;
const box = vm.createContext({ $, window: {}, console, fdMount() {}, fdUnmount() {}, moduleWait() {},
  Date: class extends Date { static now() { return clock; } },
  api: request, fetch: async (url) => { const pages = await request(url); return { ok: true, json: async () => ({ pages }) }; },
  renderQueueLane() { drawn.lane.push(vm.runInContext('journalLaneCache', box)); }, renderIdeas() {},
  renderJournalList: (list) => drawn.journal.push(list), pollJournal() {},
  renderBrief: (b) => drawn.brief.push(b), narrativeInFlight: true, briefLoadedAt: 0, el: () => ({}) });
vm.runInContext([
  cut('let findStatusRead', 'function renderFind('),
  cut('let journalLaneCache', '// Unresolved instructions'),
  cut('async function loadJournal(', 'async function revealJournal'),
  cut('let briefRead', "// ---------- the brief's chat bar"),
  cut('let fdState', '/* ---- "What is this?"'),
  'let readerPages = null;',
  cut('let readerPagesRead', 'function readerShow'),
  'function reopen(id) {' + cut('  if (fdGet(id)) {', '\n}\n\n// ==================== Maps') + '\n}',
].join('\n'), box);
const run = (code) => vm.runInContext(code, box);
(async () => {
  // Find's header: two callers, one read, drawn into the line on screen NOW.
  nodes.set('#find-status', { textContent: '' });
  run('loadFindStatus()');
  const line = { textContent: '' }; nodes.set('#find-status', line);
  run('loadFindStatus()');
  assert.equal(count('/api/find/status'), 1);
  await reply('/api/find/status', { notes: { notes: 5 } });
  assert.equal(line.textContent, '5 notes');
  run('loadFindStatus()'); assert.equal(count('/api/find/status'), 2, 'finished: the next open reads again');

  // The Queue's lane and the Journal window.
  nodes.set('#journal-list', {});
  run('loadQueueLane()'); run('loadJournal(true)');
  assert.equal(count('/api/brief/journal'), 1);
  run('loadJournal()');
  assert.equal(count('/api/brief/journal'), 2, 'after a change the journal asks for its own');
  await reply('/api/brief/journal', { entries: [{ id: 'old' }] });
  assert.equal(drawn.lane[0][0].id, 'old'); assert.equal(drawn.journal[0][0].id, 'old');
  await reply('/api/brief/journal', { entries: [{ id: 'new' }] });
  assert.equal(drawn.journal[1][0].id, 'new');

  // The brief.
  nodes.set('#brief-body', { appendChild() {} });
  run('loadBrief(true)'); run('loadBrief(true)');
  assert.equal(count('/api/brief') - count('/api/brief/'), 1);
  run('loadBrief()');
  assert.equal(count('/api/brief') - count('/api/brief/'), 2, 'a change is followed by its own read');
  await reply('/api/brief', { n: 1 }); run('loadBrief(true)');
  assert.equal(count('/api/brief') - count('/api/brief/'), 2, 'the newer read is the one to share');
  await reply('/api/brief', { n: 2 });
  assert.equal(drawn.brief.length, 2);
  run('loadBrief(true)'); assert.equal(count('/api/brief') - count('/api/brief/'), 3);

  // The Reader's pages: dropped mid-read, the old answer is not the new list.
  const before = run('fetchReaderPages()'), same = run('fetchReaderPages()');
  assert.equal(count('/api/reading/pages'), 1);
  run('dropReaderPages()');
  const after = run('fetchReaderPages()');
  assert.equal(count('/api/reading/pages'), 2);
  await reply('/api/reading/pages', ['old']);
  assert.deepEqual([...await before], ['old']); assert.deepEqual([...await same], ['old']);
  assert.equal(run('readerPages'), null);
  run('fetchReaderPages()'); assert.equal(count('/api/reading/pages'), 2, 'the new read is still shared');
  await reply('/api/reading/pages', ['new']);
  assert.deepEqual([...await after], ['new']); assert.equal(run('readerPages')[0], 'new');
  const failing = run('dropReaderPages(); fetchReaderPages()'); failing.catch(() => {});
  waiting.pop().no(new Error('down')); await assert.rejects(failing, /down/);
  run('fetchReaderPages()'); assert.equal(count('/api/reading/pages'), 4, 'a failure is not remembered');

  // A module's front door is re-read on open, except right after a read.
  const door = { modules: [{ id: 'reader', ready: true }] };
  run('loadFrontDoor(true)'); await reply('/api/frontdoor', door);
  clock += 500; run('reopen("reader")'); await settle(); assert.equal(count('/api/frontdoor'), 1);
  clock += 2000; run('reopen("reader")'); await settle(); assert.equal(count('/api/frontdoor'), 2);

  // Boot waits for both answers, and asks for both at once.
  const boot = cut('async function boot() {', '  // The welcome is decided BEFORE') + '  order.push("painted");\n}';
  const order = [], gates = [];
  const gate = (name) => () => { order.push(name); return new Promise((ok) => gates.push(ok)); };
  const start = vm.runInNewContext(`(${boot})`, { order, syncUiState: gate('state'), loadFrontDoor: gate('door') });
  start(); assert.deepEqual(order, ['state', 'door']);
  gates[0](); await settle(); assert.equal(order.length, 2, 'nothing is drawn on half an answer');
  gates[1](); await settle(); assert.equal(order[2], 'painted');
  console.log('ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });
