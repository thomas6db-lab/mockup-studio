# Mockup Studio

A Chrome extension that changes what a website shows, in your own browser only. Retype text, swap images, blur private details, or change the data behind a page. Handy for screenshots, demos and mock-ups.

## Install

1. On GitHub, click **Code**, then **Download ZIP**, and unzip it. Keep the folder: Chrome runs the extension from it.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder, the one with `manifest.json` in it.

It needs Chrome 111 or later. There is nothing to build.

## Use

1. Open a website, click the Mockup Studio button in the toolbar, then **Turn on**.
2. Pick a tool at the bottom of the page and click something.
3. For a picture, click the toolbar button again, then **Save screenshot**. The studio is left out of it.

| Tool | What it does |
| --- | --- |
| Text | Retype any text, find and replace, or replace email addresses with a fake one |
| Image | Show an image of your own instead |
| Style | Colour, size, spacing, corners, shadow |
| Blur | Blur something private |
| Hide / Copy | Remove an element, or repeat it |
| Insert | Banner, card, number, badge, toast, dialog |
| Data | Change the values a site loads, or show it empty, full, slow or failing |
| Look | Dark, wireframe, vintage and more, for the whole page |
| Save | Keep several versions, share them as a file, start over |

Alt+Shift+C hides or shows the studio. Esc leaves a tool. ↑ and ↓ pick the element around or inside the one you point at.

## Is the real site safe?

Your changes are stored in your browser. The extension has no server and no tracking.

There is one thing to watch. If you change data and then press a save button on the site itself, the site could send your made-up data to the real account. So while the studio is on, it stops PUT, PATCH and DELETE calls. Some sites save with POST, which is not stopped unless you choose **Everything sent** under Data. Form posts, beacons and WebSockets are never stopped. When in doubt, don't press save.

## Make it your own

Start with [`src/config.js`](src/config.js): name, colour, looks, fonts and the standard text of components. The name and description that Chrome shows are in `manifest.json`. After a change, press the reload arrow on `chrome://extensions`, then reload your page.

| File | Job |
| --- | --- |
| `src/config.js` | Settings |
| `src/studio.js` | Tools, panels, and putting changes back after a reload |
| `src/net.js` | Changes the data a page loads and stops saves |
| `src/bridge.js` | Passes the rules from the extension to the page |
| `popup.html`, `popup.js` | The toolbar button |
| `demo/` | A small page to try things on |

To try the demo page, run `python3 -m http.server 8000` in this folder, open `http://localhost:8000/demo/` and turn the studio on.

## Limits

- Data works for JSON loaded with `fetch` or `XMLHttpRequest`. Pages that arrive finished from the server have no data to change; use Text there.
- Slow and Error work for `fetch` only.
- If a site changes its layout, an old change may no longer find its place. It is then skipped.
- Text inside input fields and embedded frames is not changed.
