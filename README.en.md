<div align="center">

<img src="icon.svg" width="58" alt="">

# DSH Design Studio

**Open-source AI design workbench · DSH + Codex, Claude Code, Cursor & any MCP agent**<br>Explore three directions from one prompt, restyle existing projects on a live canvas, and compare the built code pixel by pixel.

<p>
<a href="https://orderg-x.github.io/"><img alt="Website" src="https://img.shields.io/badge/Website-orderg--x.github.io-4D6BFE?style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/OrderG-X/dsh-design-studio?label=DSH%20stable&amp;color=4D6BFE&amp;style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0-beta.1"><img alt="Standalone 3.0 Beta" src="https://img.shields.io/badge/3.0%20Beta-v3.0.0--beta.1-EC5B1E?style=flat-square"></a>
<a href="https://www.npmjs.com/package/dsh-design-studio"><img alt="npm" src="https://img.shields.io/npm/v/dsh-design-studio?color=414956&amp;style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/OrderG-X/dsh-design-studio?label=stars&amp;color=414956&amp;style=flat-square"></a>
<a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-414956?style=flat-square"></a>
</p>

[简体中文](README.md) · **English**<br>
[Standalone 3.0 Beta](#standalone) · [Quick start](#start) · [Apps](#featured) · [Code](#handoff) · [Updates](#updates) · [FAQ](#faq) · [Docs](#docs)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-en-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workflow-en-light.svg">
  <img width="100%" src="docs/assets/workflow-en-light.svg" alt="Describe a project → pick one of three → click, sketch or tune without tokens → check, build and compare pixel by pixel">
</picture>

<table><tr>
<td align="center" width="210"><strong>130</strong><br><sub>Templates</sub></td>
<td align="center" width="210"><strong>54</strong><br><sub>Styles</sub></td>
<td align="center" width="210"><strong>14</strong><br><sub>Systems</sub></td>
<td align="center" width="210"><strong>168</strong><br><sub>Components</sub></td>
</tr></table>

</div>

> [!TIP]
> **No DSH required · Standalone 3.0 Beta (`v3.0.0-beta.1`) is out** — Works with **Codex, Claude Code, Cursor, OpenCode, VS Code, Windsurf, Antigravity & any MCP agent**. Run `npx -y dsh-design-studio@next install codex` ([All hosts ↓](#standalone) · [Pre-release](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0-beta.1)). DSH stable `2.12.3` (`@latest`) stays untouched.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/hero-sm.jpg">
  <img width="100%" src="assets/demo.gif" alt="A gym app goes from three home screen concepts to an editable set of screens">
</picture>

Recorded in DSH with a scripted replay of AI-generated screens.

<details>
<summary><b>See the canvas, six-screen export and gallery screenshots</b></summary>

| Three home screens | Exported showcase |
| :---: | :---: |
| ![Three directions on the canvas](assets/hero-sm.jpg) | ![Six-screen export](assets/showcase.jpg) |
| ![Templates](assets/market/templates-100.jpg) | ![Dashboards, résumés and forms](assets/market/new-kinds.jpg) |
| ![Style cards](assets/market/styles-46.jpg) | ![Components](assets/market/components-122.jpg) |

![Trying on a theme with prototype links](assets/market/try-style.jpg)

Gallery screenshots show an earlier release. Current totals appear above.

</details>

<a id="start"></a>

## Quick start

<a id="standalone"></a>

### Option 1: Standalone 3.0 Beta (no DSH required, any MCP agent)

Works on macOS and Windows (Node.js 20+). Data stays isolated in `~/.design-studio/` without touching DSH 2.x:

```bash
# Replace codex with: claude / codex / cursor / opencode / vscode / windsurf / antigravity / generic
npx -y dsh-design-studio@next install codex

# Optional: preview changes / install for current repo only / clean uninstall
npx -y dsh-design-studio@next install codex --dry-run
npx -y dsh-design-studio@next install codex --scope project
npx -y dsh-design-studio@next uninstall codex
```

Ask your agent to open the canvas (or run `design-studio ui`) and open the local URL in your sidebar preview or browser. See the [standalone host guide](skills/ui-design/references/standalone-host.md).

### Option 2: DSH Plugin (v2.12.3 Stable)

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
| [v3.0.0-beta.1](CHANGELOG.md#v300-beta1) | Standalone 3.0 Beta (npm `@next`): local daemon, offline browser canvas, MCP/CLI, and one-click install for Claude Code, Codex, Cursor, OpenCode, VS Code, Windsurf, and Antigravity; DSH `2.12.3` (`latest`) stays untouched ([#64](https://github.com/OrderG-X/dsh-design-studio/issues/64)). |
| [v2.12.3](CHANGELOG.md#v2123) | Adds DSH 0.4.x support and adapts the design preset to the host, preserving 0.3 behavior. Verified on 0.4.0-alpha.1 and two 0.3 release candidates. |
| [v2.12.2](CHANGELOG.md#v2122) | Mixed-size design screens preserve each viewport on canvas and during checks; sibling previews or directory devices no longer override defaults. Explicit responsive checks and legacy fallback remain. |
| [v2.12.0](CHANGELOG.md#v2120) | Restyle the project you already have: **Edit this project** on the home page, screenshots and checks behind a login after signing in once, a draggable **Before** comparison, and dialogs opened before capture without touching anything that changes data. |
| [v2.11.0](CHANGELOG.md#v2110) | Adds 199 public-domain museum pieces (objects, textiles, art; CC0). Pass `kind` to `find_photos` to use one as the centerpiece. The offline templates are now recent remakes, all 54 style cards ship with the plugin, and every style sample was reshot. |
| [v2.10.2](CHANGELOG.md#v2102) | When Design Studio is popped out into a floating window, the bottom-right corner can be dragged to resize it from the home page and library too ([#55](https://github.com/OrderG-X/dsh-design-studio/issues/55), thanks [@MikeTang-1997](https://github.com/MikeTang-1997)). |
| [v2.10.1](CHANGELOG.md#v2101) | The library, **Mine** and canvas no longer fail with HTTP 404 when DSH is opened under a reverse-proxy path prefix ([#53](https://github.com/OrderG-X/dsh-design-studio/issues/53), thanks [@zhong5829](https://github.com/zhong5829)). |
| [v2.10.0](CHANGELOG.md#v2100) | Redesigned empty home with a layered-paper illustration and one primary **New** button, plus a cooler light chrome. Fixes the disabled **Add to chat** button when New design is reopened right away, and clipped Exit, names and tabs in narrow panels. |
| [v2.9.1](CHANGELOG.md#v291) | Full Russian (`ru`) interface support (1,951 UI keys, 8 `locale/**/ru.json` manifests, Russian chip/history parsing, [#52](https://github.com/OrderG-X/dsh-design-studio/pull/52), thanks [@maxadrom](https://github.com/maxadrom)), with clean English fallback for non-Chinese locales. |
| [v2.9.0](CHANGELOG.md#v290) | Strong-model one-shot craft upgrade (neutral starter tokens, `techniques.md`, calibrated lint), new `find_components` tool for the 168 built-in components + component design guide, cleaner style matching, and flagship showcase refresh. |
| [v2.8.13](CHANGELOG.md#v2813) | Detect third-party host CSP (`frame-src`) blocks on local `127.0.0.1` preview frames immediately with an **Open in browser** fallback ([#50](https://github.com/OrderG-X/dsh-design-studio/issues/50)); timeout cards also offer browser open. |
| [v2.8.12](CHANGELOG.md#v2812) | A stalled local preview now shows a first-frame timeout with a Retry action instead of an endless skeleton. |
| [v2.8.11](CHANGELOG.md#v2811) | Support DSH 0.3.x from 0.3.0-rc.1 while retaining previous 0.1 and 0.2 support. |
| [v2.8.10](CHANGELOG.md#v2810) | Fix blank 403 component previews on DSH Desktop ([#48](https://github.com/OrderG-X/dsh-design-studio/pull/48), thanks [@moao96](https://github.com/moao96)), and lock strict `CSP sandbox` isolation in unit and E2E checks. |
| [v2.8.9](CHANGELOG.md#v289) | Hover for **60 ms** to start loading a live preview locally. Cards in the same batch share a download. The three screens skip full layout measurement. |
| [v2.8.8](CHANGELOG.md#v288) | Supports **DSH 0.3.0-rc.1**. Preserves unreadable work indexes and rolls back failed imports. |
| [v2.8.7](CHANGELOG.md#v287) | New regular chats start with the 13 tools and skill off. Turn on **Enable Design Studio in new chats** in Plugins. Design mode stays on. |
| [v2.8.6](CHANGELOG.md#v286) | Protects snapshots, targets inline edits precisely, checks ZIP screen counts and keeps screenshots visible during remote preview. |

[v2.8.0](CHANGELOG.md#v280) added browser configuration, sidebar capture fallback, a 60 fps cap on continuous drawing and static `lint-design` checks for external links and placeholders.

[Full 86-release history](CHANGELOG.md) · [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases)

## FAQ

<details>
<summary><b>Can I start with an existing project?</b></summary>

Drop local HTML onto the sidebar or use **＋ → Open existing project**. For a running web app, enter the local dev server URL. Send a selection to chat to change the source. Local design edits support undo and version comparison.

</details>

<details>
<summary><b>How do I update?</b></summary>

Use DSH Desktop or Web on macOS or Windows. Update in Plugins on DSH 0.2.2 or later. Installing the [release archive](https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz) requires manual updates.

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
