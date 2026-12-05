# Design Studio: development and tests

## Local development

For development, enter the absolute path of a local checkout under **Add plugin**; it installs as a `link:`. Client changes still need a restart. `lib/picker.js` is served fresh on every request, so it doesn't.

After a change run `npm test` (45 test files, see Tests below). CI (`.github/workflows/ci.yml`) runs `npm test` on macOS for pushes and PRs (a first failure is retried once automatically) and again on Windows, then packs the plugin and installs it in a fresh DSH (the stable and the preview build) to see that it boots without errors; a scheduled run does the same every day. Changes limited to the docs, the READMEs and llms.txt don't trigger it. The real-machine tests in `e2e/` are neither part of `npm test` nor of CI; run them by hand.

## Architecture

```
Server    preview_page tool / auto-discovery (session/event: HTML written, addresses in command output)
            → tracker (what each session previews, whether the model is working; stored in ~/.dsh/cache)
            → hub (one local port per target: static files + change push / proxy + WebSocket passthrough)
          /dsh-design-studio/api/state|open|view|close   sidebar polling, address box, type / view / screen switch
          /dsh-design-studio/api/history|restore         version list, restore a version
          /dsh-design-studio/api/export|doc|reveal       save exported images and PDF / PPT, show in folder
          /dsh-design-studio/api/phone                   phone preview: open / close the LAN entry, QR code, follow the computer's screen
          /dsh-design-studio/api/edit|ref                write text edits back to the HTML, save reference images
          /dsh-design-studio/api/style|locate            element style: write into the element's style attribute in the source; map a rule back to its file and line
          /dsh-design-studio/api/bundle                  remote viewing: pack a screen with its styles and images (shown in a sandboxed iframe)
          /dsh-design-studio/api/tweak                   write tweak values back to files (tokens.css defaults, per-screen <html> attributes, tweaks.json)
          /dsh-design-studio/api/systems|systhumb        design guideline library: list, set / clear the default, specimen thumbnails
          /dsh-design-studio/api/project                 before build as code and for "Open existing project": is this folder a front-end / mini program / Flutter / embedded project, where should the code go
          /dsh-design-studio/api/impl|implcmp|implshot|renderreply   visual diff: which page each screen maps to, last difference; the confirmation reply for rendering an embedded project
          (61 routes in all: 54 in the routes table at the end of index.js, 7 for the gallery in gallery/market-routes.js)
          check_design / look_design → headless browser (browser.js) opens pages at real size, measured and shot by the picker (look.js)
          extract_design_system → system.js; handoff_design / compare_design → handoff.js (embedded rendering → embedded-shot.js)
          find_icons / use_icons → icons.js; use_fonts → fonts.js; find_photos → photos.js; pick_style → styles.js; save_frame → frames.js
Page      picker.js injected into the HTML: hover outlines, click / drag picking, links between screens, catching navigation while presenting, in-place text edit, postMessage back to the sidebar, reload on change
Client    sidebar tab (sidebarRightTabs) + header button (session.header.utilities)
```

## Directories and responsibilities

The plugin has no third-party dependencies, and every file under `lib/` opens with a comment saying what it is for. Grouped by responsibility:

**Entry points and the separately switchable rows** (one row each in `cordis.patch.yml`, one switch each on the DSH Plugins page)

- `lib/index.js` — the studio proper and the server entry: the `ui-design` skill provider, every route, the auto-discovery wiring (`session/event`, `agent/pre-step`, `agent/assistant-stream`), and the phone preview and public link routes; the tool definitions are re-exported from `lib/tools/`
- `lib/tools/` — the 13 tools the model uses, in four files by purpose, with what they share in `shared.js`:
  - `preview.js` — `preview_page`, `read_design_changes`, and the short component catalog (the last line of a `preview_page` / `check_design` result)
  - `inspect.js` — `check_design`, `look_design`, the "shared parts differ across screens" comparison, and locating a style rule to its source line
  - `handoff.js` — `handoff_design`, `compare_design` (including the step that asks you to confirm before rendering an embedded project)
  - `assets.js` — `extract_design_system`, `save_frame`, `find_photos`, `find_icons`, `use_icons`, `use_fonts`, `pick_style`
  - `shared.js` — the `studio` object the rows use to talk to each other, the reference image folder, getting the current session, turning parameters into JSON Schema, saving screenshots into DSH's attachment store
