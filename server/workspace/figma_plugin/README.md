# miyagi for Figma

A Figma development plugin that lets miyagi check your Figma lessons. While it runs, it sends the layers of the page
you have open to the miyagi app on your Mac. No Figma account token, no sign-in, nothing leaves your computer.

## Install (once)

1. Open the **Figma desktop app** (development plugins don't run in the browser version).
2. Open any design file.
3. Menu: **Plugins › Development › Import plugin from manifest…**
4. Pick `~/.miyagi/figma-plugin/manifest.json` (miyagi puts it there; Settings › Apps › Figma › Show plugin opens the folder).

## Use

In the lesson's file: **Plugins › Development › miyagi**. A small window opens:

- **Connected to miyagi**: miyagi has your page and will check it as you work. Keep the window open.
- **miyagi is not running**: start miyagi; the plugin retries every few seconds.

Changes are re-sent about a second after you stop editing, and when you change the selection or the page.

## What it sends, and where

Only to `http://localhost:8787` / `http://127.0.0.1:8787` (the miyagi app on this Mac). Figma itself enforces this:
the manifest's `networkAccess` allows no other host.

Only the **current page**, up to 2000 layers: the file and page names, which layers are selected, and per layer its
name, type, position and size, visibility, opacity, solid colours (gradients and images by kind only, never the
image itself), strokes, corner radius, auto layout, constraints, a text layer's text (first 500 characters) and
font, and an instance's component name. Never other pages, comments, version history or your Figma account.

## Notes for developers

- Plain JavaScript, no build step: `code.js` (plugin sandbox), `ui.html` (the iframe that does the `fetch`).
- `documentAccess: "dynamic-page"`: instances are read with `getMainComponentAsync()`, and changes are watched with
  the current page's `nodechange` event rather than `figma.on("documentchange")` (which would need every page loaded).
- The `id` in `manifest.json` is a placeholder; a development import works with it. Publishing would need the id
  Figma assigns.
- Engine side: `server/workspace/figma_state.py` (`POST /figma/state`, `OPTIONS /figma/state`), which writes
  `figma-state.txt` for the checks.
