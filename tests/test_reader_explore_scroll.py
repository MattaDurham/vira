"""Browser regression: Explore scrolls the visible document, not its wall.

Run with a Python environment containing Playwright and its browsers:
    python -m unittest tests.test_reader_explore_scroll

All requests are intercepted. The real Explore renderer, styles and focus /
viewer functions run against synthetic documents, without a Vira server.
READER_SCROLL_CAPTURE optionally saves public-safe mobile/desktop captures.
"""
import os
from pathlib import Path
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "static"

HARNESS = """<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/reader-explore.css">
<div id="reader-list"></div>
<div id="viewer-panel" class="panel viewer-panel">
  <div class="panel-head"><button onclick="closeViewer()">Back to preview</button>
    <a id="viewer-newtab">Open</a></div>
  <div class="panel-body"><iframe id="viewer-frame" style="width:100%;height:100%;border:0"></iframe></div>
</div>
<script>
const $ = s => document.querySelector(s);
const el = (tag, cls, text) => {
  const n = document.createElement(tag); n.className = cls || '';
  if (text) n.textContent = text; return n;
};
const isDesktop = innerWidth > 680;
const focusWin = () => {}, dropSpawnedClear = () => {};
const rdocQ = '', rdocTags = new Set(), rdocKinds = new Set();
const rdocSortNew = items => items, rdocTagsOf = () => [];
const rdocKindGlyph = () => 'doc', READER_KIND = {dossier: 'Document'};
const fmtTime = s => s, copyText = async () => {}, toast = () => {};
</script>
<script src="/focus.js"></script><script src="/reader-explore.js"></script>
<script>
const items = Array.from({length:90}, (_, i) => ({
  id: 'sample-' + i, title: 'Sample field guide ' + (i + 1), kind: 'dossier',
  locator_kind: 'url', locator: i % 2 ? '/nested.html' : '/document.html'
}));
window.RDOC_VIEWS.explore.render($('#reader-list'), [{items}]);
</script>"""


def document(nested=False):
    sections = ''.join(
        f'<section><h2>Section {i}: Field observations</h2>'
        '<p>This sample document checks that scrolling stays on the open page. '
        'The reading wall should keep its place behind this document.</p></section>'
        for i in range(1, 13))
    style = ('html,body{height:100%;overflow:hidden} '
             'main{height:100%;overflow:auto}' if nested else '')
    return f"""<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>*{{box-sizing:border-box}}body{{margin:0;background:#101419;color:#e9edf1;
    font:18px/1.6 system-ui}}main{{padding:24px}}h1{{font-size:34px;line-height:1.1}}
    h2{{font-size:23px}}section{{padding:28px 0;border-bottom:1px solid #39444f}}
    a{{color:#9dc8ef}}{style}</style>
    <main><h1>Sample field guide</h1><a href="#last">Jump to final section</a>
    {sections}<h2 id="last">Final section</h2></main>"""