- `lib/tool.js` — registers the 13 tools for the model (once at the top level for every mode, once more inside Design mode)
- `lib/skill.js` — registers the `ui-design` skill
- `lib/auto.js` — open previews automatically
- `lib/preset.js` — the Design mode row
- `lib/offline.js` — design library offline
- `lib/annotations-row.js` — requirement notes (annotations, experimental)
- `locale/` — the names and descriptions the rows above show on the DSH Plugins page

**Core logic** (never touches DSH, so it unit-tests easily)

- `lib/core.js` — target parsing, design types, auto-discovery, each session's preview state and persistence, a version saved before and after every turn, writing text / style edits back (only matching visible text; understands HTML entities), the hand-edit log and `read_design_changes`
- `lib/kinds.js` — the single table of design types (15 kinds with default sizes; client.js keeps its own copy, compared by test-client)
- `lib/page-settings.js`, `lib/design-page-settings.js` — per-screen type / size / devices (`page-settings.json`, kept next to the design)
- `lib/design-scope.js`, `lib/design-transactions.js` — a design's identity (real path and hash of a folder or a single file) and write transactions (atomic writes, the write scope of one operation, all-or-nothing rollback)
- `lib/history.js` — design versions: stored by content (unchanged files are stored once), 40 versions at most, restore a version
- `lib/edits.js` — the note the model gets before its next step after you edited by hand
- `lib/states.js`, `lib/mock.js`, `lib/components.js`, `lib/comp-io.js` — the three prototype features: page states, mock data and reusable components (expanding `<c-name>` is a pure function; the file layer lives in comp-io.js)
- `lib/drift.js` — shared parts styled differently across screens
- `lib/tweaks.js` — tweaks; `lib/rules.js` — project rules (`rules.md`); `lib/annotations.js` — annotations
- `lib/impl.js` — the record behind Visual diff

**Preview server and page**

