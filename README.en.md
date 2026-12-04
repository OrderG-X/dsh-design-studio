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
| **106** (incl. embedded) | **50** (incl. HMI) | **132** (incl. HMI) | **1,506** (110 offline built-in) |

---

## 🎬 Visual Preview

![Demo: one sentence → three directions → pick one for the full set → click to edit](assets/demo.gif)

| 100 Templates Library (12 Categories) | v2.2 New Kinds: Dashboard · Resume · Forms & Certs |
| :---: | :---: |
| ![100 Templates Library](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/templates-100.jpg) | ![Dashboard, Resume, Forms & Certificates](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/new-kinds.jpg) |

| 46-Card Style Wall (Light & Dark · Try-on) | 122 Live Interactive Components |
| :---: | :---: |
| ![46-Card Style Wall](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/styles-46.jpg) | ![122 Interactive Components](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/components-122.jpg) |

| One-Click Theme Try-on & Prototype Flows | Exported 6-Screen Presentation Showcase |
| :---: | :---: |
| ![One-Click Theme Try-on](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/try-style.jpg) | ![Exported 6-Screen Showcase](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/showcase.jpg) |

> Sample designs shown are AI-generated.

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

## ✨ What's New in v2.4

- **Built-in Monochrome Icon Library (`find_icons` / `use_icons`, zero UI bloat)**: Ships **1,506** curated Tabler & Phosphor monochrome SVG icons (110 uniform-stroke Tabler icons baked in at 47 KB for instant offline use; 1,396 extended icons fetched on demand via `dsh-design-icons` with SHA-256 verification). Merges cleanly into `icons.svg` for `<use>` across all targets and exports natively to LVGL A8 C arrays and QML PNGs.
- **Authentic Embedded HMI Styles & Craft**: Keeps the 2.0 shell and 20 built-in style wall cards intact while adding **5** LVGL-safe embedded HMI styles (Industrial Steel, Smart Panel Matte, Clinical Monitor, Appliance Graphite, High-Contrast OLED), replacing the mismatched light web SaaS default and upgrading `references/embedded.md` with 5 hardware screen layout archetypes.
- **10 Live Embedded HMI Components (122 → 132)**: Added the **Embedded / HMI** filter to **Library → Components** with 10 LVGL-faithful interactive widgets (Arc Gauge, Status Bar, Alarm Banner, Rotary Focus, Industrial Numpad, Thermostat Ring, Stepper Param, Tank Level, Waveform Scope, Rocker Switch).
- **First Embedded Gallery Pack**: Published **4** HMI style cards and **6** multi-screen embedded templates (CNC 800×480, Smart Thermostat 480×480, Patient Monitor 1024×600, EV Charger 800×480, Espresso Bar 480×272, Handheld OLED Meter 240×240) to the shared gallery.

---

## 🧩 Core Capabilities

| Area | Highlights |
| :--- | :--- |
| **Canvas & Multi-Direction** | Three-page studio (Home / Library / Mine); live multi-cursor generation; 3-direction comparison & per-screen variants; open or drag-and-drop existing HTML files or live local dev servers with HMR |
| **Library & Assets** | **106** templates (incl. 6 embedded HMI), **50** try-on styles, **132** interactive components (App, mini program, web, charts, embedded HMI), **1,506** monochrome icons (110 offline built-in + Tabler/Phosphor pack), **5** design guidelines, **64** AI placeholder images, **18** free commercial fonts; visual zero-token guidelines editor & one-click community submissions |
| **Editing, Prototyping & Check** | Click/region pick & freehand markup inserted as clean chips; live text/style/page-setting edits with undo/redo; clickable prototypes, per-screen states, `mock.json` reactive mock data & reusable `<c-*>` components; automated checks (overflow, contrast, tap size, notch & WeChat capsule safe areas) |
| **Export, Share & Code Handoff** | Export PNG showcases, PDF, clickable PPTX (up to 1,000 screens), self-contained interactive HTML demos, temporary online links, and mobile QR live preview; convert designs to **React, Vue, Next.js, plain HTML, uni-app, native WeChat Mini Program, LVGL (C), or Qt Quick / QML** with pixel-by-pixel visual comparison |

> Full tool reference, keyboard shortcuts, and security model: [Full Features](https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/features.md) · Local dev & tests: [Development Guide](https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/development.md) · Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## ❓ FAQ

<details>
<summary><b>1. Which design targets and code frameworks are supported?</b></summary>

14 targets: Web, Mobile App, WeChat Mini Program, Desktop App (macOS/Windows), Tablet, Poster, Slides (PPT), Email, Resume (A4), Forms & Certificates, Data Dashboard (1920×1080), Diagrams & Roadmaps (mind map, technical roadmap, architecture diagram), DSH Plugin UI shells, and Embedded Displays. Code handoff supports **React, Vue, Next.js, plain HTML, uni-app, native WeChat Mini Program, LVGL (C), and Qt Quick / QML**.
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