@unittest.skipUnless(sync_playwright, "Playwright is optional; install it for browser checks")
class ReaderExploreScroll(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.addClassCleanup(cls.pw.stop)
        app = (STATIC / "app.js").read_text(encoding="utf-8")
        cls.focus = app[app.index("const focusStack = [];"):
                        app.index("// ---------- right-click context menu")]
        cls.focus += app[app.index("function openReaderItem(it)"):
                         app.index("// ==================== The documents list")]

    def exercise(self, engine, width, touch=False, nested_wall=False):
        browser_type = getattr(self.pw, engine)
        executable = os.environ.get(f"PLAYWRIGHT_{engine.upper()}_EXECUTABLE")
        if not executable and not Path(browser_type.executable_path).exists():
            self.skipTest(f"Playwright {engine} browser is not installed")
        browser = browser_type.launch(**({'executable_path': executable} if executable else {}))
        self.addCleanup(browser.close)
        page = browser.new_page(viewport={"width": width, "height": 874},
                                is_mobile=width < 681 and engine != 'webkit', has_touch=width < 681,
                                reduced_motion="reduce")
        page.set_default_timeout(5000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def route(req):
            path = req.request.url.split("localhost:8399")[-1]
            if path == "/":
                req.fulfill(body=HARNESS, content_type="text/html")
            elif path in ("/document.html", "/nested.html"):
                req.fulfill(body=document(path == "/nested.html"), content_type="text/html")
            elif path == "/focus.js":
                req.fulfill(body=self.focus, content_type="text/javascript")
            elif path in ("/style.css", "/reader-explore.css", "/reader-explore.js"):
                req.fulfill(path=STATIC / path[1:])
            else:
                req.abort()  # No requests reach a live server or an owner's stores.

        page.route("**/*", route)
        page.goto("http://localhost:8399/")
        if nested_wall:
            page.evaluate("""() => {
              const list = $('#reader-list');
              list.style.cssText = 'height:700px;overflow:auto';
              list.innerHTML = '';
              window.RDOC_VIEWS.explore.render(list, [{items}]);
              list.scrollTop = 350;
            }""")
        else:
            page.evaluate("scrollTo(0, 350)")
        wall_top = page.locator(".rx-tile").first.evaluate("n => n.getBoundingClientRect().top")
        # Use the real tile handler without Playwright first scrolling it into view.
        page.locator('.rx-tile[data-i="6"]').evaluate("n => n.click()")
        page.locator(".rx-live.loaded").wait_for()
        frame = page.locator('.rx-live iframe').element_handle().content_frame()
        read_scroll = lambda: frame.evaluate("window.scrollY")
        start = read_scroll()
        if touch:
            cdp = page.context.new_cdp_session(page)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 180, "y": 590}]})
            for y in range(570, 249, -20):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 180, "y": y}]})
                page.wait_for_timeout(16)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        else:
            page.mouse.move(width / 2, 400)
            page.mouse.wheel(0, 480)
        page.wait_for_function("document.querySelector('.rx-live iframe').contentWindow.scrollY > 100")
        self.assertGreater(read_scroll(), start)
        self.assertAlmostEqual(wall_top, page.locator('.rx-tile').first.evaluate(
            'n => n.getBoundingClientRect().top'), delta=1)
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), width)
        # A swipe/wheel on the overlay's chrome has no document to scroll;
        # it must not fall through to the root page underneath.
        page.mouse.move(width / 2, 35)
        page.mouse.wheel(0, 450)
        page.wait_for_timeout(200)
        self.assertAlmostEqual(wall_top, page.locator('.rx-tile').first.evaluate(
            'n => n.getBoundingClientRect().top'), delta=1)
        # Reader refreshes can redraw the wall beneath the open document.
        page.evaluate("""() => {
          const list = $('#reader-list'); list.innerHTML = '';
          window.RDOC_VIEWS.explore.render(list, [{items}]);
        }""")
        capture = os.environ.get("READER_SCROLL_CAPTURE")
        if capture and engine == 'chromium':
            out = Path(capture)
            out.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=out / ('phone.png' if width < 681 else 'desktop.png'))

        # At the document's end, another scroll must not move the wall.
        frame.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
        page.mouse.move(width / 2, 400)
        page.mouse.wheel(0, 700)
        page.wait_for_timeout(200)
        self.assertAlmostEqual(wall_top, page.locator('.rx-tile').first.evaluate(
            'n => n.getBoundingClientRect().top'), delta=1)

        # Links work; next/previous remains available on phones without
        # stealing swipes from a document's own nested scroll container.
        frame.evaluate("scrollTo(0, 0)")
        frame.get_by_role('link', name='Jump to final section').click()
        self.assertGreater(read_scroll(), 500)
        page.locator('.rx-top').get_by_role('button', name='Next document').click()
        page.locator('.rx-live.loaded').wait_for()
        page.mouse.move(width / 2, 400)
        page.mouse.wheel(0, 450)
        page.wait_for_function("document.querySelector('.rx-live iframe').contentDocument.querySelector('main').scrollTop > 100")
        self.assertEqual(page.locator('.rx-pos').inner_text(), '8 of 90')

        # Opening the full viewer stacks above Explore. Closing it keeps
        # the wall locked until the overlay itself closes.
        page.get_by_role('button', name='Open', exact=True).click()
        page.locator('#viewer-panel.open').wait_for()
        self.assertEqual(page.evaluate('focusStack.length'), 2)
        page.wait_for_function("document.elementFromPoint(innerWidth / 2, 400).id === 'viewer-frame'")
        page.mouse.move(width / 2, 400)
        page.mouse.wheel(0, 450)
        page.wait_for_function("document.querySelector('#viewer-frame').contentDocument.querySelector('main').scrollTop > 100")
        page.get_by_role('button', name='Back to preview').click()
        self.assertEqual(page.locator('.rx-scroll-lock').count(), 1)
        page.locator('.rx-top').get_by_role('button', name='Previous document').click()
        self.assertEqual(page.locator('.rx-pos').inner_text(), '7 of 90')
        page.get_by_role('button', name='Back to the wall').click()
        page.locator('.rx-ov').wait_for(state='detached')
        self.assertEqual(page.locator('.rx-scroll-lock, .rx-root-lock').count(), 0)
        self.assertAlmostEqual(wall_top, page.locator('.rx-tile').first.evaluate(
            'n => n.getBoundingClientRect().top'), delta=1)
        before = page.evaluate("$('#reader-list').scrollTop" if nested_wall else 'scrollY')
        page.mouse.move(width / 2, 400)
        page.mouse.wheel(0, 400)
        page.wait_for_timeout(200)
        after = page.evaluate("$('#reader-list').scrollTop" if nested_wall else 'scrollY')
        self.assertGreater(after, before, 'Back must restore normal wall scrolling')
        self.assertEqual(errors, [])

    def test_phone_touch(self):
        self.exercise('chromium', 402, touch=True)

    def test_desktop_nested_wall(self):
        self.exercise('chromium', 1200, nested_wall=True)

    def test_phone_width_webkit(self):
        self.exercise('webkit', 402)


if __name__ == '__main__':
    unittest.main()