- `lib/serve.js` — the preview server: static files / proxy / change push / injection (the picker and a small script that collects page errors and resources that failed to load)
- `lib/picker.js` — the script inside the page: picking, change highlighting (fingerprint comparison), the generation animation, the handshake with the sidebar to swap frames (a closed shadow DOM, so page styles aren't polluted), drawing the page to PNG (styles, images and fonts inlined), dark mode switching, reporting links between screens, turning link clicks into screen changes while presenting, in-place text edit, element style (selected element, live styles, which design variables are used, which rule sets each value), catching navigation when viewed remotely, whether the mini program's top bar is dark, source location for React (18 `_debugSource`, 19 `_debugStack` / `_debugOwner`) / Vue / Svelte, and `window.__dshDesign` for the headless browser (measure, dark mode, scroll, element positions, draw the capsule)
- `lib/drop-folder.js` — reading a folder dropped onto the sidebar or the previewed page (shared by both)
- `lib/draft.js`, `lib/draft-page.js` — watch it build: buffers the page while the model is still writing; the small script in the draft page scrolls to where it is being written and runs the three cursors
- `lib/bundle.js` — remote viewing: inlines a screen's stylesheets (with `@import`), scripts, images and fonts into one HTML document with `<base>` and the picker
- `lib/htmlpack.js` — the standalone HTML demo: every screen packed with bundle.js and placed in a player page
- `lib/doc.js` — PDF / PPT export: no third-party library, it writes the PDF objects and cross-reference table and the handful of XML parts of a PPTX itself
- `lib/phone.js` — phone preview: the LAN entry (token traded for a cookie, forwarded to the preview server, viewport added, follows the computer's screen, WebSocket passthrough, closes when idle); `lib/qr.js` — QR code generation (byte mode, error correction M, versions 1–10, no third-party library)
- `lib/tunnel.js` — public link: a cloudflared quick tunnel serving the HTML demo, closes after 2 hours
- `lib/canvthumb.js` — thumbnails for sleeping screens on the canvas (taken by the headless browser, cached by file modification time)

**Modules behind the tools the model uses**

- `lib/browser.js` — the headless browser: finds the local Chrome / Edge / Chromium / Brave, talks over `--remote-debugging-pipe` (no port opened), temporary profile, closes itself when idle
- `lib/look.js` — measuring and shooting for `check_design` / `look_design`: picking screens, parsing sizes, opening a page per size to measure problems and metrics, choosing serious problems for close-up crops (2 at most), shooting the top / scrolled to the bottom / the whole page in parts / one element (the WeChat capsule is drawn into mini program shots), scaling the long edge to about 1024 pixels, and formatting the text handed to the model
- `lib/system.js` — design guidelines: collects colors / fonts / radii / shadows / components from the live page, scans the project folder, clusters colors by OKLab to assign roles (contrast counts too), writes tokens.css / components.css / the specimen / DESIGN.md, the library (the default set) and the section added to the skill
- `lib/handoff.js` — build as code: recognizes an existing project (nine frameworks it can hand off to, and it also detects the likes of Taro, Nuxt, Svelte, Astro, Angular and React Native), the handoff notes and screenshots, the pixel comparison of `compare_design` (difference computed in the headless browser, contiguous difference blocks found, the composite image); `lib/handoff-embedded.js` — embedded project detection and the LVGL / QML handoff notes, icon export (A8 arrays and PNGs)
- `lib/embedded-shot.js`, `lib/embedded-trust.js`, `lib/embedded/` — rendering an embedded UI on the computer: LVGL compiles a shooting program with gcc / clang (`lvgl_shot.c`), QML renders offscreen with PySide6 (`qml_shot.py`); only projects inside the workspace, a copy is what gets compiled, and you confirm in the sidebar
- `lib/frames.js`, `lib/slot.js` — the frame library (`save_frame`); how the main content slot of a framed design is measured (compare_design and the picker share one expression)
- `lib/styles.js` — style cards (`pick_style`, including the 5 embedded HMI styles; client.js keeps an identical copy, compared by test-client); `lib/motion.js` — the home component library catalog (`assets/motion/`, 157 components)
- `lib/icons.js` — the icon library (`find_icons` / `use_icons`); `lib/fonts.js` — the font library (`use_fonts`); `lib/photos.js` — the photo library (`find_photos`): the catalog ships with the plugin, the files live in their own npm packages and are downloaded on first use, checked one by one against sha256
- Data shipped with the package: `lib/icons-index.json` (1,506 icons), `lib/icons-builtin.json` (the 110 built-in ones), `lib/fonts-index.json`, `lib/fonts-preview.json`, `lib/photos-index.json`, `lib/showcase.json` (samples for the home style wall)

**Library and gallery** — `lib/gallery/`

- `routes.js`, `works.js`, `inspire.js` — library routes, the works library, favorites (reference images, websites, your own styles)
- `market.js`, `market-routes.js` — the design gallery: fetches the catalog from npm mirrors, verifies the signature, downloads batch packs and checks every file; the gallery's 7 routes
- `policy.js` — the check rules (the same one for the gallery bot, before "Use template" and before sharing); `qrfind.js` — whether a screenshot looks like it contains a QR code
- `pack.js`, `use.js`, `zip.js`, `tar.js` — packing a design folder into a zip, unpacking a design pack into a new folder, reading zips and npm packages (all treated as untrusted)
- `submit.js` — one-click submission to the gallery (connect GitHub, put the zip in your own repository, open the issue)
- `html.js`, `css.js` — HTML / CSS readers (for finding dangerous constructs; run in Node and in the browser)
- `render.js` — for the content repository's bot: opens a design offline, checks it and takes screenshots
- `index.js` — the entry for the gallery content repository (bot / CI) (`dsh-design-studio/gallery`)

**Client**

- `lib/client.js` — the whole sidebar UI (over twenty thousand lines, packed into the page as one file that can't import other modules): toolbar, canvas (layout, drag, zoom), device frames, animation, the two alternating iframes (the new one fades in once loaded), the three home pages (Home / Library / Mine), the design guideline panel, the version panel and compare slider, export (framing, showcase composition), turning picks into text in the input, prototype arrows and Present, several devices side by side, text edit, the element style panel, reference image colors, the font library, style cards and try-on, Open existing project, the narrow sidebar's More menu, remote viewing (the packed page in a sandboxed iframe, repacked on change), the HTML demo and the online link, submission

**Skill and assets**

- `skills/ui-design/` — the built-in design guide (a DSH skill) in two layers: `SKILL.md` is the compact sheet sent every time (flow, hard rules, self-check; no more than 7000 characters); the 21 documents under `references/` are read on demand (`craft.md` design principles, `workflow-extra.md` three directions / templates / hand edits / fixing check findings / build as code, `homeassistant.md`, and one per design type); plus the `tokens.css` starter, `diagram.css` and `frames/dsh/` (the four DSH frame positions). test-skill keeps the links from breaking
- `assets/` — `hero.jpg`, `hero-sm.jpg` and `demo.gif` for the front page (recorded in a fresh DSH web build with the plugin installed, a fake model producing screens from a script; the designs themselves were made by a real model), `showcase.jpg` as a sample exported showcase; `motion/` (157 components), `showcase/` (style wall samples), `art/` (flat transparent illustrations for empty states, new-design type cards, markup guidance and the like), `market/` (screenshots for the READMEs)
- `tools/` — maintenance scripts: `build-icons.mjs` and `icon-catalog.mjs` generate the icon catalog and the extension package, `showcase-shots.mjs` shoots the samples for the style wall
- `gallery-seed/` — the offline gallery seed shipped with the plugin (what the Library shows when offline with nothing cached)
- `e2e/`, `test/` — see below

## Tests

45 `test-*.mjs` files under `test/`, all on Node's built-in `node:test`, no DSH needed:

```sh
npm test                    # run them all (node --test --test-concurrency=1 test/*.mjs, one after another)
node test/test-serve.mjs    # or run one
```

With Chrome or Edge installed, some of them also run a real-browser pass (skipped otherwise). `test/fixtures/` holds samples: `evil/` with 80 malicious samples (every way of hiding a script, phoning home or redirecting), `diagram/` with 5 diagram pages, and `fake-cloudflared.mjs`, a fake tunnel program.

Grouped by what they cover (run with `node test/<file>`):

```sh
# Preview, remote viewing, sharing
node test/test-serve.mjs          # preview server: local files, injected script, can't escape the root, Host check, change push on edit; dev servers: proxying, injection, Location rewrite, X-Frame-Options removed, WebSocket passthrough, the can't-connect page
node test/test-bundle.mjs         # remote viewing pack: stylesheets / @import / url() / scripts / images / srcset inlined; external, missing and out-of-scope ones left as is; <base> and the picker in the right place; size cap; @import cycles
node test/test-bundle-cache.mjs   # server cache for that pack: unchanged screens reused with an ETag, If-None-Match answered with 304, repacked only when a file the screen uses changes
node test/test-remote-memo.mjs    # page-side cache for remote viewing: folders don't mix, a forced refresh wins, a trust change drops packs without the hard rules, a late old reply never overwrites a newer result
node test/test-htmlpack.mjs       # standalone HTML demo: frame sizes and the link syntax are the same data as in client.js / picker.js, one pack per screen, big images stored once, hard rules for other people's pages; a real browser opens it from file:// and clicks through
node test/test-canvthumb.mjs      # thumbnails for sleeping screens: local designs only, cached after the first shot, re-shot when the HTML or a stylesheet changes
node test/test-phone.mjs          # phone preview: QR code structure, picking the interface, viewport added, token traded for a cookie, 403 without a token or with the wrong Host, forwarding, following the screen, WebSocket, stop, closes when idle
node test/test-tunnel.mjs         # public link (a fake cloudflared, no network): token, 404, 304, gzip, closes on schedule, manual stop, reconnect after a drop, closes on a design switch, download stuck / cancelled
node test/test-doc.mjs            # PDF / PPT: JPEG dimensions, PDF structure and cross-references, the PPTX parts (CRC checked on unzip), slide shape and centering, the route saving into exports/, numbered names, bad input rejected

# Core logic (core.js and around it)
node test/test-core.mjs           # target parsing, auto-discovery (only for design work; dev servers started in the background count too), model / user choices not overridden, persistence and restore, type / screens / screen switch, text and style write-back (element located, style merged, only safe values accepted); the hand-edit log readChanges (small text inlined, over 4 KB summarized, binaries metadata only)
node test/test-edit-workflow.mjs  # the whole hand-edit flow: editing a shared rule and a token, restoring a version, pasting / removing screens, a failed multi-file write rolled back, recovery from the journal after a restart, unread edits only marked read after a matching tool result
node test/test-history.mjs        # versions: a version saved / not saved when unchanged / design files only / restore / the cap, one before and after every turn, version names (picks / tokens / reference images shortened), old version files, exported images don't count as changes
node test/test-legacy-upgrade.mjs # upgrading from 1.5.0 data: the old page-settings.json, images and annotations in old version archives, single-screen designs from the gallery, symlinked histories all open as before
node test/test-states.mjs         # page states, shared parts styled differently across screens, the preview page set to the ?state= state, states in the handoff notes
node test/test-mock.mjs           # mock data: expressions, injection, and in a real browser showing / changing on click / surviving page changes / states following the data / reset
node test/test-components.mjs     # expanding reusable components: parameters and defaults, conditional display, slots, bound data, nesting, and how every mistake is reported
node test/test-comp-io.mjs        # components on every path: expansion in the preview server, old versions read from snapshots, the HTML demo refusing to export when a component is broken, export precheck, screens using components never written back directly, the check report
node test/test-tweaks.mjs         # tweaks: reading tweaks.json (and what a broken one says), value rounding, writing back to tokens.css (every copy of a variable) / <html> / tweaks.json, wiring check, write-back through versions; in a real browser dragging really changes the page and undoing restores it
node test/test-rules.mjs          # Rules & components: reading and writing rules.md and the note for the model; the component wall (the preview port serves a real page at ?__ddp_comp=<name>)
node test/test-annotations.mjs    # annotations: annotations.json, the experimental switch, the skill, the handoff notes, packing, versions
node test/test-impl.mjs           # Visual diff: each screen remembers its address and last comparison, a changed address voids the score, saved to a file and still there after a restart; in a real browser the page reports where the main slot is and scrolls the other side

# Tools the model uses
node test/test-look.mjs           # check_design / look_design: picking screens, sizes, the text for the model; a fake browser walks both tools and the crops; with Chrome / Edge installed a real page is opened: a fixed bar covering the last row (reported on a short screen, not on a tall one), the scroll area inside an app shell, script errors, a missing stylesheet, screenshot size, element clipping, dark mode, which rule sets each style value, crops for serious problems (covered by a bar, app shell, overlapping text; light and dark), mini programs (under the capsule is reported; scrolled-past or clipped content is not; the capsule follows the top bar; drawn into shots), phone rules (Dynamic Island, home-indicator strip, more than 5 tabs, a mini program without a navigation bar), desktop apps (macOS traffic lights, Windows buttons); contrast computed on what is really painted under the text
node test/test-system.mjs         # design guidelines: color parsing and contrast, scanning a project, assigning roles, the files written, the library and the default; with Chrome / Edge a set is really extracted from a web page
node test/test-handoff.mjs        # build as code: project detection (incl. mini programs: uni-app from the CLI or HBuilderX, Taro, native WeChat; Flutter: the SDK declaration in pubspec.yaml, a pure Dart package not misdetected), routes, shared parts, only local addresses compared, the default destination, the handoff pack never written outside through symlinks, the sections of the handoff notes (the mini program and Flutter ways of writing); a real browser: handoff screenshots, under 1% difference for an identical page, a changed page marked with where it differs
node test/test-embedded-shot.mjs  # rendering an embedded project on the computer: lv_conf.h replaced with the desktop one, the project folder accepted as the compare_design address; with LVGL sources and gcc / clang a small UI is really compiled and its output checked
node test/test-frames.mjs         # frame library: frame.json checks, the type tag and fingerprint; with Chrome / Edge a frame is really saved, and a changed frame reports "Frame was changed"
node test/test-fonts.mjs          # font library: the catalog, finding by name, the @font-face block, download checks, copying into the design, saving from the panel, the use_fonts tool, the check reminder, the block removed from shared packs
node test/test-icons.mjs          # icon library: catalog and built-in digests verified, Chinese and English search with filters, offline writes merged into icons.svg losslessly, the extension pack verified before caching and damaged bytes repaired, traversal and symlinks rejected, the HTML returned by the tool resolving to sprite symbols
node test/test-photos.mjs         # photo library: search by description, downloaded on first use and checked one by one, copied into the design folder without overwriting, the offline switch
node test/test-styles.mjs         # pick_style: style cards by subject, the full set in the text for the model, the model deciding whether a style is settled
node test/test-skill.mjs          # skill, the switchable rows, Design mode: every skill file present, no broken reference links, SKILL.md under 7000 characters, every reference reachable from SKILL.md, Design mode carrying all of Standard mode's tools

# Client and page script
node test/test-client.mjs         # sidebar smoke test: tab / header button registration, auto-open only for the current session, the text a pick is turned into, page meta, canvas layout, design token groups, prototype lines, multi-size layout, reference image colors, style cards and HMI styles identical to styles.js, the routing for Open existing project
node test/test-picker-react19.mjs # source location in the picker: React 18 _debugSource as before; React 19 _debugStack / _debugOwner giving the first business source file, skipping runtime, bundles and browser frames
node test/test-market-live.mjs    # Live preview in gallery details: after switching to a new version or another design, a late old reply never writes the old page back
node test/test-motion.mjs         # home component library: every component in assets/motion follows the writing rules (meta, no network, reduced motion, size, source whitelist), and open-source rewrites are credited with source and license in THIRD_PARTY_NOTICES.md
node test/test-copy.mjs           # separators in copy: "·" may appear in the source only in the registered places (conventions like "Screen · Product"), one exception matching one place
node test/test-admission.mjs      # API admission: requests DSH has authenticated are let through, older builds accept only same-origin local requests, other identities get 403

# Library and gallery
node test/test-gallery-strict.mjs   # library foundation: screen order from the manifest, the works library, the strict preview (CSP / nonce / sandbox / blocked links); with Chrome / Edge the malicious samples are really opened: scripts don't run, nothing loads from the network, nothing redirects
node test/test-gallery-library.mjs  # local library: zip read and write (no escaping, no zip bombs), normalization and precheck before packing, dropping a zip in, the works library, favorites
node test/test-gallery-market.mjs   # browsing the gallery: fetching the catalog from a fake npm mirror, verifying the signature, blocking rollbacks, a takedown list that only grows, every file in a batch pack checked, redirects followed only to whitelisted hosts, the cache when offline
node test/test-gallery-policy.mjs   # the check rules + the malicious samples in test/fixtures/evil: every way of hiding a script, phoning home or redirecting must be caught, and honest designs must pass
node test/test-gallery-submit.mjs   # one-click submission: GitHub device authorization, token storage, putting the zip in your own repository, opening the issue (a fake GitHub, no network)
node test/test-gallery-seed.mjs     # the offline seed (gallery-seed/): the gallery shows it when offline, every type has a template that works with "Use template", all style cards present
node test/test-gallery-tar.mjs      # reading npm packages (tgz): only regular files under package/; symlinks, path traversal and oversize are rejected
node test/test-gallery-qr.mjs       # QR code detection: PNG decoding, finding the three finder patterns
```

## End to end

`e2e/` holds the real-machine tests: they need Chrome installed locally (`CHROME_BIN` can point to one), install a throwaway DSH web build from npm, and walk through the official UI with a local "fake model". They are neither part of `npm test` nor of CI; run them by hand after changing a large feature. They only touch a temporary directory (HOME, DSH_HOME and the workspace all live there) and, when finishing, stop only the processes they started, by PID.

```sh
node e2e/check-page.mjs    # the design check in headless Chrome: all twelve problem classes are found and the harmless cases are left alone (ellipsis, semi-transparent text mid-animation, dark pages, width-limited paragraphs, object-fit images, text wrapping with body copy…), and a clean page reports zero; the mini program capsule follows recoloring, size changes and the system switching to dark, and exported shots carry the same result; add --dir <design folder> to try a real design
node e2e/e2e-studio.mjs    # on a real machine (needs local Chrome; installs a throwaway DSH from npm): the fake model calls preview_page to open a three-screen app; after a turn the button shows the problem count, the check finds the planted problems, hands them to the model and measures again after the fix; the model calls check_design and gets the list and crops of the serious problems, and look_design and gets a really rendered image; links in the exported PDF / PPT are clickable; dragging a style slider, writing back, handing to the model; changing style; opened from another address (like a phone over the internet) the preview is packed and sent over, tappable, and refreshes on change. The later rounds (round4.mjs, round5.mjs, dock.mjs for the unified bottom bar, onboarding.mjs for the welcome tour) are imported by it and not run on their own
node e2e/e2e-kinds.mjs     # resume, forms & certificates and dashboard types + license lock for open-source derivatives: the three types are in New design; with only the meta written, the sidebar opens them at A4 and 1920×1080; a two-screen resume exports an A4 PDF; an MIT derivative design locks the license so CC0 can't be chosen
```

There is also a compatibility check: `node .github/dsh-compat.mjs <plugin.tgz> --dsh latest|next` installs the plugin in a fresh temporary DSH, boots the web UI and opens it once in headless Chrome to see whether DSH accepts it, whether the backend starts and whether the front end reports errors (that is what CI uses).

## Verified by hand

A newcomer walkthrough (2026-11, DSH 0.2.1-rc.5): installed by package name, clicked "Enable now" and it worked without a restart; in Design mode on the desktop app a real model (DeepSeek-V4.1-Flash) went from one sentence, "design a member app for a community gym", to a full six-screen set, then changed one spot from a pick. Five things were fixed along the way: previews stopped refreshing once the canvas reached 6 screens (each screen opened its own change notification, using up the browser's 6 connections to the same origin; the sidebar now relays changes); with "Always show scrollbars" on, the app laid out at 375 wide and the sidebar's check and the model's check disagreed; icons from an external `icons.svg` came out empty in exported images; the showcase's title was the folder name; text typed after a pick stuck to the end of the last line. Also added the "✓ Use this" that hangs on every take when several directions sit side by side, and the sample sentences on a blank page.

After the first release another round of polish was tested the same way in a fresh DSH 0.2.1-rc.3 web build (`e2e/e2e-studio.mjs`, 40 checks passing): when the model asked a question with a question card the sidebar said "The model is waiting for your answer", and the notice went away once answered; the model called `check_design` twice, and the second time only the screen it had broken was left; the home-b written by "two more versions" sat right next to Home on the canvas; selecting it and clicking "Use this" put [Picked direction] in the input, telling the model to move the original to `drafts/`. A real model (DeepSeek-V4.1-Flash) in Design mode on the desktop app finished the home screen, called `check_design` twice by itself (the sidebar measured and handed the list back), fixed things and measured again to "0 problems", without opening another browser to screenshot; the temporary files it wrote, such as `_probe.html`, no longer appeared on the canvas. The new "short label squeezed onto two lines" rule was tried on the home screen the real model had written and found 5 places ("For takeaway", "Order again" and three prices).

The first release (PDF / PPT export, the design check) was tested in a fresh DSH 0.2.1-rc.3 web build (`e2e/e2e-studio.mjs`, 36 checks passing): with a design open, 4 problems appeared on the button by themselves; the model called `check_design` and got the same list back (it only listed the first screen; with the panel closed a second call listed only the cart); the model called `preview_page` to open a three-screen app, and the check found the four planted problems only on the first screen (clipped text, contrast 1.59:1, a 26×26 button, 8px text) with zero on the other two, numbered markers appeared in the preview and an item flashed when clicked; "Have the model fix it" put the list in the input, and the model received it when sent; after the first screen was fixed, "Check again" was clean; when the model finished the turn the sidebar measured again and the number on the button was gone; with the panel open the model broke the cart screen, the panel refreshed by itself and brought the covered screen into view; the exported PDF had three pages and the PPT three portrait slides, saved into `exports/` and not counted as a design change, with "Order" and "Add to cart" clickable inside and a bookmark per screen in the PDF. The PPT was also opened in PowerPoint: all three slides fine, no repair prompt. After restarting the desktop app the plugin loaded as usual. A real model (DeepSeek-V4.1-Flash) in Design mode on the desktop app, asked to "design the interface of a coffee takeaway app", first asked three questions with a question card (feel, scenario, must-haves), then wrote the home-a / b / c directions side by side on the canvas, and finally used a question card to ask which one to take (a mix was allowed too). Two things found this time were fixed: after asking about the feel, the three directions shouldn't cross styles; and the model checked its own work by opening another browser to take screenshots, using over a million tokens in one turn — so `check_design` was added, and the three directions were made to line up in a, b, c order on the canvas.

Tested in the DeepSeek Harness desktop app: asked to "design a three-screen interface for a coffee takeaway app", the model loaded the `ui-design` skill by itself, created `tokens.css`, wrote one file per screen, and the screens grew one by one inside the phone frame on the canvas (with a "Generating…" at the end); when done it found overlapping text and contrast problems from the self-check list and fixed them itself; clicking the primary color in the design guideline panel put it in the input, and the model, after asking which direction, changed that one variable in `tokens.css`, so all three screens changed color together with the changes highlighted. The third release was then tested: a version saved before and after every turn (named after what you said), the version panel, viewing version 1, dragging the compare slider, exporting the showcase (3144×2541); after "two more versions" the model left the original and tokens.css alone and wrote the login-b / login-c directions, right after the login screen on the canvas. Earlier still: the sidebar popped the preview up by itself once the model had written the HTML; opening by address; in select mode a picked element's text went into the input; the preview refreshed after a file changed; after a DSH restart every session went on previewing its pages. In the browser we also tested the hover outline, click picking, dragging a region and auto-refresh after a CSS change. In the test bench (the plugin's real code inside a fake DSH shell): the generating placeholder, the screen-by-screen generation animation, a four-screen app canvas, picking on the canvas, changing one screen refreshing only it, changing shared CSS refreshing all, double-click to view alone, switching types, the narrow sidebar layout, the design guideline panel (groups, click one to add it to the input, the hint when there are no variables), export (one screen with frame, a dark page, a three-screen showcase), the version list / viewing an old version / dragging the compare slider / restoring a version, dark mode, the two-more-versions prompt and ordering; phone preview: the QR code in the panel was read by the system recognizer, a simulated iPhone (390 wide) scanned and opened it, no token left in the address bar, "Phone connected" lit up, picking another screen on the computer made the phone follow, editing a design file refreshed the phone, and after Stop the link stopped working at once. The fifth release was tested too: prototype arrows and clicking buttons to change screens while presenting, three device sizes side by side, editing text writing back to the file with a version kept (single view, and another screen on the canvas), colors from a dropped / pasted reference image going into the input, and the narrow sidebar's More menu. The fifth release was also tested in the DSH desktop app: a non-design task (a curl to a local port in a command) didn't pop up; after the model called `preview_page` the canvas showed the navigation arrows, and on a narrow sidebar the secondary buttons went into More; in Present, clicking "Get code" slid to Home; three device sizes side by side; after pressing Enter on a text edit the source file was written back and a "Text edit "…"" version appeared; the phone QR code read as the LAN link and opened it, and after Stop the port closed; after pasting a reference image into the sidebar it was saved to `refs/` in the design folder and its main colors and accent (such as `#C8763E 1% (accent)`) went into the input; after sending, the model wrote `tokens.css` first and all four screens took on the reference image's dark colors with caramel; the choose-image button opened the system file dialog. Dragging an image in from Finder couldn't simulate a system drag, so that step was only verified in the test bench. Then a full run from scratch inside DSH: the model loaded the skill and called `preview_page` by itself, a three-screen pet adoption app grew screen by screen and the pages linked to each other; picking into the input, highlighting after the model's change, versions / compare / back to version 1 (the files really went back), exporting the showcase, the export also reaching the clipboard with the window in front, the design guideline panel, editing text in single view and writing back, and multiple sizes all worked. This round found and fixed four problems that only showed up in real DSH: right after the canvas iframe loaded its viewport was 0×0, so the navigation arrows and Present couldn't recognize buttons (positions are now reported again once the size arrives); dev servers the model started as background tasks (`run_in_background` + `job_output`) weren't recognized; recent Vite on the Mac only listens on `::1` while the proxy only connected to 127.0.0.1, so everything "couldn't connect"; and on a DSH restart the sidebar first flashed an empty state. After the fixes a dev server was tested: five routes side by side, hot reload on a source change, a text edit on a dev-server page turning into a request, auto-refresh after the model's change, opening by scanning the phone QR code (403 without the token), and the port closing after Stop. The Design mode and switches of 0.4.0 were tested in a fresh DSH (0.2.1-rc.2): the mode menu had "Design mode"; picking it and sending a message, the model got `preview_page`, `ui-design` and the design persona, and after calling `preview_page` the studio opened the page in a phone frame; Standard mode had both by default too; after turning off the two "(other modes)" switches on the Plugins page, a new Standard-mode session no longer had them while Design mode still did; turning off "Design mode" removed it from the mode menu, and turning it back on brought it back. One round earlier a few small defects were fixed and verified in DSH: while a new screen played the generation animation its bottom buttons were transparent and the navigation arrows missed them (buttons being animated now count too, and positions are reported again once the animation ends); an arrow that had to pass a screen now routes above the title; the version name after a pick changed from "[Picked element] em…" to "「3.2 km」 · Make this distance text green…"; when you typed first and then picked, the picked content now starts on a new line instead of sticking to the end of that sentence; the small screen in the multi-device view no longer draws a Dynamic Island.
