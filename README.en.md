<div align="center">

![Design Studio: one sentence gives three directions; pick one, get the full set, click to edit](assets/hero-sm.jpg)

# DSH Design Studio

**AI design workbench in the DeepSeek Harness (DSH) right sidebar — 3 directions from one prompt, click or draw to edit, pixel-checked code handoff**

<p>
  <a href="https://orderg-x.github.io"><img src="https://img.shields.io/badge/Website-orderg--x.github.io-4D6BFE?style=flat-square" alt="Website" /></a>
  <a href="https://github.com/OrderG-X/dsh-design-studio/releases"><img src="https://img.shields.io/github/v/release/OrderG-X/dsh-design-studio?label=release&color=4D6BFE&style=flat-square" alt="release" /></a>
  <a href="https://www.npmjs.com/package/dsh-design-studio"><img src="https://img.shields.io/npm/v/dsh-design-studio?color=10B981&style=flat-square" alt="npm" /></a>
  <a href="https://awesome-dsh-plugin.com"><img src="https://img.shields.io/badge/DSH-plugin-4D6BFE?style=flat-square" alt="DSH plugin" /></a>
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License: MIT" />
</p>

<p>
  <a href="README.md">简体中文</a> ·
  <b>English</b> ·
  <a href="https://orderg-x.github.io">Website</a> ·
  <a href="https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/features.md">Full Features</a> ·
  <a href="llms.txt">llms.txt</a>
</p>

</div>

---

Describe what you want and watch **web pages, mobile apps, WeChat mini programs, desktop windows, tablets, posters, slides, emails, resumes, forms & certificates, dashboards, diagrams & roadmaps, DSH plugin shells, and embedded displays** build screen by screen inside device frames in the DSH right sidebar. Compare three directions, pick your favorite, edit by clicking or sketching directly on the canvas, and export or hand off to production code.

| Templates | Style Wall | Components | Icon Library |
| :---: | :---: | :---: | :---: |
| **112** (incl. embedded & 6 HA) | **50** (incl. HMI) | **157** (incl. HMI & backgrounds) | **1,506** (110 offline built-in) |

---

## 🎬 Visual Preview

![Demo: one sentence → three directions → pick one for the full set → click to edit](assets/demo.gif)

| All-category Template Library (kept growing, 112 now) | v2.2 New Kinds: Dashboard · Resume · Forms & Certs |
| :---: | :---: |
| ![All-category template library (112 now)](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/templates-100.jpg) | ![Dashboard, Resume, Forms & Certificates](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/new-kinds.jpg) |

| Style Wall (Light & Dark · Try-on, 50 now) | Live Interactive Component Library (157 now) |
| :---: | :---: |
| ![Style wall (50 now)](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/styles-46.jpg) | ![Interactive component library (157 now)](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/components-122.jpg) |

| One-Click Theme Try-on & Prototype Flows | Exported 6-Screen Presentation Showcase |
| :---: | :---: |
| ![One-Click Theme Try-on](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/try-style.jpg) | ![Exported 6-Screen Showcase](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/showcase.jpg) |

> Sample designs shown are AI-generated; gallery collage shots are from an earlier release, with current counts noted above.

---

## ⚡ Install & Quick Start

### Install (No Restart Needed)

1. In DSH, open **Plugins → Add plugin**, enter `dsh-design-studio`, and install (or install in one click from the DSH Plugin Market).
2. Click **Enable now** (plugins start disabled by default).
3. Start a new session and switch the preset to **Design Mode**.

- **Requirements**: DSH Desktop or Web on macOS / Windows. Automated **Design Check** uses your installed Chrome or Edge.
- **Updates & Mirrors**: Automatically falls back to domestic npm mirrors when npm is unreachable. Update in-place from DSH 0.2.2+ Plugins page, or install directly from `https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`.

### Three-Step Workflow

1. **Pick a starting point**: Describe your idea in Design Mode, or open **Home → New** / **Library** to pick a template, style, or component and click **Add to chat**.
2. **Compare 3 directions**: The model clarifies key constraints and renders three distinct directions side by side. Click **✓ Use this** on the winner to generate the complete multi-screen set.
3. **Click or sketch to refine**: Click any element, draw markup annotations, edit text/styles live, or try on themes — with full undo/redo (`⌘Z / ⇧⌘Z`) and per-property restore.

---

## ✨ What's New in v2.5

