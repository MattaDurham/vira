// Run the page's own iPad check against the devices it has to tell apart.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('static/index.html', 'utf8');
const found = html.match(/<script id="touch-tablet-check">([\s\S]*?)<\/script>/);
assert.ok(found, 'the check is in the page');
assert.ok(found.index < html.indexOf('<link rel="stylesheet"'), 'it runs before any stylesheet');
function check(userAgent, maxTouchPoints) {
  const classes = new Set();
  const window = {};
  vm.runInNewContext(found[1], { window, navigator: { userAgent, maxTouchPoints },
    document: { documentElement: { classList: { toggle: (n, on) => on ? classes.add(n) : classes.delete(n) } } } });
  assert.equal(classes.has('touch-tablet'), window.VIRA_TOUCH_TABLET, 'the class and the flag agree');
  return window.VIRA_TOUCH_TABLET;
}
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
assert.equal(check(mac, 5), true, 'iPad Safari calls itself a Mac');
assert.equal(check('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5), true, 'iPad, mobile site');
assert.equal(check(mac, 0), false, 'a Mac');
assert.equal(check('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5), false, 'an iPhone');
assert.equal(check('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140', 10), false, 'a Windows touch laptop');
assert.equal(check('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/140', 10), false, 'a Chromebook');
assert.equal(check('Mozilla/5.0 (Linux; Android 15) Chrome/140', 5), false, 'an Android tablet');
console.log('ok');
