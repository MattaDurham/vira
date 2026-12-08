# Reader mobile scrolling

Opening an HTML document in Reader's Explore view now lets the visible page
scroll and follow links. The document grid stays in place, and Back restores
its scroll position. Open brings the full viewer above Explore on phones as
well as desktops.

Previously an invisible button covered the embedded page, which also had
pointer input disabled. The full viewer's higher stacking order applied
only on desktop, leaving it underneath Explore on phones. The fix removes
the input cover, adds previous/next buttons for live documents, locks the
grid while Explore is open, and raises the active viewer on mobile.

## Verification

- Chromium at 402px with native touch gestures; Chromium at 1200px with
  a scrolling Reader container; WebKit at 402px with wheel input.
- Root and nested document scrolling, working links, document navigation,
  full-viewer stacking and scrolling, background refresh, and Back restoring
  the grid's position and scrolling.
- Deliberately disabling frame input, lowering the viewer, or removing the
  background scroll lock each makes the browser regression fail.
- Browser regression: `python -m unittest tests.test_reader_explore_scroll`
  in an environment with Playwright and its Chromium/WebKit browsers.
  Missing Playwright or browser binaries produce an explicit skip.
- These are isolated renderings of the real Explore renderer, styles, and
  focus/viewer functions. Every request is intercepted with synthetic data;
  no live server or personal records are used. They are not physical iPhone
  captures. No server restart is needed for these frontend changes.

![Phone rendering at 402px after scrolling the sample document to sections two and three. Previous and next document buttons flank the counter; Open and Copy remain available on the right.](phone.png)

![Desktop rendering at 1200px after scrolling the sample document. The document grid remains behind the overlay at its original scroll position.](desktop.png)
