<div align="center">

<img src="icon.svg" width="58" alt="">

# DSH Design Studio

**Open-source AI design workbench · DSH + Codex, Claude Code, Grok Build, Antigravity & any MCP agent**<br>Explore three directions from one prompt, restyle existing projects on a live canvas, and compare the built code pixel by pixel.

<p>
<a href="https://orderg-x.github.io/"><img alt="Website" src="https://img.shields.io/badge/Website-orderg--x.github.io-4D6BFE?style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/OrderG-X/dsh-design-studio?label=release&amp;color=4D6BFE&amp;style=flat-square"></a>
<a href="https://www.npmjs.com/package/dsh-design-studio"><img alt="npm" src="https://img.shields.io/npm/v/dsh-design-studio?color=414956&amp;style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/OrderG-X/dsh-design-studio?label=stars&amp;color=414956&amp;style=flat-square"></a>
<a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-414956?style=flat-square"></a>
</p>

[简体中文](README.md) · **English**<br>
[Quick start](#start) · [Apps](#featured) · [Code](#handoff) · [Updates](#updates) · [FAQ](#faq) · [Docs](#docs)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-en-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workflow-en-light.svg">
  <img width="100%" src="docs/assets/workflow-en-light.svg" alt="Describe a project → pick one of three → click, sketch or tune without tokens → check, build and compare pixel by pixel">
</picture>

<table><tr>
<td align="center" width="210"><strong>130</strong><br><sub>Templates</sub></td>
<td align="center" width="210"><strong>54</strong><br><sub>Styles</sub></td>
<td align="center" width="210"><strong>168</strong><br><sub>Components</sub></td>
<td align="center" width="210"><strong>199</strong><br><sub>Museum pieces</sub></td>
</tr></table>

</div>

> [!TIP]
> **3.2 plugs into more of the tools you use** — The canvas opens in the side panel of **Codex**, **Antigravity** and **Grok Build desktop (formerly Cursor)**, and what you ask for on it goes back to the conversation. For terminal tools such as **Claude Code** and **Grok Build TUI** it opens in its own window with no address bar ([how to install ↓](#standalone)). DSH 0.1–0.4 plugin mode remains fully compatible; the legacy 2.x archive stays available at [v2.12.3](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.3).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/hero-sm.jpg">
  <img width="100%" src="assets/demo.gif" alt="A gym app goes from three home screen concepts to an editable set of screens">
</picture>

<details>
<summary><b>See the canvas, six-screen export and gallery screenshots</b></summary>

| Three home screens | Exported showcase |
| :---: | :---: |
| ![Three directions on the canvas](assets/hero-sm.jpg) | ![Six-screen export](assets/showcase.jpg) |
| ![Templates](assets/market/templates-100.jpg) | ![Dashboards, résumés and forms](assets/market/new-kinds.jpg) |
| ![Style cards](assets/market/styles-46.jpg) | ![Components](assets/market/components-122.jpg) |

![Trying on a theme with prototype links](assets/market/try-style.jpg)

</details>

<a id="start"></a>

## Quick start

<a id="standalone"></a>

### Install: send this to your AI

Start a new conversation in Codex, Antigravity, Grok Build or Claude Code, then paste:

```text
Install this plugin for me, then tell me where to click to open it: https://github.com/OrderG-X/dsh-design-studio
```

### Use: open it yourself

| App | Where to click |
| :--- | :--- |
| Codex | **More → Design Studio** in the sidebar. Not there right after installing? Open the **Plugins** page once |
| Antigravity | Side panel of a conversation: **+ → Plugins → Design Studio** (what you ask for on the canvas goes straight to AI). Also in the sidebar |
| Grok Build desktop (formerly Cursor) | Open a project in the **Agents Window**, then **Canvas → Design Studio** in the side panel. In each new project, first tell AI "open Design Studio" |
| Claude Code and other terminal tools | Tell AI to open Design Studio. The canvas gets its own window |

In Codex and Antigravity it opens on your list of designs. Pick one to continue, or start a new one. In Grok Build it opens on the canvas of the current project. Its Agents Window does not tell the plugin which project is open, so in a new project AI has to open it once. After that you can do it yourself. The Antigravity sidebar opens a full page with no conversation next to it: what you ask for there is copied for you, ready to paste into a new conversation. If it does not show up after installing, restart the app once.

<details>
<summary><b>Install steps for the AI</b></summary>

1. Work out which app you are running in and pick its install name: `codex`, `antigravity`, `grok` (Grok Build, formerly Cursor) or `claude`. The table below lists the others. If you are not sure, ask the user. Do not install for every app.
2. Run `node -v`. If Node.js is missing or older than 20, ask the user first, then install Node.js LTS.
3. Run `npx -y dsh-design-studio@latest install <install name>`. There is no need to clone the repository. The command uses the network and writes to the home directory, so request permission if you run in a sandbox.
4. On success the command prints how to open the canvas. Pass that on in the user's language: where to click, and to restart the app if it is not there. Do not paste a `localhost` link.
5. If the command fails, say why. Do not work around it by writing the configuration by hand.

</details>

<details>
<summary><b>Install from a terminal, or for another tool</b></summary>

Runs on macOS, Windows and Linux (x64 and ARM64; Node.js 20+). Verified on Node.js 24 across six native OS/architecture combinations with real npm installation, CLI, browser capture and MCP feedback; Linux screenshot and design checks require a normally installed Chrome or Chromium (official stable Chrome tested on ARM64 without relaxing its sandbox). Data stays isolated in `~/.design-studio/`:

```bash
# Replace codex with: codex / claude / grok / antigravity / vscode / opencode / windsurf / generic
npx -y dsh-design-studio@latest install codex

# Optional: preview changes / install for current repo only / clean uninstall
npx -y dsh-design-studio@latest install codex --dry-run
npx -y dsh-design-studio@latest install codex --scope project
npx -y dsh-design-studio@latest uninstall codex
```

| Tool | Install name | How it connects | Where the canvas opens |
| :--- | :--- | :--- | :--- |
| Codex | `codex` | Native plugin | Side panel |
| Antigravity | `antigravity` | Native plugin | Side panel. Own window for the CLI |
| Grok Build desktop (formerly Cursor) | `grok` or `cursor` | Native plugin | The Agents Window's own canvas panel, no address bar |
| Grok Build TUI | `grok` | Native plugin | Own window |
| Claude Code | `claude` | MCP and skill, or the plugin marketplace | Own window |
| VS Code | `vscode` | MCP, or install the plugin from Git | In the chat |
| OpenCode | `opencode` | MCP and skill | Own window |
| Windsurf and others | `windsurf` / `generic` | MCP | Own window |

The panel in Grok Build desktop is the whole canvas with the real pages: select elements, edit text, tune styles, draw, leave notes, present, check, change the theme, restore versions, export and build as code. When AI changes the design, or the panel needs something new, it restarts for a moment and stays where you were. For a project on a dev server (`localhost`) it shows each page as it looked, to point at, mark up and comment on. To operate such a page, use the separate window. The same goes for designs by others, from the library or a design pack: the panel does not run their scripts. It does run the scripts of your own pages, and Grok Build gives the panel no sandbox between a page and the canvas, so those scripts can reach the canvas. Do not open a project you do not trust in the panel. Use the separate window for it. For the same reason sharing, submitting and running a project start in the separate window. Thumbnails, checks and dev-server pages need Chrome or Edge on this computer.

For Grok Build in the terminal, you can also install straight from this repository:

```bash
grok plugin install OrderG-X/dsh-design-studio --trust
```

That copy uses the `node` on your `PATH`. If Node cannot be found, run `grok plugin uninstall design-studio --confirm`, then `npx -y dsh-design-studio@latest install grok` to save its absolute path.

Everything the DSH plugin has is here too: the library, favorites, design guidelines, phone preview, online links, design packages, submissions and visual diff. Materials are downloaded when they are needed. Set `DESIGN_STUDIO_OFFLINE=1` to stay offline.

The window has no address bar. Open it with `npx -y dsh-design-studio@latest ui`. See the [standalone host guide](skills/ui-design/references/standalone-host.md).

</details>

### DSH users

1. In DSH (0.1–0.4), open **Plugins → Add plugin**. Install `dsh-design-studio` and click **Enable now**.
2. Start a chat in **Design mode** and send the prompt below. In a regular chat, click **Studio** under the input.
3. Compare the three takes and click **Use this take** to build the other screens. Select an element or press `P` to circle it, then add your request to chat and send it.

> Design a neighborhood gym app. Show me three home screens that make today’s classes and my next booking easy to spot.

**Local edits cost 0 tokens.** Adjust **Element style** and click **Save** to write to a local design. **Add to chat** prepares a draft for you to send.

<a id="featured"></a>

## Featured apps · Pure CSS interactions

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/OrderG-X/dsh-design-gallery/main/.github/assets/featured-still.webp">
  <img width="100%" src="https://raw.githubusercontent.com/OrderG-X/dsh-design-gallery/main/.github/assets/featured.webp" alt="Recordings of MochiLang, Cardfolio, Miwen Vinyl and PaceSlip">
</picture>

Search **Library → Templates** by name. Each app has four screens and script-free controls. MochiLang uses animated WebP for the panda’s expressions.

| Template source | What to try |
| :--- | :--- |
| [MochiLang](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__mochi-lingo) | A red panda blinks on the streak screen and grins when you finish a lesson. |
| [Cardfolio](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__cardfolio) | Rearrange 16 printed cards across five layouts, from a wallet to a 3D spiral. |
| [Miwen Vinyl](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__miwen-vinyl) | The tonearm lifts, the record changes and the needle drops again. |
| [PaceSlip](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__paceslip) | A receipt prints in ten ticks. Sign it and tear it off. |

The library also offers **1,506 icons** (110 built in), **18 fonts**, **199 museum pieces** (cut-out objects, textiles and tiles, paintings and prints; CC0, ready to ship) and **64 AI placeholder images**, so a model that cannot draw still has a real centerpiece to work with. Create, edit, duplicate or delete design systems, or extract one from an existing project.

<a id="handoff"></a>

## 14 formats plus custom frames · 9 code targets

**Interfaces** · Web, mobile, WeChat mini programs, tablet, desktop, DSH plugins and embedded displays.<br>**Content and data** · Posters, slides, email, résumés, forms and certificates, dashboards and diagrams. Use `framed` for custom shells.

In **Build as code**, choose the target, folder and screens. The model follows `HANDOFF.md` screen by screen and uses `compare_design` to highlight pixel differences.

| Platform | Targets | How to verify |
| :--- | :--- | :--- |
| Web | React · Vue · Next.js · HTML | Local page or dev server |
| Cross-platform | Flutter | Flutter Web preview |
| Mini programs | uni-app · Native WeChat | Compare H5 for uni-app. Inspect native builds in WeChat DevTools. |
| Embedded | LVGL (C) · Qt Quick / QML | Local renders, simulator or device screenshots |

**Share a design** · Export PNG, PDF, clickable slides, offline HTML or ZIP, or scan a QR code to try the prototype on a phone.

<a id="updates"></a>

## Release notes

| Version | Changes |
| :--- | :--- |
| [v3.3.0](CHANGELOG.md#v330) | The full library and every feature of the DSH plugin in every app. Open it yourself: click Design Studio in Codex or Antigravity, then pick a design or start one. No need to ask AI. In Grok Build, AI opens it once in each project, and you can do it yourself from then on. To install, send your AI the link to this repository. |
| [v3.2.0](CHANGELOG.md#v320) | Native support for Grok Build (desktop, formerly Cursor, and the TUI) and Antigravity: the canvas opens in the tool's side panel, and requests go straight back to the conversation. |
| [v3.1.0](CHANGELOG.md#v310) | Native Codex & Claude plugins, `ui://` MCP App panels with direct two-way messaging, sandboxed static multi-screen + headless Chromium live dev-server mirror, and frameless app window for CLI hosts; zero regression on DSH 0.1–0.4. |
| [v3.0.0](CHANGELOG.md#v300) | Standalone 3.0 GA: local daemon, offline browser canvas, zero-dependency MCP/CLI, one-click setup for Codex, Claude Code, Cursor, OpenCode, VS Code, Windsurf, Antigravity & generic MCP, plus page/fix notes and rich text editing; full DSH 0.1–0.4 compatibility preserved ([#64](https://github.com/OrderG-X/dsh-design-studio/issues/64)). |
| [v2.12.3](CHANGELOG.md#v2123) | Adds DSH 0.4.x support (alongside 0.1–0.3) and adapts Design mode to host capabilities. |
| [v2.12.2](CHANGELOG.md#v2122) | Mixed-size screens preserve each viewport on canvas and during checks ([#58](https://github.com/OrderG-X/dsh-design-studio/issues/58)). |
| [v2.12.0](CHANGELOG.md#v2120) | Restyle existing projects directly: front-end, server-rendered & monorepo detection, sign-in-once login reuse, draggable **Before** diff, and safe dialog inspection blocking write requests. |
| [v2.11.0](CHANGELOG.md#v2110) | Adds 199 public-domain CC0 museum artworks (objects, textiles, art), refreshed 12 offline templates, and bundles all 54 style cards offline. |
| [v2.9.1](CHANGELOG.md#v291) | Full ZH / EN / RU UI support ([#52](https://github.com/OrderG-X/dsh-design-studio/pull/52)) plus `find_components` offline extraction for all 168 components (v2.9.0). |

[Full 91-release history](CHANGELOG.md) · [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases)

## FAQ

<details>
<summary><b>Can I start with an existing project?</b></summary>

Drop local HTML onto the sidebar or use **＋ → Open existing project**. For a running web app, enter the local dev server URL. Send a selection to chat to change the source. Local design edits support undo and version comparison.

</details>

<details>
<summary><b>Can design use my own API or another model?</b></summary>

Yes. In DSH, click **＋ → Model for design** at the top right of Design Studio, turn the switch on and choose a model. Only design chats change, coding chats stay as they are. Add your own API under **Settings › Models** of DSH, which also stores the key. Codex and other tools use their own models. [More details](docs/features.md#model-for-design)

</details>

<details>
<summary><b>How do I update?</b></summary>

- **Standalone 3.0**: macOS, Windows and Linux on x64 and ARM64 (Node.js 20+). Re-run `npx -y dsh-design-studio@latest install <host>` to install or update (isolated in `~/.design-studio/`); run `uninstall <host>` to remove cleanly.
- **DSH Plugin**: DSH 0.1–0.4 desktop and web on macOS and Windows. Update in Plugins on DSH 0.2.2+, or install the [release archive](https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz). Legacy 2.x remains available via `dsh-design-studio@2.12.3` or the [v2.12.3 archive](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.3).

</details>

<details>
<summary><b>Can I capture and check designs without Chrome or Edge?</b></summary>

Set and test a browser path under **More → Headless browser**. If none is available, `look_design` can capture a rendered sidebar preview. Automated checks for overflow, contrast and tap targets still need a browser.

</details>

<details>
<summary><b>Which assets work offline?</b></summary>

The plugin includes 12 templates, all 54 style cards and all 168 components. **Design library offline** keeps cached resources available and only controls asset access.

</details>

<a id="docs"></a>

## Docs and community

[Website](https://orderg-x.github.io/) · [Gallery](https://github.com/OrderG-X/dsh-design-gallery) · [All features](docs/features.md) · [Development](docs/development.md) · [Contributing](CONTRIBUTING.md) · [llms.txt](llms.txt)

[Submit a design](https://github.com/OrderG-X/dsh-design-gallery#submit) · [Report an issue](https://github.com/OrderG-X/dsh-design-studio/issues/new/choose) · [MIT](LICENSE) © [OrderG-X](https://github.com/OrderG-X) · [Third-party notices](THIRD_PARTY_NOTICES.md)