- **End-to-End Token Diet (instant on upgrade, no config change needed)**: All 13 registered tool schemas slimmed by **49.0%** (11,816 → 6,029 chars, cutting per-turn overhead in both Standard and Design modes); `SKILL.md` split into a two-layer progressive loader (**-65.1%**, 19,170 → 6,697 chars, with modular `references/craft.md`, `workflow-extra.md`, `homeassistant.md`); `look_design` now defaults to the selected/focused screen, caps screenshots at 1024px long edge & max 4 shots (2 issue crops); `read_design_changes` summarizes >4KB text and sends metadata only for binaries.
- **Sidebar Drag Auto-Zoom Fixes**: Resolved 3 real bugs when resizing the DSH sidebar divider — `ResizeObserver` detachment across stage render branches, wheel/drag panning permanently locking width-follow, and small viewports capped at 100% in wide sidebars (embedded screens now scale up to 180%, phone/mini-program/email up to 135%, desktop/web & >4 screens stay at 100% with zero flicker).
- **Open Existing Project + React 19 Source Locator**: Added **Open existing project** in both `+` and `More` menus (desktop picker & web path input) with automatic routing for web dev servers, native WeChat Mini Programs (screenshot-rebuild & write-back), Flutter, and embedded HMI projects; `picker.js` now resolves React 19 business source files via `_debugStack` / `_debugOwner` while filtering bundled chunks and preserving React 18 `_debugSource`.
- **Flutter Code Handoff + Home Assistant Dashboards**: `handoff_design` and the Handoff panel now natively support **Flutter (Dart)** (`pubspec.yaml` detection, `ThemeData`/`ColorScheme`/`TextTheme` mapping, offline `--no-web-resources-cdn` Flutter Web & simulator screenshot checks); published **6 Home Assistant dashboard templates** (Wall Hub, Energy & Battery, Mobile Companion, 86-Box Panel, Floorplan, Homelab & NAS Monitor; 6 new templates, 112 in all) plus `references/homeassistant.md`.

> Full 59-release history: [CHANGELOG.md](CHANGELOG.md) or [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases).

---

## 🧩 Core Capabilities

| Area | Highlights |
| :--- | :--- |
| **Canvas & Multi-Direction** | Three-page studio (Home / Library / Mine); live multi-cursor generation; 3-direction comparison & per-screen variants; open or drag-and-drop existing HTML files, existing projects, or live local dev servers with HMR |
| **Library & Assets** | **112** templates (incl. 6 embedded HMI + 6 Home Assistant dashboards), **50** try-on styles, **157** interactive components (App, mini program, web, charts, backgrounds, micro-interactions, embedded HMI), **1,506** monochrome icons (110 offline built-in + Tabler/Phosphor pack), **5** design guidelines, **64** AI placeholder images, **18** free commercial fonts; visual zero-token guidelines editor & one-click community submissions |
| **Editing, Prototyping & Check** | Click/region pick & freehand markup inserted as clean chips (React 18/19, Vue, Svelte source detection); live text/style/page-setting edits with undo/redo; clickable prototypes, per-screen states, `mock.json` reactive mock data & reusable `<c-*>` components; automated checks (overflow, contrast, tap size, notch & WeChat capsule safe areas) |
| **Export, Share & Code Handoff** | Export PNG showcases, PDF, clickable PPTX (up to 1,000 screens), self-contained interactive HTML demos, temporary online links, and mobile QR live preview; convert designs to **React, Vue, Next.js, Flutter, plain HTML, uni-app, native WeChat Mini Program, LVGL (C), or Qt Quick / QML** with pixel-by-pixel visual comparison |

> Full tool reference, keyboard shortcuts, and security model: [Full Features](https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/features.md) · Local dev & tests: [Development Guide](https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/development.md) · Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## ❓ FAQ

<details>
<summary><b>1. Which design targets and code frameworks are supported?</b></summary>

14 targets (plus custom `framed` shells): Web, Mobile App, WeChat Mini Program, Desktop App (macOS/Windows), Tablet, Poster, Slides (PPT), Email, Resume (A4), Forms & Certificates, Data Dashboard (1920×1080), Diagrams & Roadmaps (mind map, technical roadmap, architecture diagram), DSH Plugin UI shells, and Embedded Displays. Code handoff supports **React, Vue, Next.js, Flutter, plain HTML, uni-app, native WeChat Mini Program, LVGL (C), and Qt Quick / QML**.
</details>

<details>
<summary><b>2. Does it work offline or behind restricted networks?</b></summary>

Yes. An offline catalog seed ships inside the package, npm mirrors are used automatically as fallback, and an "Offline library" toggle is available in DSH plugin settings.
</details>

<details>
<summary><b>3. How do I report issues or submit templates/styles?</b></summary>

File bugs or feature requests on [GitHub Issues](https://github.com/OrderG-X/dsh-design-studio/issues/new/choose) (include DSH and plugin versions). To contribute templates or styles, use "Submit to market" from any card in **Mine → Designs** or visit [dsh-design-gallery](https://github.com/OrderG-X/dsh-design-gallery).
</details>

---

## License

MIT © [OrderG-X](https://github.com/OrderG-X)
