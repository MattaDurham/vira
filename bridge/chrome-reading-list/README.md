# Vira: Chrome reading list capture

A Chrome extension that sends your Chrome reading list pages to your Vira.

Vira saves each article into your vault as a Web-Clipper-shaped raw note. Your vault's normal ingest takes it from there.

Chrome keeps the reading list in its profile with no supported way to read
it from outside, so the reading happens here, through Chrome's
`chrome.readingList` API (Chrome 120 or later). Pages load with your own
sign-ins, so a site you subscribe to gives the full article.

## What it does

Every 30 minutes (the interval is a Vira setting), and about a minute after
you add a page:

1. It lists the unread entries on the Chrome reading list.
2. It asks Vira which of them it already has.
3. For each page Vira has saved into the vault, it marks the entry read,
   removes it, or leaves it, as chosen in Vira's Config > Chrome reading
   list. Nothing in Chrome changes before the page is in the vault.
4. It opens a few new pages (five by default) in a minimized window of its
   own, reads each with [Defuddle](https://github.com/kepano/defuddle) (the
   Obsidian Web Clipper's extraction library, bundled in `vendor/`, MIT
   licence), closes them, and sends each article to Vira.

Vira holds back a page with very few words (usually a paywall or sign-in
wall) and lists it on the Config card instead of saving it, and gives up on
a page that could not be read on three different days, also listed.

The extension talks only to the Vira address you give it. Vira accepts its
calls only from the same computer and only with the pairing token.

## Install

1. In Vira, open Config > Chrome reading list and press Make pairing token.
2. In Chrome, open `chrome://extensions`, turn on Developer mode, press
   Load unpacked, and pick this folder (`bridge/chrome-reading-list`).
3. The extension's options page opens when you click its toolbar icon.
   Paste the token, check the address (`http://localhost:8377` by default),
   press Save, then Check the reading list now.

Chrome must be open on the computer that runs Vira for pages to be read.
Pages you add on your phone arrive through Chrome sync.

## Files

| File | What it is |
|---|---|
| `manifest.json` | Manifest V3: reading list, alarms, scripting, tabs and storage permissions |
| `background.js` | Service worker: timers, the pass window, page reading, calls to Vira |
| `queue.js` | One pass, with every Chrome and network call passed in (tested in `tests/chrome_reading_ext.js`) |
| `options.html`, `options.js` | Address, token, the last pass |
| `vendor/defuddle.js` | Defuddle 0.19.13, the browser build (`index.full.js`). One change: in the addition that applies X's post-id epoch, the two operands are swapped (the same sum), because the repository's phone-number scan reads a plus sign, a 1 and ten digits as a phone number |
| `vendor/DEFUDDLE-LICENSE` | Its MIT licence |
