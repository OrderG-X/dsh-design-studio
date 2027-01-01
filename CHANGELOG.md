# 更新日志 / Changelog

本文件汇总 `dsh-design-studio` 从 `v0.3.0`（2026-10-19）到 `v3.3.0`（2027-01-01）的全部 **91** 个版本更新记录（含预发布版），内容同步自 [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases)。

Full release history for `dsh-design-studio` (**91** releases from `v0.3.0` to `v3.3.0`), synced from [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases).

- **v3.x 系列**（6 版）：跳至 [v3.3.0](#v330)
- **v2.x 系列**（35 版）：跳至 [v2.12.3](#v2123)
- **v1.x 系列**（9 版）：跳至 [v1.5.0](#v150)
- **v0.x 系列**（41 版）：跳至 [v0.29.0](#v0290)

---

<a id="v330"></a>
## [v3.3.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.3.0) (2027-01-01)

**素材库回来了，自己点开设计台，把链接发给 AI 就能装 / The full library everywhere, open it yourself, install by sending AI a link**

- **Codex、Antigravity、Grok Build 和独立窗口里，功能和 DSH 一样全**：素材库的模板、组件和设计规范都能用，模板点开就是能操作的真页面。收藏、字体下载、从网站提取规范、外壳库、手机预览、在线链接、导出和导入设计包、投稿、还原度对比也都有。之前这些软件里只有「风格」一栏。Grok Build 的面板里，开始分享、投稿、还原度对比、运行工程和改浏览器路径会另开独立窗口。
- **AI 也拿得到素材**：多了找照片、图标、组件、字体、配色，提取规范，转代码和对比的 10 个工具。你设的默认设计规范，AI 开始设计前就会知道。
- **自己点开**：Codex 侧栏「更多」、Antigravity 对话右侧面板的「+ → 插件」和侧栏、Grok Build 桌面版 Agent 窗口的 Canvas 里都有 Design Studio，不用每次让 AI 打开。在 Codex 和 Antigravity 里，点开是你的设计列表，选一个接着改，或者新建。在 Grok Build 里，点开是当前项目的画布；每个新项目要先让 AI 打开一次，因为它的 Agent 窗口不告诉插件打开的是哪个项目。
- **把仓库链接发给 AI 就能装**：说明里有给 AI 看的步骤，装完会告诉你点哪里打开。电脑上只有 Codex 桌面版、没装命令行，也能装（macOS）。
- **做设计可以用自己的 API（DSH）**：点「＋ → 设计专用模型」，打开开关选一个模型，做设计的对话就优先用它，写代码的对话不变。默认关。密钥在 DSH 的「设置 › 模型」里填，由 DSH 保存（[#68](https://github.com/OrderG-X/dsh-design-studio/issues/68)）。
- **设计列表自己更新**：别处新做了一个，开着的列表里会自动出现。
- **旁边没有对话时也能提要求**：从 Antigravity 侧栏打开整页时，要求会自动复制好，到新对话里粘贴发送，AI 就会接着改。
- **Codex 的输入条不再盖住画布底部的工具栏**。
- **右边开着便签时，「版本」按钮不再被工具栏压住**，便签标题也不再折成两行。
- **Grok Build 面板刷新更快**：AI 改完设计后，黑屏时间缩短约四成。脚本里加载的本地图片现在会显示。
- **Grok Build 的 Agent 窗口里，面板放久了再点开照样能用**：后台会自己醒过来。插件更新后，旧面板点开会换成新版。
- **Grok Build 面板放大后，底部的输入框和工具栏不再和 Grok 自己的输入框叠在一起**。
- **快速预览模板时点「素材库」，会回到列表**，以前点了没反应。
- **新旧两版同时开着时不再互相关掉后台**。
- **软件开着时更新插件，设计台不再打不开**：旧进程会改用新装的那一版。找不到新版时，会提示重启软件。
- **从 Codex 菜单点开时，不再一直提示「会话票据已失效」**。插件更新后再点开，也能从当前设计退回「所有设计」。
- **后台重启后，画布里的图片和字体能接着加载**。
- 修复 macOS 上偶尔读不到刚写完的文件。

- **Codex, Antigravity, Grok Build and the separate window have every feature of the DSH plugin**: templates, components and design guidelines are in the library, and a template opens as a working page. Favorites, font downloads, extracting guidelines from a site, shells, phone preview, online links, design packages, submissions and visual diff are there too. Before, only Styles was. In the Grok Build panel, sharing, submissions, visual diff, running a project and the browser path open in a separate window.
- **AI gets the materials as well**: 10 more tools find photos, icons, components, fonts and colors, extract guidelines, hand off code and compare it. AI knows your default design guidelines before it starts.
- **Open it yourself**: Design Studio is under More in the Codex sidebar, under + → Plugins in the side panel of an Antigravity conversation and in its sidebar, and under Canvas in the Agents Window of Grok Build desktop. You no longer have to ask AI every time. In Codex and Antigravity it opens on your designs, to continue one or start a new one. In Grok Build it opens on the canvas of the current project. There, AI has to open it once in each new project, because the Agents Window does not tell the plugin which project is open.
- **Install by sending AI the link to this repository**: the README has steps for the AI, and the installer says where to click afterwards. On macOS the Codex app alone is enough, without its command line.
- **Design can run on your own API (DSH)**: click + → Model for design, turn the switch on and choose a model. Design chats use it first, coding chats stay as they are. Off by default. The key goes into Settings › Models of DSH, which stores it ([#68](https://github.com/OrderG-X/dsh-design-studio/issues/68)).
- **The list of designs updates itself**: a design made elsewhere shows up in a list which is already open.
- **Ask for changes with no conversation next to the canvas**: on the full page from the Antigravity sidebar, your request is copied for you. Paste it into a new conversation and AI takes over.
- **The input bar in Codex no longer covers the toolbar at the bottom of the canvas**.
- **With notes open on the right, the toolbar no longer covers the Versions button**, and note titles stay on one line.
- **Faster refresh in the Grok Build panel**: the blank moment after AI changes a design is about 40% shorter. Local images loaded by a script now show up.
- **In the Agents Window of Grok Build, a panel left alone for a while still works**: it wakes the background service. After an update, an old panel is replaced when you open it.
- **With the Grok Build panel enlarged, the message box and toolbar at the bottom no longer overlap Grok's own message box**.
- **Library now leads back to the list while a template is open in the quick preview**. Before, nothing happened.
- **Two versions running side by side no longer shut down each other's background service**.
- **Updating the plugin while an app is open no longer leaves Design Studio unable to open**: the old process goes on with the version just installed. If there is none, it asks you to restart the app.
- **Opening from the menu of Codex no longer keeps saying that the session has expired**. After an update of the plugin you can still go back from the design to all designs.
- **Images and fonts on a canvas keep loading after the background service restarts**.
- Fixed a file which had just been written being unreadable now and then on macOS.

<a id="v320"></a>
## [v3.2.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.2.0) (2026-12-31)

**原生接入 Grok Build 与 Antigravity / Native support for Grok Build and Antigravity**

- **Grok Build 桌面版（原 Cursor）**：装成原生插件，完整画布开在 Agent 窗口自己的面板里，没有地址栏，由 AI 自动打开。页面是真的，点选、改字、调样式、画笔、便签、演示、检查、主题、版本、导出、转成代码都能用，发出的要求会叫醒当前对话。AI 改完设计时面板会重开一下，停在原来的地方。开发服务器的页面、从素材库或设计包装进来的别人的设计，在面板里是静态的，要操作用独立窗口。支持 Agent 窗口，编辑器（IDE）窗口不在支持范围。
- **Grok Build 终端版**：`install grok` 或 `grok plugin install OrderG-X/dsh-design-studio --trust`。修复 3.1.0 直接从仓库装时显示成功、实际没有任何工具的问题。
- **Antigravity**：装成原生插件，画布开在侧边面板，再次打开会回到同一个标签页。
- **点选后直接改**：点中元素再按「改字」或「样式」，马上就能改，不用再点一次（2.8.2 起的问题）。
- **独立窗口按钮**：只能把画布嵌在对话里的工具，画布顶上多一个「独立窗口打开」。
- **画布不怕插件重启**：插件进程被工具重启后，留在屏幕上的画布会自己接回原来的对话，不用关掉重开（适用于会报对话编号的工具，如 Codex、Antigravity）。升级版本后，让 AI 重新打开一次画布才会换成新界面，从 3.1 升上来的必须重新打开。
- **安装更干净**：升级为插件时清掉旧的 MCP 条目，避免同一套工具出现两份。手动改过的内容保留并说明。OpenCode 现在会一并装上设计技能。

- **Grok Build desktop (formerly Cursor)**: installs as a native plugin. The agent opens the whole canvas in the Agents Window's own panel, with no address bar. The pages are real: select, edit text, tune styles, draw, leave notes, present, check, change the theme, restore versions, export and build as code. What you send wakes the current conversation. When AI changes the design the panel restarts for a moment and stays where you were. Dev-server pages and designs by others, from the library or a design pack, are static there. Use the separate window to operate them. The Agents Window is supported, the editor (IDE) window is not.
- **Grok Build TUI**: run `install grok` or `grok plugin install OrderG-X/dsh-design-studio --trust`. Fixes 3.1.0 reporting a successful install from the repository while providing no tools.
- **Antigravity**: installs as a native plugin with the canvas in the side panel. Opening it again returns to the same tab.
- **Edit what you selected**: "Edit text" and "Style" now act on the selected element at once, without a second click (broken since 2.8.2).
- **Separate window button**: hosts which only embed the canvas in the chat now show "Open in a window" above it.
- **Canvases survive a plugin restart**: when the host restarts the plugin process, a canvas left on screen reconnects to its own conversation. This needs a host that names the conversation, such as Codex or Antigravity. After an upgrade, ask AI to open the canvas again to get the new interface. Coming from 3.1, this is required.
- **Cleaner installs**: moving to the plugin removes the old MCP entry, so no tool appears twice. Anything you edited is kept and reported. OpenCode now gets the design skill as well.

<a id="v310"></a>
## [v3.1.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.1.0) (2026-12-30)

**原生插件与通用 MCP Apps 面板：零 `localhost` 地址栏，直嵌 Codex 原生右侧栏与双向直发 / Native Codex & Claude plugins, MCP Apps (`ui://`) panels, dev-server live mirror, and frameless app window**

- **Codex / Claude 原生插件清单**：仓库内置 `.agents/plugins/marketplace.json`、`.codex-plugin/`、`.claude-plugin/`、`plugin.json` 与 `plugin-skills/ui-design/SKILL.md`，支持 `codex plugin marketplace add` 直接安装与 `install codex` 从 3.0.0 自动迁移去重。
- **原生右侧面板 + 双向直发（零 `localhost` 地址栏）**：实现 MCP Apps（`ui://design-studio/canvas`）单文件自包含外壳与 OpenAI MCP Extensions（`thread` / `global` 入口、`ui/message` 双向直发与草稿注入、`ui/update-model-context` 实时选区上下文、`openai/files/open`）；新增 `open_studio` 工具防重复开标签页，控制流全走仅 App 可见的 `studio_read` / `studio_write`（控制台零 CORS），并引入单通道投递账本防双重消费。
- **静态多屏与开发服务器全真兼容**：`bundle.js` 新增 `mcp-app` 模式搭配严格隔离沙箱 `srcdoc` 与独立只读素材网关（`Origin: null` + 256 位能力码）；新增无头 Chromium CDP 实时镜像引擎（`live-view.js`），让 Vite / Next.js 等本地开发服务器在原生面板里完整保留 SPA 路由、Cookie 登录、HMR 与中文输入。
- **纯终端宿主无地址栏独立窗口**：删去 MCP 回复里的本地链接噪音；不支持 `ui://` 面板的终端宿主通过 `design-studio ui` 自动拉起无地址栏 Chromium `--app=` 独立窗口（票据走 `0600` 一次性跳转文件，绝不入命令行参数）。DSH 0.1–0.4 原生插件与 `v2.12.3` 归档保持 100% 兼容。

- **Native Codex & Claude plugin manifests**: Ships `.agents/plugins/marketplace.json`, `.codex-plugin/`, `.claude-plugin/`, `plugin.json`, and `plugin-skills/ui-design/SKILL.md` for native marketplace installation and seamless migration from 3.0.0.
- **Native right-hand panels & direct messaging (no `localhost` address bar)**: Implements the self-contained `ui://design-studio/canvas` MCP App and OpenAI MCP Extensions (`thread`/`global` entrypoints, `ui/message` direct send & draft insertion, `ui/update-model-context`, `openai/files/open`), with `open_studio` preventing duplicate tabs, app-only `studio_read`/`studio_write` keeping zero CORS on the console, and a single-channel delivery ledger preventing double delivery.
- **Static multi-screen & real dev-server live mirror**: Adds `bundle.js` `mcp-app` mode for sandboxed `srcdoc` screens plus a read-only capability-token asset gateway, alongside `live-view.js` headless Chromium CDP live mirroring for real dev servers (preserving SPA routing, cookies, HMR, and IME input).
- **Frameless standalone app window for CLI hosts**: Removes raw `localhost` URLs from MCP replies and opens a frameless Chromium `--app=` window via a `0600` one-time handoff file (never exposing tickets in process arguments). DSH 0.1–0.4 plugin mode and the `v2.12.3` archive remain 100% intact.

<a id="v300"></a>
## [v3.0.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0) (2026-12-30)

**独立版 3.0 正式发布：支持 Codex / Claude Code / Cursor 等全主流 Agent，并完整兼容 DSH / Standalone 3.0 GA for Codex, Claude Code, Cursor & any MCP agent, fully compatible with DSH**

- **脱离 DSH 独立运行**：一行命令 `npx -y dsh-design-studio install codex`（同样支持 `claude`、`cursor`、`opencode`、`vscode`、`windsurf`、`antigravity`、`generic`）即可自动配置零依赖 MCP stdio 服务与 `ui-design` 技能；离线浏览器画布专为 420px+ 右侧预览栏优化，数据独立存于 `~/.design-studio/`。
- **画布反馈回流与并发稳固**：完整包含本地单实例守护进程、9 个核心独立工具、持久化 Outbox 回流队列、跨目标草稿隔离、刷新恢复、幂等重试、固定 8 端口预览池、Windows 并发文件锁修复与画布「停下」解锁；在 macOS / Windows / Linux（x64 & ARM64，Node.js 24）六平台通过全量实测。
- **页面便签与修复流转**：合入页面便签、待修便签与富文本内联编辑能力（#62 / #63），支持多端并发合并与便签版本指纹校验防误标。
- **DSH 插件无缝升级与老版保留**：同一包完整保留 DSH 0.1–0.4 插件模式（14 个工具、全部素材库、导出与分享）；需保留纯 2.x 版本的用户仍可永久通过 `dsh-design-studio@2.12.3` 或 GitHub Releases `v2.12.3` 获取。（#64）

- **Standalone mode GA (no DSH required)**: Run `npx -y dsh-design-studio install codex` (also supports `claude`, `cursor`, `opencode`, `vscode`, `windsurf`, `antigravity`, and `generic`) to install the zero-dependency MCP stdio server and bundled `ui-design` skill. The offline browser canvas is tuned for 420px+ right-hand preview panes with isolated storage under `~/.design-studio/`.
- **Durable canvas feedback loop & hardening**: Ships the single-instance local daemon, 9 core standalone tools, durable Outbox feedback queue, per-target draft isolation, reload recovery, idempotent retries, fixed 8-port preview pool, Windows concurrent file-lock fixes, and canvas Stop unlock—verified across macOS, Windows, and Ubuntu Linux (x64 & ARM64, Node.js 24).
- **Page notes, fix notes & rich text editing**: Includes page/fix sticky notes and inline rich text editing (#62 / #63) with concurrent reconciliation and note revision fingerprints.
- **Seamless DSH compatibility & 2.x archive**: Keeps the full DSH 0.1–0.4 plugin (all 14 tools, libraries, exports, and sharing) in the same package; users needing the legacy 2.x line can always install `dsh-design-studio@2.12.3` or download the `v2.12.3` GitHub Release. (#64)

<a id="v300-beta2"></a>
## [v3.0.0-beta.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0-beta.2) (2026-12-29)

**独立版多平台兼容与可靠性修复 / Standalone multi-platform compatibility and reliability**

- **Windows 并发冷启动**：对 NTFS 文件锁及原子写入的暂时性 EPERM、EACCES、EBUSY 做有界重试，保留真正的权限错误；减少多进程争抢启动锁时失败。
- **草稿归属**：独立版等待首份真实会话状态后再展示浮动输入框，防止加载期间把未发送草稿写入临时的空目标键；保持正常首页、跨设计草稿隔离及 DSH 界面行为。
- **六平台实测**：macOS、Windows、Ubuntu Linux 的 x64/ARM64（Node.js 24），实际 npm 安装与 CLI/MCP 合成客户端运行、浏览器预览截图、画布落盘编辑、反馈去重、改动回执与任务结束；独立回归 128 项逐平台通过。Linux 需正常安装 Chrome/Chromium（ARM64 验证使用官方稳定版 Chrome）。不代表七种正式外部 Agent 客户端已逐一实联。
- **双轨并存**：仍通过 npm `next` 与 GitHub Pre-release 分发；DSH `latest` 保持 2.12.3。

- **Cold-start locking on Windows**: Bounded retries cover transient NTFS EPERM, EACCES and EBUSY errors in file locks and atomic writes while preserving real permission failures.
- **Draft ownership**: Wait for an authoritative session state before displaying the standalone composer so a draft cannot be stored under a temporary empty target key during canvas startup. Preserve confirmed home views, target isolation and DSH UI behavior.
- **Six-platform validation**: Native x64 and ARM64 runners for macOS, Windows and Ubuntu Linux (Node.js 24), real npm installation, CLI, a synthetic MCP client, browser capture, saved edits, deduplicated feedback, change acknowledgments and task completion. All 128 standalone regressions passed per platform. Linux requires a normally installed Chrome/Chromium (official stable Chrome tested on ARM64). The seven external agent applications have not each been connected live.
- **Dual-track release**: Distributed with npm `next` and GitHub Pre-release; DSH `latest` remains 2.12.3.

<a id="v300-beta1"></a>
## [v3.0.0-beta.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0-beta.1) (2026-12-28)

**独立版 3.0 Beta：脱离 DSH，接入全主流 Agent 与右侧预览栏 / Standalone 3.0 Beta for any MCP/CLI agent**

- **独立运行与右侧预览**：新增本地单实例守护进程、离线浏览器画布壳与 `design-studio` CLI / 零依赖 MCP stdio 桥接；画布作为本机 Web 应用适配 420px+ 窄栏，可直接打开在 Codex、Claude Code、Cursor、VS Code、T3 Code 等右侧预览栏或普通浏览器中。
- **七大宿主一键接入**：`design-studio install <host>` / `uninstall` / `doctor` 原生支持 `claude`、`codex`、`cursor`、`opencode`、`vscode`、`windsurf`、`antigravity` 及 `generic`，一键写入 MCP 配置并部署内置 `ui-design` 技能，支持 `--dry-run` 预演。
- **画布回流闭环**：独立版开放 9 个核心设计/检视工具与持久化 Outbox 队列；在画布上点选元素、画笔标注、写便签或在浮窗发反馈后，Agent 可通过 `wait_for_feedback` / `ack_feedback` 领取处理，支持跨目标隔离、刷新恢复、幂等重试、任务空闲自动解锁及画布「停下」解锁。
- **安全与数据隔离**：独立版数据存于 `~/.design-studio/`（仅与 DSH 共享项目级写锁）；采用本机一次性票据鉴权、严格工作区路径校验、固定 8 端口预览池（含实时观看保护与 WebSocket 令牌隔离）和按工作区+端口固定的预览登录 Cookie 管理。
- **双轨并存**：本预发布版通过 npm `next` 标签与 GitHub Pre-release 分发，现有 DSH `2.12.3`（`latest`）保持原样不受影响。（#64）

- **Standalone mode & sidebar preview**: Adds a single-instance local daemon, an offline browser canvas shell, the `design-studio` CLI, and a zero-dependency MCP stdio server. The canvas runs as a local web app tuned for 420px+ narrow sidebars in Codex, Claude Code, Cursor, VS Code, T3 Code, or any browser.
- **One-click setup for 7 hosts**: `design-studio install <host>` / `uninstall` / `doctor` configures MCP and installs the bundled `ui-design` skill for `claude`, `codex`, `cursor`, `opencode`, `vscode`, `windsurf`, `antigravity`, and `generic`, with `--dry-run` preview support.
- **Canvas feedback loop**: Exposes 9 core standalone design/inspection tools plus a durable per-session Outbox queue. Element picks, brush markups, fix notes, and chat feedback flow back to the agent via `wait_for_feedback` and `ack_feedback`, with per-target draft isolation, reload recovery, idempotent retries, idle task unlock, and a canvas Stop button.
- **Security & isolation**: Stores standalone data under `~/.design-studio/` (sharing only project-level locks with DSH), with one-time ticket auth, workspace path confinement, a fixed 8-port preview pool (active viewer protection and WebSocket token isolation), and deterministic workspace+port preview login cookies.
- **Dual-track release**: Published under npm `next` and GitHub Pre-release so DSH `2.12.3` (`latest`) stays untouched. (#64)

<a id="v2123"></a>
## [v2.12.3](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.3) (2026-12-24)

**适配 DSH 0.4.x / DSH 0.4.x compatibility**

- **兼容声明**：保留原有 0.1、0.2、0.3 支持，增加 0.4.x（含测试版与补丁版本）；不将 0.5 列入支持范围。正常安装无需授予版本豁免。
- **设计模式**：适配 0.4 的原生子代理工具分组，按宿主实际提供的能力处理旧 workflow 工具和进度更新；保留 0.3 原有模式与显式停用状态。
- **回归**：在 DSH 0.4.0-alpha.1、0.3.0-rc.4、0.3.0-rc.5 的 macOS/Windows Web 入口验证安装、工具启停、作品库及画布画幅。后续 0.4 构建仍需回归。

- **Declared range**: Retains existing 0.1, 0.2 and 0.3 support and adds 0.4.x, including prereleases and patch versions. Excludes 0.5; ordinary installation requires no compatibility exemption.
- **Design mode**: Adapts the native subagent tool layout for DSH 0.4 and resolves workflow and progress capabilities from the host. Keeps older 0.3 behavior and explicit disabled settings.
- **Verification**: Exercises normal installation, tool toggling, Works and mixed-size canvases through DSH Web on macOS and Windows with 0.4.0-alpha.1, 0.3.0-rc.4 and 0.3.0-rc.5. Future 0.4 builds still require regression checks.

<a id="v2122"></a>
## [v2.12.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.2) (2026-12-24)

**混合画幅设计稿不再串尺寸 / Preserve each screen’s own viewport**

- **画布**：桌面窗口或明确声明画幅的页面按自身尺寸显示；另一屏的 `preview_page` 尺寸或目录适配设备不会覆盖默认画幅。切屏、重开会话保持一致。
- **体检**：`check_design` 默认按本屏声明或已保存的页面设置量测，报告标明尺寸来源；显式指定响应式测试尺寸仍有效且不会改写默认值。保留无声明旧稿的尺寸回退。
- **回归**：新增真实浏览器和 DSH 画布测试，覆盖混合尺寸、页面覆盖值和旧稿回退。（#58）

- **Canvas**: Desktop windows and explicitly sized pages keep their own viewport; a sibling’s preview size or directory device list no longer overrides the default. Switching pages and reopening preserve the viewport.
- **Checks**: `check_design` uses each screen’s declaration or saved settings by default and labels the size source. Explicit responsive checks still work without altering defaults; legacy unmarked documents retain their fallback.
- **Regression coverage**: Adds real browser and DSH canvas tests for mixed sizes, page overrides, and legacy fallbacks. (#58)

<a id="v2120"></a>
## [v2.12.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.0) (2026-12-23)

**手上的旧项目也能直接改好看 / Restyle the project you already have**

- **入口**：会话开在项目里时，首页直接给「改这个项目」；一个仓库里有好几个应用的，先列出来让你挑。Laravel、Django、Rails、Spring、Flask 这类后端渲染的项目现在也认得出。
- **要登录的页面**：在右侧栏里登录一次，之后模型截图和检查都带着登录状态。只放本机内存，换项目、关预览就清掉，不写文件、不进对话。
- **改前对比**：页面打开时的样子自动留一张，顶栏「改前」拖着分界线就能对比，也能存成一张对比图。源码动过之后才第一次看到的页面，不会冒充「改前」。
- **收工自动刷新**：模型改完源码，开着的页面会重新载一遍，停在你原来看的位置，不再停在热更新只换了一半的样子。你正在页面里操作、表单填了一半时不打扰。
- **检查更准**：一排同样的毛病合成一条，不再刷屏；按钮被压扁会报；行距够宽的文字链接不再误报。页面还蒙着「加载中」时，等它收掉再拍再量。原来就有、和这次无关的问题只列给你，不顺手改。
- **弹窗也看得到**：`look_design` 和 `check_design` 可以先点开弹窗、下拉、标签页再截再量。连着真项目时，删除、提交、支付这类按钮不会替你点；字上看不出来的，点开后要改数据的请求也会拦在浏览器里，不发出去。弹系统确认框时不再卡住，会告诉你它问了什么。
- **改法说明**：内置技能新增 `references/existing-project.md`：只换样子，功能、文案、接口、路由都不动，收尾时说清改了哪些文件、怎么退回。

- **Entry point**: When the session already sits in a project, the home page offers **Edit this project**. Repositories with several apps list them first. Server-rendered projects (Laravel, Django, Rails, Spring, Flask) are now recognized.
- **Pages behind a login**: Sign in once in the sidebar, and the model's screenshots and checks use that session. It stays in local memory, is cleared when you switch projects or close the preview, and never goes into a file or the chat.
- **Before / after**: Each page is captured as it looked when first opened. **Before** in the top bar lets you drag a divider to compare, or save a comparison image. A page first seen after the source changed is never passed off as "before".
- **Refresh when done**: After the model edits source files, open pages reload when it finishes and stay where you were, instead of sitting on a half-applied hot update. A page you are using, or a half-filled form, is left alone.
- **More accurate checks**: A row of identical problems is reported once, squashed buttons are caught, and well-spaced text links are no longer flagged. Captures wait for loading overlays to clear. Problems that were already there are listed for you instead of being changed.
- **Dialogs included**: `look_design` and `check_design` can open a dialog, menu or tab before capturing or measuring. On a running project they refuse buttons that look like they change data, such as delete, submit or pay, and any write request sent after the click is blocked in the browser. Native confirm boxes no longer stall the capture; you are told what they asked.
- **Guidance**: The built-in skill adds `references/existing-project.md`: only the look changes, while features, copy, APIs and routes stay. It ends by listing the changed files and how to revert.

<a id="v2110"></a>
## [v2.11.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.11.0) (2026-12-23)

**199 件博物馆真素材，不会画图的模型也能有主视觉 / 199 museum pieces, so any model can have a real centerpiece**

- **真素材**：`find_photos` 多了 `kind`，能直接拿克利夫兰艺术博物馆的公开藏品（CC0，可直接上线、不用署名）：抠好底的实物 108 件（茶壶、座钟、乐器、椅子、首饰、古钱币…），织物花砖 25 件，画和版画 66 件（浮世绘、水墨、植物图版、油画）。返回里写明每件长什么样、主色、放什么底、哪边能压字、纸底是什么颜色，看不见图的模型也能照着摆。
- **按需下载**：目录随插件发，搜索不联网；图分三个 npm 包，用到哪类才下哪类，逐张核对 SHA-256。文件名带 `museum-` 前缀，分享设计包时自动登记出处，没用上的不带。
- **用法说明**：内置技能新增 `references/materials.md`，教模型先想「这件事像哪样东西」再去找（记账找古金币、助眠找睡猫），并写明四种摆法和别踩的坑。
- **自带素材换新**：断网也能用的 12 套模板换成近期重做的，风格卡从 50 张带到全部 54 张，风格墙的样板全部重拍。

- **Museum pieces**: `find_photos` gains `kind` and can now fetch public-domain works from the Cleveland Museum of Art (CC0, ready to ship, no credit required): 108 cut-out objects (teapots, clocks, instruments, chairs, jewelry, old coins…), 25 textiles and tiles, and 66 paintings and prints (ukiyo-e, ink painting, botanical plates, oils). Each result describes the piece, its main colors, which background suits it, where text can sit and the color of its paper, so models without vision can place it too.
- **Downloaded on demand**: the catalog ships with the plugin and searching stays offline; images live in three npm packages, fetched only when that kind is used and checked file by file against SHA-256. File names start with `museum-`; shared design packages record the source automatically and leave out unused pieces.
- **Guidance**: the built-in skill adds `references/materials.md`, which has the model think about what the subject resembles before searching (an old coin for bookkeeping, a sleeping cat for a sleep app), with four ways to place a piece and mistakes to avoid.
- **Fresh bundled assets**: the 12 offline templates are now recent remakes, all 54 style cards ship with the plugin instead of 50, and every sample on the style wall was reshot.

<a id="v2102"></a>
## [v2.10.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.10.2) (2026-12-20)

**修复浮窗右下角拖不动 / Fix floating-window resize handle being blocked**

- **浮窗缩放**：把设计台拖成浮窗后，在首页、素材库、「我的」以及各类弹层打开时，右下角缩放手柄不再被设计台内部页面盖住，可以拖动改大小；全屏看模板时照旧盖住整个面板；拖文件进来时，松手在右下角也归设计台，画布页以前会漏给 DSH，这次一起修好；停靠在右侧边栏里的行为不变（[#55](https://github.com/OrderG-X/dsh-design-studio/issues/55)，感谢 [@MikeTang-1997](https://github.com/MikeTang-1997) 的定位）。

- **Floating window resize**: When Design Studio is popped out into a floating window, the bottom-right resize handle is no longer covered by the home page, library, **Mine**, or in-panel overlays, so you can drag it to resize. Fullscreen template previews still cover the whole panel. Files dropped on that corner now always go to Design Studio, including on the canvas, where they used to go to DSH; and docked sidebar behavior is unchanged ([#55](https://github.com/OrderG-X/dsh-design-studio/issues/55), thanks [@MikeTang-1997](https://github.com/MikeTang-1997) for pinpointing the cause).

<a id="v2101"></a>
## [v2.10.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.10.1) (2026-12-19)

**支持从子路径打开 DSH / Works when DSH is opened under a sub-path**

- **子路径打开**：DSH 放在带路径的反向代理后面时（比如飞牛 NAS 的 `/app/Harness/dsh/`），素材库、「我的」、画布和缩略图不再报 HTTP 404。接口地址改为跟着当前网页地址走，直接用本机地址打开的不受影响（[#53](https://github.com/OrderG-X/dsh-design-studio/issues/53)，感谢 [@zhong5829](https://github.com/zhong5829) 的详细排查）。

- **Sub-path access**: When DSH sits behind a reverse proxy with a path prefix (for example `/app/Harness/dsh/` on a NAS), the library, **Mine**, canvas and thumbnails no longer fail with HTTP 404. API addresses now follow the page address; opening DSH at the root is unchanged ([#53](https://github.com/OrderG-X/dsh-design-studio/issues/53), thanks [@zhong5829](https://github.com/zhong5829) for the detailed report).

<a id="v2100"></a>
## [v2.10.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.10.0) (2026-12-17)

**空首页重做 + 浅色外壳调冷 + 窄面板修复 / Redesigned Empty Home, Cooler Light Chrome & Narrow-Panel Fixes**

- **空首页重做**：还没有作品时，首页改成一幅叠纸插画、一个「新建」主按钮，加上「从模板开始」「打开 HTML」两个次入口，浅色深色各一套配色。面板再窄再矮也放得下，有了第一个作品后照旧显示作品列表。
- **浅色外壳调冷**：浅色模式的顶栏和标签底色从暖灰换成冷灰蓝，数字角标更清楚。
- **新建设计**：加入对话后马上再点新建，「加入对话」不再一直是灰的，会打开一张全新的表单，焦点也在表单里。保存参考图途中取消，剩下的图不再写进项目。自定义尺寸收起后，键盘焦点回到「自定义」按钮。
- **素材库筛选**：点「重置」后，被收进「更多」的标签会回到原来的位置。
- **窄面板**：改字工具条再窄也能看到改动数和「退出」；设计规范详情的名字不再被按钮挤成一两个字；主题面板的标签不再压成空按钮，英文短标签写全，俄语界面同样适用。
- **新手引导**：高亮框四角和按钮同心，作品列表晚到时框会跟着按钮走。

- **Redesigned empty home**: With no designs yet, the home page shows a layered-paper illustration, one primary **New** button, and two secondary entries, **Start from a template** and **Open HTML**, with light and dark palettes. It fits narrow and short panels, and the usual design list returns with your first design.
- **Cooler light chrome**: The light-mode top bar and tab background moves from warm grey to a cool blue-grey, with clearer tab counts.
- **New design**: Opening the form again right after adding a design to the chat now gives a fresh form with focus inside it, instead of a permanently disabled **Add to chat** button. Cancelling while reference images are being saved stops the remaining ones from being written to the project. Closing the custom size editor returns keyboard focus to **Custom**.
- **Library filters**: Tabs pushed into **More** return to the row after **Reset**.
- **Narrow panels**: The text-edit bar keeps its change count and **Exit** visible at any width, guideline details keep a readable name next to their buttons, and theme panel tabs no longer collapse into empty buttons, with short English names shown in full. The same holds for the Russian interface.
- **Onboarding**: The highlight corners follow the button shape, and the highlight moves with the button when the design list loads late.

<a id="v291"></a>
## [v2.9.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.9.1) (2026-12-16)

**完整俄语界面支持 / Full Russian (`ru`) Interface Support ([#52](https://github.com/OrderG-X/dsh-design-studio/pull/52))**

- **新增完整俄语界面（[#52](https://github.com/OrderG-X/dsh-design-studio/pull/52)，感谢 [@maxadrom](https://github.com/maxadrom)）**：补齐全部 1,951 条侧栏俄语字典与 8 份插件配置 `locale/**/ru.json`，同步支持俄语输入框标签折叠识别、俄语改字/参考图版本标题提取、三语键与占位符对齐单测及窄栏俄语排版适配；未翻译数据集与页面点选器在非中文语言下统一回退为英文（不再落回中文）。
- **多语言与测试加固**：修复 `lib/rules.js`、`lib/edits.js` 的非中文回退判断，恢复俄语字典的死键/重复键及中点静态检查。

- **Full Russian (`ru`) UI localization ([#52](https://github.com/OrderG-X/dsh-design-studio/pull/52), thanks [@maxadrom](https://github.com/maxadrom))**: Added the complete 1,951-key Russian UI dictionary and all 8 `locale/**/ru.json` plugin manifests, composer-chip recognition for Russian blocks, Russian inline text-edit and reference-image version title parsing, three-way key/placeholder parity tests, and narrow-sidebar layout polish; non-Chinese locales now fall back cleanly to English for untranslated datasets and the page picker.
- **Locale & test hardening**: Fixed non-Chinese fallback checks in `lib/rules.js` and `lib/edits.js`, and restored unused/duplicate key and strict middot checks across all three locales.

<a id="v290"></a>
## [v2.9.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.9.0) (2026-12-15)

**适配强模型的一发入魂审美升级 + `find_components` 168 组件检索工具 / Strong-Model One-Shot Craft Upgrade + `find_components` Tool**

- **默认一发入魂 + 审美与技法体系升级**：重构 `ui-design` Skill（`SKILL.md` / `craft.md` / `workflow-extra.md` / `web.md` / `app.md` / `cordis.patch.yml`）——需求清晰时先给出 3 行设计主张直接开工（不再默认追问或强制出三版草稿，三方向改为可选探索模式）；新增 `references/techniques.md` 沉淀物理材质与现代 CSS 动效片段；`tokens.css` 去除暖米默认锚定改为中性占位骨架；静态检查 `lint-design.js` 不再误伤高定材质/插画颜色（4 套旗舰 0 误报），并新增 `tokens-starter` 与 `ai-slop-visual` 温和提醒。
- **新增第 14 个工具 `find_components` + 组件设计复用指南**：模型现在可直接离线检索内置 168 个高质感交互/动效组件，按 `id` 提取已剥离演示舞台的干净 HTML/CSS/JS 源码（自动保留 `[hidden]` 规则与 MIT 出处注释）并融入当前 `tokens.css`；`references/components.md` 同步补全「借用内置组件 + 五条自设组件铁律 + `<c-名>` 跨屏复用」。
- **解绑自动瞎配风格 + 门面排序与旗舰样张换新**：新建设计选「自动」时不再暗中塞入旧 20 张风格卡；修复关键词与标点哈希误配（瑜伽不再落入黑底荧光绿、古典弦乐/爵士不再触发赛博、否定词同步进入换风格推荐）；新建弹窗与市场统一按精选/`tier` 置顶排序，风格墙 `showcase.json` 与 `assets/showcase` 换上步单、密纹黑胶、纸片集、绒语集等原创旗舰样张。

- **One-shot craft & strong-model Skill upgrade**: Refactored `ui-design` (`SKILL.md`, `craft.md`, `workflow-extra.md`, `web.md`, `app.md`, `cordis.patch.yml`) to deliver directly with a 3-line design thesis instead of forcing questions or three-way drafts (3-direction exploration is now opt-in); added `references/techniques.md` for composable physical/CSS craft patterns; replaced warm-beige defaults in `tokens.css` with a neutral placeholder; calibrated `lint-design.js` so rich material/SVG art incurs zero false `hard-colors` warnings while adding gentle `tokens-starter` and `ai-slop-visual` hints.
- **New `find_components` tool (14 tools total) & upgraded component guide**: Models can now search all 168 built-in interactive components offline and extract clean stage-free HTML/CSS/JS snippets (preserving `[hidden]` rules and MIT attribution comments) to adapt into `tokens.css`; `references/components.md` adds built-in component borrowing, five component design rules, and `<c-name>` cross-screen reuse.
- **De-sabotaged style auto-pick & flagship showcase refresh**: New designs set to Auto no longer inject legacy style cards; fixed keyword, negation, and punctuation-hash mismatches across server and sidebar (`recStyles` included); New Design picker and Market now rank curated/`tier` templates first, and the style showcase refreshes to original CC0 flagships (`PaceSlip`, `Miwen Vinyl`, `Cardfolio`, `MochiLang`, etc.).

<a id="v2813"></a>
## [v2.8.13](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.13) (2026-12-15)

**秒级识别第三方宿主 CSP 拦截 +「在浏览器里打开」兜底 / Instant Host CSP Block Detection & Browser Fallback (#50)**

- **宿主 CSP `frame-src` 拦截秒级提示（[#50](https://github.com/OrderG-X/dsh-design-studio/issues/50)）**：监听 `securitypolicyviolation`（仅匹配 `enforce` 策略下的 `frame-src` / `child-src` 与当前已挂载帧的同源 `http(s)` 地址，忽略 `report-only` 与无关 `IFRAME`）；当第三方客户端（如 DS Bot）拦住本机 `127.0.0.1` 预览 iframe 时，不再白等 20 秒超时，立刻弹出明确提示并提供「在浏览器里打开」主按钮与「重试」入口，同时阻止 `onFrameLoad` 1.6s 兜底把空白错误页换上来。
- **已有画面重载保护与超时卡外链兜底**：已有正常画面后台重载遇 CSP 拦截时保留原画面并撤掉失败新帧；20 秒首帧超时卡同步补充「在浏览器里打开」次按钮（仅放行安全 `http/https` 链接）。

<a id="v2812"></a>
## [v2.8.12](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.12) (2026-12-15)

**修复预览首帧长时间卡骨架屏 / Recover from a stalled first preview frame**

本机 HTML 预览首帧 20 秒未响应时，画布显示超时提示和「重试」，不再一直显示骨架屏。迟到但成功的首帧仍可显示；手动重试不会修改源文件。

A local HTML preview that stalls for 20 seconds shows a timeout and Retry instead of an endless skeleton. A late successful frame can still render, and retrying does not modify source files.

<a id="v2811"></a>
## [v2.8.11](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.11) (2026-12-14)

**支持 DSH 0.3.x / Support DSH 0.3.x**

保留原有 0.1、0.2 支持，版本范围从 0.3.0-rc.1 扩展至 0.3.x，不包含 0.4 预发布版。macOS 和 Windows 持续验证 rc.1、rc.2 的安装、启动与设计模式切换，并跟踪 latest 和 next。

Retains previous 0.1 and 0.2 support and accepts 0.3.x from 0.3.0-rc.1, excluding 0.4 prereleases. macOS and Windows checks pin rc.1 and rc.2 for installation, startup and Studio mode switching while tracking latest and next.

<a id="v2810"></a>
## [v2.8.10](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.10) (2026-12-14)

**修复桌面版组件预览 403 空白 + 沙盒防回归加固 / Fix Desktop Component Preview 403 Blank (#48)**

- **修复桌面版组件缩略图与详情大图空白（[#48](https://github.com/OrderG-X/dsh-design-studio/pull/48)，感谢 [@moao96](https://github.com/moao96)）**：为 `MotionStage` iframe 补齐 `allow-same-origin`，避免在 DSH 桌面版（`dsh-app://app`）转发层因不透明 `Origin: null` 被拦截为 403 空白页；实际运行隔离继续由 `motionRoute` 响应头 `Content-Security-Policy: sandbox allow-scripts`（严禁含 `allow-same-origin`）严格兜底。
- **补齐双端安全回归校验**：同步更新 E2E 断言并校验运行时子帧 `contentDocument === null`（保持不透明源），在单元测试中锁死明暗两套组件响应头 `CSP sandbox` 仅允许 `allow-scripts`。

<a id="v289"></a>
## [v2.8.9](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.9) (2026-12-14)

**素材库悬停与预览全面提速 / Faster Gallery Hover & Live Preview**

- **异步解包 + 同包去重 + 纳秒级防篡改缓存**：批次 `.tgz` 解压移出主线程避免阻塞；同批次多套并发共用一次下载和解包；已核对的暂存模板、封面与截图在文件指纹未变时直接命中热缓存（任何字节改写立刻失效重验），同时缓存严格沙盒 HTML 净化结果并保持每次响应刷新独立 CSP `nonce`。
- **悬停实时展开轻量握手**：动态精品卡悬停三屏 iframe 启用 `lite` 握手（跳过全量样式表扫描与布局测量），配合更利落的意图延迟、展开节奏与淡入时长，显著缩短鼠标移入到实时动效就绪的等待时间。

Offloads gallery `.tgz` gunzip off the main thread, deduplicates concurrent batch-pack downloads, adds stat-verified tamper-safe caching for staged templates/thumbs/shots and defanged HTML (with fresh per-request CSP nonces), and introduces lightweight `lite` picker handshake plus snappier hover timings for live split cards.

---

<a id="v288"></a>
## [v2.8.8](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.8) (2026-12-12)

**保护作品记录，兼容 DSH 0.3.0-rc.1 / Preserve Works Records and Support DSH 0.3.0-rc.1**

- 作品索引读不出来时，不覆盖原文件。提示用户重试，索引恢复后可以继续打开原有会话和作品。
- 市场模板、设计系统和 ZIP 导入先检查作品索引；登记失败撤销本次写入，遇到外部同时修改则保留冲突文件。
- 适配 DSH 0.3.0-rc.1 的工具接口，普通新会话仍默认不开启设计台；手动开启和设计模式照常加载工具。保留原有 DSH 版本支持。

Design Studio preserves unreadable Works indexes, retries recovery without losing the saved session, and rolls back imports that cannot be registered. DSH 0.3.0-rc.1 keeps Studio tools off in new normal chats until enabled, and on in Design mode.

---

<a id="v287"></a>
## [v2.8.7](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.7) (2026-12-12)

**普通新会话默认关闭设计台 + 插件页一键切回默认开启 / Default-Off for New Normal Chats + Opt-In Default-On Switch in Plugins (#46)**

- **普通新会话默认关闭，需要做设计再开（#46）**：
  - 标准、创造等普通模式新建的空白会话默认关闭设计台（不加载 13 个设计工具和 `ui-design` 技能），避免日常问答与开发任务触发设计稿；需要画图时点输入框左下角「设计台」或在工作台里点「加入对话」即自动开启。
  - **设计模式照常默认开启**：选择「设计模式」新建会话或在空白会话切换到设计模式时自动启用，从设计模式切回普通模式也会自动关闭；一旦手动点过开关，永远保留你的手动选择。
  - **插件页新增「新会话默认启用设计台」开关**：位于 DSH 插件页（默认关闭），打开后无需重启即可让所有新会话（含当前已打开或重启复用的空白会话）恢复默认启用，左下角开关同步即时刷新并显示来源提示。
  - **老会话、归档与子代理完整保护**：已有对话、归档恢复的会话与独立分叉均保留原开关状态；子代理自动继承父会话开关；跨实例切换开关自动刷新技能目录缓存；单文件原子锁写入并在标记目录不可访问或文件损坏时安全降级。

- **Default-Off for New Normal Chats (#46)**:
  - Newly created blank chats in normal presets (Standard, Creative, custom) now start with Design Studio off (13 tools and `ui-design` skill paused) so everyday coding and Q&A stay uncluttered; click the bottom-left **Studio** toggle or **Add to chat** in Design Studio whenever you want to design.
  - **Design Mode Stays Default-On**: New sessions in Design mode (and blank chats switched to Design mode before the first turn) start enabled, while switching back to a normal preset follows the default; manual toggle clicks always win.
  - **Opt-In Plugins Toggle (`Enable Design Studio in new chats`)**: Added a live Cordis row (`dsh-design-studio/default-on`, off by default) in DSH Plugins so users who prefer every new chat enabled can opt back in with zero restart, immediately updating open or reused blank chats and composer tooltips.
  - **Existing Chats, Archive & Subagents Protected**: Existing chats with turns, restored/unarchived chats, and independent forks retain their states; subagents inherit their parent session's toggle; cross-instance toggles invalidate skill caches before the next agent step with atomic single-file persistence.

---

<a id="v286"></a>
## [v2.8.6](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.6) (2026-12-12)

**全仓深度体检 10 项核心修复：防丢历史版本、精确改字、ZIP 导出完整校验、远程预览与 CSS 分层加固 / 10-Point Stability & Quality Hardening: History Preservation, Exact Inline Editing, ZIP Integrity, Remote Preview & CSS Cascade Layers**

- **数据与交付完整性加固**：
  - **历史版本防静默清空（P0）**：保存快照与迁移仅在索引文件确实不存在（`ENOENT`）时视为空历史，遇到磁盘或解析异常立即中止保存与对象清理，绝不覆写或清空旧版本；只读列表与回看入口安全降级为空，不触发路由 500。
  - **双击改字精确定位正文**：改用真正的 HTML 词法分词定位可见文本节点，跳过带引号属性值（含 `>`）、注释、`<svg>` CDATA、嵌套 `<template>` 及脚本/样式块，同时保留 `<xmp>`/`<plaintext>` 与含字面 `<` 正文的改字及撤销。
  - **历史版本 ZIP 导出不漏屏**：统一兼容 `.htm`/`.html` 及大小写同名文件顺延去重，同步改写 `href`/`xlink:href`/`data-href`/`data-to`/`src` 相对跳转与画幅配置，导出结束严格校验屏数，缺屏直接报错。
- **远程、素材库与浏览器稳态**：
  - **远程素材库不再盖白屏**：手机或远程查看素材库模板时直接保留高清截图、不空起本机预览端口；本机实时预览等待真实 `hello → init → ready` 握手成功后再切入；悬停预览仅合并在途请求，连续浏览 9 套以上模板不再命中已回收旧端口。
  - **远程跨屏锚点真正滚动**：远程单屏跳页与带 `#` 锚点状态切换时通过初始化消息传锚点，页面首帧布局完成后自动滚到目标元素（同页刷新保持原滚动位置不抢滚）。
  - **CDP 异常断开秒释名额**：浏览器页面意外断开时同步唤醒事件等待并释放并发名额，不再卡满 15 秒或误跑后续回调。
  - **CSS `@import` 分层与条件规范展开**：远程打包与独立 HTML 导出完整支持 `layer()` / `supports()` / 媒体条件组合展开，自动将子表及规则后未内联的外网 `@import` 提升到外层规则与 `@layer` 块之前并继承外层条件。
- **交互与风格推荐打磨**：
  - **新建设计弹层草稿隔离**：收藏与模板弹层内粘贴或拖入的参考图先入草稿，按 Esc 或取消彻底丢弃，点确定统一校验 6 张上限。
  - **风格推荐稳定无漂移**：`pick_style` 去掉原话哈希随机轮转，标点与空格变化不再乱换推荐方向，正确识别空格隔开的中文否定分句并过滤用户明确否定的方向。
  - **精简「我的 → 作品」**：移除底部冗余的「已移出的作品」折叠区（移出瞬间撤销条与防回流隐藏继续保留）。

- **Data & Export Integrity Hardening**:
  - **Prevent Silent History Wipe (P0)**: Snapshot writes and migrations treat only `ENOENT` as an empty index and abort on any I/O or parse failure so existing versions and object snapshots are never overwritten or pruned; read-only list/lookup routes degrade safely to empty instead of throwing synchronously.
  - **Exact Text-Node Inline Editing**: Switched backend `replaceText` to a real HTML tokenizer that skips quoted attributes containing `>`, comments, `<svg>` CDATA, nested `<template>`, and rawtext blocks while keeping `<xmp>`/`<plaintext>` and literal `<` undo working.
  - **Lossless Historical ZIP Export**: Supports `.htm`/`.html` and case-variant same-stem deduplication (`-2`, `-3`), rewrites `href`/`xlink:href`/`data-href`/`data-to`/`src` and viewport metadata, and fails explicitly if any requested screen is missing.
- **Remote Preview, Gallery & Browser Resilience**:
  - **No Blank Remote Gallery Previews**: Remote sessions skip spinning up unreachable local `mlive` ports and keep crisp screenshots; local live previews wait for a real `hello → init → ready` handshake before revealing; hover requests deduplicate in-flight only so browsing 9+ templates never hits evicted ports.
  - **Real Remote Anchor Scrolling**: Passes `#hash` through frame `init` so remote cross-screen links scroll cleanly to the target element after layout while preserving scroll position on in-place reloads.
  - **Instant CDP Detach Recovery**: `Target.detachedFromTarget` now aborts waiting events immediately, skipping stale page callbacks and releasing concurrency slots without waiting 15s.
  - **Spec-Compliant CSS `@import` Expansion**: Expands `layer()` / `supports()` / media combinations cleanly in remote bundles and standalone HTML exports, hoisting uninlined external `@import` rules ahead of rules and `@layer` blocks with merged outer conditions.
- **Workflow & Style Recommendation Polish**:
  - **Draft-Isolated NewDesign Modals**: Images pasted or dropped inside Saved/Template modals stay in draft, discard cleanly on cancel/Esc, and enforce the 6-item cap on commit.
  - **Deterministic Style Picks**: Removed raw-prompt hash rotation in `pickStyles`, fixed space-separated Chinese negation clauses, and filtered explicitly negated styles from alternative directions.
  - **Cleaner Works Tab**: Removed the redundant "Removed designs" disclosure at the bottom of My Designs (undo toast on removal and sync-hide remain intact).

---

<a id="v285"></a>
## [v2.8.5](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.5) (2026-12-11)

**彻底修复 iPhone Safari 远程打开侧栏闪退与移动端内存暴涨（#43）/ Fix iOS Safari Remote WebContent Crash & Mobile Memory Spike (#43)**

- **根治 WebKit 合成层内存暴涨（实测 WebKit 27 @3× 峰值从 1,928 MB 降至 577 MB，降幅 70%，电脑端合成层同步降 39% 且视觉不变）**：
  - 修复骨架屏退场后仍残留隐形无限动画、每屏画布卡片在反缩放光晕上挂载大半径 `filter: blur()` 合成层，以及引导高亮超大阴影层的问题，避免高倍屏（@3×）一次性吃爆 iOS Safari 内存预算触发 Jetsam 杀进程。
  - 仅在真触控手机视口（`(pointer: coarse) and (hover: none) and (max-width: 1023px)`，不影响电脑端窄侧栏与触屏笔记本）自动关闭高耗电多层毛玻璃模糊，多屏设计默认进入单屏预览（不改动电脑端视图偏好），可按需切换画布。
- **远程打包排队、手机串行挂帧与可靠导出检查**：
  - 远程 `/bundle` 拉取改为带并发上限（手机 1、电脑 3）、卸载/换页即时取消、切当前屏插队优先与防旧回包串写缓存的串行队列；手机端首屏及缓存/拉回的 `srcdoc` 帧逐个排队挂载，画布在线上限收紧至 2 屏。
  - 「全部状态」「多尺寸」画布同步接入休眠与上限控制；手机端「查全部」与多尺寸导出/预检自动逐批后台挂帧，不再漏屏或报未加载。
- **远程「在浏览器里打开」改为同源沙盒独立页**：
  - 新增 `bundle?raw=1` 同源外壳 + `raw=doc` + 沙盒接收帧（`raw=frame`）架构，iPhone 经 Tailscale / 局域网点击「在浏览器里打开」可直接打开当前屏（同步框内跳屏、状态与 `#` 锚点，支持前进/后退、目录首页与非严格外链新标签打开；严格模式保持零跨源、零外链隔离），同时对远程开发服务器代理隐藏打不开的 `127.0.0.1` 入口。

- **Eliminated WebKit Compositing Memory Spike (WebKit 27 @3× Peak 1,928 MB → 577 MB, -70%; Desktop Layers -39% with Zero Visual Change)**:
  - Fixed hidden `<Skeleton>` shimmer animations staying mounted at `opacity: 0`, inverse-zoom `filter: blur()` aura layers inflating every canvas cell, and oversized tour spotlight shadow layers that exhausted iOS Safari's Jetsam memory budget on @3× screens.
  - Scoped mobile optimizations strictly to touch phones (`(pointer: coarse) and (hover: none) and (max-width: 1023px)`, leaving desktop sidebars and touch laptops untouched): replaces heavy stacked `backdrop-filter` surfaces with clean solid fills and defaults multi-screen designs to single-screen view on phones without altering desktop `view` preferences.
- **Queued Remote Bundling, Serialized Mobile Frame Mounting & Complete Mobile Check/Export**:
  - Added concurrency-limited, abortable, priority-promoted remote `/bundle` fetching (1 concurrent on phones, 3 on desktop) with composite cache-epoch deduplication and serialized mobile iframe/`srcdoc` mounting (mobile live canvas cap lowered to 2).
  - Applied live-frame caps to All States and Multi-Device canvases, and routed mobile `checkAll` and multi-device export/precheck through batched background mounting so sleeping screens never fail with `not loaded`.
- **Working Remote "Open in Browser" via Sandboxed Same-Origin Standalone Preview**:
  - Added a same-origin outer shell (`bundle?raw=1`) + `raw=doc` + sandboxed HTTP receiver (`raw=frame`) so iPhone users over Tailscale/LAN can open the exact active screen (tracking in-frame navigation, `?state=`, `#hash` anchors across reloads, Back/Forward history, directory index links, and `noopener` external tabs in non-strict mode while keeping strict mode fully isolated), and hides unreachable `127.0.0.1` links for remote dev-server proxies.

---

<a id="v284"></a>
## [v2.8.4](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.4) (2026-12-11)

**移动端实时预览与演示模式鼠标拖拽触控滚动 / Mouse-Drag Touch Scrolling with Inertia & Snap for Mobile Live Preview & Demo Mode**

- **像真机一样拖拽滑动手机预览**：
  - 素材库实时预览与画布演示模式里的 App、小程序、平板设备壳全面支持鼠标按住 1:1 跟手拖拽滚动，不再只能用滚轮滑动；松手后自然惯性滑行，带 `scroll-snap` 的列表/卡片流自动吸附并缓出落位。
  - 区分轻点与拖拽（5px 门槛），拖拽松手或点停惯性时防误触卡片，且只拦截当前滑行容器，不影响点击旁边其他按钮；滚轮或滚动键介入时立刻平滑交还控制。
- **全边界打磨与回归守护**：
  - 完整覆盖单帧快甩、方向性 `touch-action`（不抢页内横向手势轮播）、RTL 与反向 Flex 负坐标滚动、同轴嵌套滚动链及 `overscroll-behavior: contain / none` 边界拦截（不误滚 `overflow: hidden` 裁切区）、`prefers-reduced-motion` 降级、Shadow DOM、输入框/可拖拽元素放行以及失焦/取消/切后台同步还原样式。
  - 新增 `test/test-picker-touch.mjs` 32 条触控拖拽自动化回归用例。

- **Native-Style Mouse-Drag Touch Scrolling in Mobile Previews**:
  - Live templates in the Library and Canvas Present mode for App, Mini Program, and Tablet device frames now support 1:1 mouse-drag scrolling with momentum inertia and `scroll-snap` ease-out settling, instead of relying only on mouse wheel scrolling.
  - Preserves normal `< 5px` taps while suppressing accidental clicks after drags or tap-to-stop gestures (scoped strictly to the gliding container), and hands control back immediately when wheel or keyboard scrolling takes over.
- **Full Edge-Case Hardening & Regression Suite**:
  - Handles fast single-frame flicks, directional `touch-action` (yielding cleanly to in-page horizontal carousels), signed RTL / reverse-flex negative scroll ranges, nested same-axis scroll chaining with `overscroll-behavior: contain / none` boundaries (never scrolling `overflow: hidden` clipped areas), `prefers-reduced-motion`, Shadow DOM, inputs/`[draggable="true"]` preservation, and synchronous cleanup on `pointercancel` / `blur` / `visibilitychange`.
  - Added 32 automated touch-drag regression tests in `test/test-picker-touch.mjs`.

---

<a id="v283"></a>
## [v2.8.3](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.3) (2026-12-10)

**全仓 6 模型盲审稳定性大加固：分享隔离、跨进程事务安全、防句柄/轮询卡死、性能与跨平台精修 / Full-Repo 6-Model Blind Stability Hardening: Share Isolation, Cross-Process Transaction Safety, FD/Poller Resilience & Performance**

- **安全与分享隔离**：
  - 手机预览与公网隧道链接严格绑定具体设计身份（含同目录单文件作品），同会话切换设计或切换同目录另一单文件时旧链接立即吊销，杜绝串页泄露；手机跟随脚本自动继承上游 CSP `nonce`。
  - 本地静态预览服务器拦截隐藏点文件（`.env`、`.git`、`.ssh` 等）及指向隐藏文件的软链接；开发服务器代理使用独立白名单规则放行 Vite `/node_modules/.vite/deps`、`.well-known`、`.bin`，同时阻断 `..` / `%2e%2e` 路径穿越与敏感仓库/密钥路径。
  - 对比模式拦截 `target="_top"` / `"_parent"` 链接与表单提交（含 `<base target>` 与 `<base href>` 解析），防止预览页劫持 DSH 主窗口；关闭会话同步清理 `strictBy` 避免跨会话残留沙盒。
- **防崩溃、防泄漏与防卡死**：
  - 手机预览服务器补齐常驻 `error` 监听防止异常拉崩宿主进程，SSE 心跳与广播补全断链容错清理；大文件静态传输中断时立即销毁文件读取流防 FD 泄漏；开发服务器非 HTML 代理流补充上游断流错误处理；关闭预览时精准清理目录监听防缩略图假在线。
  - 侧栏状态轮询新增 12 秒 `AbortController` 超时、读完 body 才清零失败计数以及「重新连」打断挂死请求，彻底解决睡眠唤醒或切网后轮询永久锁死。
- **数据完整性与多进程并发**：
  - 事务层补齐跨进程目录级文件锁（单文件与目录打开同文件共享同一锁，Windows 进程存活探测超时升至 5 秒）、损坏 `state.json` 自动隔离与恢复、200 条热记录裁剪 + `mtime` 缓存防长期编辑越用越卡，以及多次改名后归档撤销按各自改名路径精准定位。
  - 多进程会话恢复存档改为唯一临时文件 + 按键原子合并，关闭的会话在切视图或新进程恢复时不再复活；自动清理已关闭的 `previewPorts`。
  - 行内改字改为精确大小写优先匹配（修复 `SAVE` / `Save` 改错元素）；滑块、变量、字体同步与 `tweaks.json` 写回前均校验严格 UTF-8 往返防止写坏 GBK/UTF-16 文件，并发滑块冲突后支持直接重按保存。
- **跨平台与交接体验**：
  - macOS / Windows 大小写不敏感磁盘打开 `Index.html` 时保留真实文件名；单文件改名重定位刷新预览缓存不再报 404；混合画幅设计交接按每屏自身设置或 HTML 声明画幅截图；`PySide6` 缺失探测改为 5 秒短负缓存，安装后免重启生效。

- **Security & Share Isolation**:
  - Bound phone preview and public tunnel links to exact design identity (including same-folder single-file designs) so switching designs immediately revokes previous links; phone follow script now inherits upstream CSP script `nonce`.
  - Blocked hidden dotfiles (`.env`, `.git`, `.ssh`) and hidden-target symlinks on static file previews while keeping dev-server proxy paths like Vite's `/node_modules/.vite/deps`, `/.well-known`, and `/node_modules/.bin` working (and blocking `..`/`%2e%2e`/secret paths on proxy & WS upgrade).
  - Blocked `_top` / `_parent` link and form escapes in compare mode (honoring `<base target>` and `document.baseURI`) and cleaned up `strictBy` on session close.
- **Anti-Crash, Leak & Deadlock Hardening**:
  - Added permanent `server.on('error')` handling on the phone server, safe SSE writes/cleanup, immediate read-stream destruction on aborted large-file transfers (preventing FD leaks), upstream error handling on non-HTML dev-server proxy streams, and accurate multi-design `watchKey` unwatch cleanup.
  - Added a 12s `AbortController` timeout and abort-on-reconnect to the sidebar state poller, resetting failure counts only after body completion.
- **Data Integrity & Multi-Process Concurrency**:
  - Added canonical directory-level cross-process transaction locking (5s Windows PID probe timeout), corrupt `state.json` quarantine + bounded GC, 200-entry hot pruning with `mtime` caching, and accurate per-file rename tracking for archived undos.
  - Made session-restore saves process-safe with unique temp files and key-level merging, preventing view updates or other processes from resurrecting closed sessions; cleaned up closed `previewPorts`.
  - Made inline text replacement match exact case first (`SAVE` vs `Save`), added strict UTF-8 round-trip guards across HTML/CSS/`tweaks.json` writes, and cleared stale `look-revision` on `changed` conflicts so concurrent slider retries succeed cleanly.
- **Cross-Platform & Handoff Polish**:
  - Preserved real on-disk `Index.html` casing on case-insensitive macOS/Windows volumes, refreshed single-file rename preview cache, captured mixed-size handoff screens at each screen's own size/HTML meta, and shortened missing `PySide6` negative caching to 5s.

---

<a id="v282"></a>
## [v2.8.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.2) (2026-12-10)

**多模型终审加固：侧栏精确在线判定、Esc 菜单礼让与新建重置竞态修复 / Hardened Sidebar Presence (#44/#41), Esc Menu Priority (#45) & New Design Reset Race**

- **精确区分侧栏真展开与折叠（#44 / #41）**：
  - 轮询按窗口独立带 `cid` 与真实展开态 `panel=1/0`（通过 `paneSeen` 实时判断侧栏是否被折叠滑出视口，不再被顶栏按钮或底部开关的轮询误判为「侧栏开着」）；侧栏折叠时立刻清除该窗口心跳，最后一个在线侧栏关闭后立即结算挂起的 `look_design` 请求（有中途图优先交中途图），不再空等 60 秒；`LOOK_POLL_TTL` 调整至 12 秒以稳定覆盖 5 秒后台心跳。
  - `check_design` 侧栏回传补齐切设计守卫、POST 瞬断最多 3 次重试、仅正式接收（`!r.held`）才标记完成，并支持 `held` 轮询与侧栏收起后重展（含减少动效与在途重展）自动重测。
- **完善选择/改字/演示 `Esc` 礼让与拖拽清理（#45）**：
  - 统一 `escBlocked` 规则：捕获态 `Esc` 与 450ms 连按防穿透均礼让已展开的抽屉、下拉菜单（`[role=menu]`）、弹窗、输入框及分栏另一侧；点击提示胶囊「退出」同样武装 450ms 防连按保护；取消 `.dd-edbar.mode` 写死的 560px 上限并补全 `title` 悬停提示。
  - `picker.js` 按 `Esc` 取消选择时清理进行中的框选拖拽状态与 `selectedEl / selNode` 引用，且不再拦截预览页内部其他 `Esc` 监听。
- **新建设计纸页加固**：点击「重置」立即递增 `cancelSeq` 中断在途模板/参考图下载提交；`sysFresh` 同步比对规范配色变化。

- **Exact Expanded-Sidebar Presence & Immediate Offline Settlement (#44 / #41)**:
  - Polling now reports per-window `cid` and real visibility (`panel=1/0` via `paneSeen`), preventing header/composer polls or collapsed docked tabs from falsely reporting the sidebar as open; collapsing the last active sidebar immediately clears its heartbeat and settles queued `look_design` requests (preserving partial shots) instead of waiting 60s. Raised `LOOK_POLL_TTL` to 12s to cover the 5s hidden heartbeat cleanly.
  - Added design-switch guards, 3× transient POST retries, `!r.held` completion checks, and automatic re-measurement on `held` or sidebar reopen (including reduced-motion and in-flight reopens) for `check_design`.
- **Esc Menu/Input Priority & Picker Drag Cleanup (#45)**:
  - Capture-phase `Esc` and the 450ms double-tap guard now yield cleanly to open sheets, menus (`[role=menu]`), dialogs, text inputs, and sibling split panes; clicking the Exit button also arms the 450ms guard; widened `.dd-edbar.mode` and added full `title` tooltips.
  - `picker.js` now resets active region drag state and releases `selectedEl / selNode` on cancelled exit without calling `stopImmediatePropagation()` inside the preview document.
- **New Design Sheet Hardening**: Reset now aborts any in-flight template/reference submission via `cancelSeq`, and `sysFresh` also detects guideline color edits.

---

<a id="v281"></a>
## [v2.8.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.1) (2026-12-10)

**修复 `check_design` 降级超时误报（#44）与选择元素一键退出防误停对话（#45）/ Fix `check_design` Fallback Timeout Messaging (#44) & One-Click Select Exit Without Aborting Chat (#45)**

- **修复 `check_design` 无浏览器降级误报「没开着」（#44）**：
  - 服务端 `requestCheck` 结合 `lastPollAt` 与 `polled` 状态区分「侧栏确实未打开」和「侧栏开着但 30 秒超时未收到回传」，不再把后台/加载超时误报为「没开着」。
  - 修复客户端收到 `checkReq` 后提前标已做导致的竞态漏报（改为真正开测再记录，并补异常兜底回传），窗口隐藏时保留 5 秒低频心跳轮询避免错过模型检查请求。
- **优化「选择元素」退出交互，彻底防止连按 Esc 误停对话（#45）**：
  - 选元素、改字、调样式底部的悬浮提示胶囊右侧新增可点击的 **「退出」** 按钮（不依赖 Esc 也能一键退出）。
  - `Esc` 改为捕获阶段拦截并调用 `stopImmediatePropagation()`，按一次直接退出选择态（连同悬浮操作条一并收起），并在退出后 450ms 内吞掉习惯性连按的第 2 下 `Esc`，杜绝穿透触发 DSH 停止对话。
- **Windows CI 兼容**：修复 `test-client.mjs` 中两处 `\n` 源码正则在 Windows CRLF 下的换行符匹配。

- **Fix `check_design` Fallback Reporting "Not Open" on Timeout (#44)**:
  - Distinguished truly closed sidebars from open sidebars that timed out after 30s (`polled` / `lastPollAt` + `{ timedOut: true }`), returning an accurate timeout message instead of claiming the sidebar is closed.
  - Fixed the `checkReq` premature `doneReq` race (now marked only when measurement starts, with error reporting) and kept a lightweight 5s hidden-tab poll heartbeat so background windows still receive check requests.
- **One-Click Exit & Safe Single-Esc for Element Selection (#45)**:
  - Added a clickable **Exit** button right inside the floating selection / text / style hint pill so users never have to press `Esc`.
  - Moved `Esc` handling to capture phase with `stopImmediatePropagation()`, made a single `Esc` exit selection cleanly, and added a 450ms follow-up `Esc` guard so rapid double-taps never leak into DSH's global stop-conversation shortcut.
- **Windows CI**: Made CRLF-tolerant regexes in `test-client.mjs`.

---

<a id="v280"></a>
## [v2.8.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.8.0) (2026-12-10)

**新建设计纸页重构、浏览器配置（#40）、无浏览器预览抓图降级（#41）、300Hz 高刷屏 60fps 限帧（#42）与全工作台视觉精修 / Redesigned New Design Sheet, Browser Settings (#40), Sidebar Capture Fallback (#41), 300Hz 60fps Cap (#42) & Studio-Wide Polish**

- **新建设计纸页重铸与统一收口**：
  - 铺满侧栏的纸页布局，对齐正式术语（`类型 / 外观 / 参考 / 尺寸与位置`），`更多 9` 严格三列对齐，整块参考区支持图片拖放与跨平台粘贴（macOS `⌘V` / Windows `Ctrl+V`）。
  - `外观`、`尺寸与位置`、`收藏`、`模板` 四个选择器统一为居中草稿弹层（`取消 / 确定`），跨页签切换单选外观时于弹窗正中央弹出高对比自动淡出 Toast；素材库「用这个开始」、设计规范「用它新建」统一带预填回流至新建纸页并打包为对话标签。
- **浏览器探测与配置（#40）+ 无浏览器截图降级（#41）**：
  - 浏览器探测新增系统 `PATH` 自动识别，并在「更多 → 无头浏览器」提供自定义路径设置与免重启热生效 + 真实 CDP 连通测试。
  - 本机无无头浏览器或启动失败时，`look_design` 自动降级复用右侧栏已渲染预览抓图回传，支持多屏逐屏增量保底回传与缺失屏提示。
- **300Hz 高刷屏 60fps 限帧（#42）**：
  - 给 `SelBar`、`draft-page.js`、`picker.js` 及画布平移缩放 / 标注画笔 / 输入框监听全部补齐 60fps 上限（15ms 阈值兼顾 60Hz 屏不掉帧），并增加 `SelBar` 静止降频、`document.hidden` 后台暂停与卸载清理。
- **静态红线检查与技能再瘦身 + 全工作台 15 面板排雷**：
  - 新增 `lint-design` 机器化规则校验（外链/占位/PII/嵌入式行内与 CSS 单位/外框 CSS PII），将 `skills/ui-design` 冗余散文再精简 65% 并加装文档同步门禁。
  - 统一 4 格顶栏同级 320ms 方向过场与窗框底色、单行 52px 详情页头、全仓等宽分段条（修复中文长短词歪斜裁字）、`整套主题` 变量识别（修 `--background/--foreground` 误判圆角、`--color-primary-ink` / `--color-line-subtle` 命名、隐藏 `diagram.css` 内部别名与字体行对齐）以及标注、规矩、数据、历史、引导与浏览器面板的布局修复。

- **Redesigned New Design Paper Sheet & Unified Entry Funnel**:
  - Full-pane paper sheet with crisp terminology (`Type / Appearance / References / Size and location`), aligned 3-column `9 more` grid, drag-and-drop & platform-aware paste (`⌘V` / `Ctrl+V`) reference zone, and four unified centered draft modals (`Cancel / OK`) with a dead-center single-choice swap toast.
  - Template "Start with this" and Design Guideline "New design" now funnel cleanly through the New Design sheet with prefilled choices into a single chat chip.
- **Browser Settings (#40) & Sidebar Preview Capture Fallback (#41)**:
  - Added `PATH` browser auto-detection plus a live hot-reloadable Headless Browser settings dialog with real CDP connectivity testing.
  - When headless Chrome/Edge is unavailable, `look_design` falls back to capturing the live rendered sidebar preview with incremental partial-shot preservation before timeout and explicit missing-screen reporting.
- **High Refresh Rate (300Hz) 60fps Frame Cap (#42)**:
  - Capped continuous/high-frequency `requestAnimationFrame` paths across `SelBar`, `draft-page.js`, `picker.js`, and canvas pan/zoom/markup to 60fps (15ms threshold so 60Hz displays never drop frames), adding idle backoff, `document.hidden` pausing, and unmount cleanup.
- **Static Lint Enforcement, Leaner Skill Prose & Studio-Wide Panel Polish**:
  - Added automated `lint-design` checks (external assets, placeholders, PII incl. frame CSS, embedded inline/CSS units) and pruned 65% redundant skill prose alongside CI doc-sync tests.
  - Unified 4-tab top-bar transitions and chrome color, single-row 52px detail header, equal-width segmented controls across the app, `Design theme` token classification/alignment (`--background`/`--foreground`, `--color-primary-ink`, `--color-line-subtle`, `diagram.css` alias filtering, flush font/size rows), and layout fixes across Annot, Rules, Data, History, Guide, and Browser panels.

---

<a id="v270"></a>
## [v2.7.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.7.0) (2026-12-09)

**设计台外壳去 AI 味、原生 iOS 屏内切屏动效、自适应全屏真机框与组件库增至 168 / De-AI Studio Chrome, Native iOS In-Frame Transitions, True-Size Fullscreen Device Frame & 168 Components**

- **设计台外壳重铸（去 AI 味 + 吸顶返回）**：
  - 移除顶栏紫蓝渐变、四角星 Logo、彩虹分段标签与青色霓虹发光，全站换装单色取景框 Logo 与精工浮起中性滑块，并补齐亮暗主题对比度与焦点环无障碍细节。
  - 快速预览与全页详情头部增加吸顶 `< 返回` / `×` 控制条且避开底部「输入消息」条遮挡；进入模板试用态时顶栏常驻 `← 返回原设计` 与 `✓ 保留`（连续试用不再覆盖原设计）。
- **真尺寸零滚轮舞台 + 真机外框 + 一键全屏**：
  - 桌面端预览按作品真实 `size` 自动缩放适配舞台，App 预览自动套上钛金属灵动岛与 Home Indicator 仿真机框，画幅预设补齐 iPhone 16 / 16 Pro / 16 Pro Max；支持右上角一键全屏（同步随侧栏宽度伸缩，隔离全屏键盘焦点并收口浮层层级）。
- **原生 iOS 屏内演示动效**：
  - 演示模式只保留一台静止手机壳，屏内原生支持 iOS 推屏视差（380ms + 旧屏左移压暗）、退屏反滑、底栏 Tab 淡入切换与按钮独立按压回弹；收紧 `picker.js` 的 Tab 识别，避免误将普通顶部导航/页脚判为 Tab 切页，并补齐慢网/快切竞态与减少动效（`prefers-reduced-motion`）兜底。
- **组件库增至 168 个 + 设计规范升级**：
  - 新增 11 个离线可交互组件（157 → 168）：10 个 MIT `ui-moments` 触感微交互（Bloom Toggle / Breath Orb / Elastic String / Jelly Cube / Magnet Grid / Merge Drops / Notch Slider / Pull Cord Lamp / Ripple Pad / Scrub Wave）与 1 个原生 iOS 液态悬浮胶囊底栏（`ios-pill-tabbar`）。
  - 升级内置 `ui-design` 技能规范：`app.md` 确立默认原生 iOS 旗舰质感与 ≥ 4.5:1 对比度基准，`craft.md` 将去 AI 味细化为硬禁项与直接替换手法（同时为特种风格卡和专项形态保留边界）。

- **De-AI Studio Chrome & Sticky Back Navigation**:
  - Replaced purple-blue gradients, four-point star icons, rainbow tabs, and cyan neon glows with a monochrome viewfinder logo and neutral floating segmented controls, with light/dark focus-ring and contrast fixes.
  - Added sticky `< Back` / `×` controls on quick-preview and detail headers clear of the bottom chat input bar, plus persistent `← Back to design` / `✓ Keep` trial-mode actions that preserve the original design across chained trials.
- **True-Size Zero-Scroll Stage, Realistic Device Frame & Fullscreen Mode**:
  - Scales previews by real `size` into the viewport with realistic titanium Dynamic Island iPhone frames for apps and iPhone 16 / 16 Pro / 16 Pro Max presets; one-click fullscreen stays synced to sidebar resizing with proper z-index layering and keyboard focus trapping.
- **Native iOS In-Frame Presentation Transitions**:
  - Keeps a single stationary phone shell during Present mode with parallax push/pop slides, bottom-bar tab crossfades, and per-button press bounce; tightened `picker.js` tab detection, fetch/rapid-switch race handling, and `prefers-reduced-motion` behavior.
- **168 Interactive Components & Skill Reference Upgrades**:
  - Added 11 offline live components (157 → 168): 10 MIT `ui-moments` micro-interactions plus `ios-pill-tabbar`.
  - Updated `skills/ui-design/references/app.md` (native iOS craft defaults & WCAG ≥ 4.5:1 muted gray) and `craft.md` (explicit anti-AI-slop rules with carve-outs for themed style cards and specialized formats).

---

<a id="v261"></a>
## [v2.6.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.6.1) (2026-12-08)

**会话级设计台开关与触发词收紧（#37）/ Per-Session Design Studio Toggle & Stricter Trigger Rules (#37)**

- **会话输入框左下角新增「设计台」开关（会话级隔离）**：
  - 在 DSH 输入框左下角工具栏新增 `● 设计台` 开关按钮，默认开启，仅作用于当前会话，不影响其他并行对话。
  - 关闭当前会话后四层能力同步停用：模型不再看到 13 个设计台工具（彻底省掉工具定义 Token 消耗）、`ui-design` Skill 从当前会话可用列表移除、不再拦截消息自动弹侧栏、不再自动打开预览；重新点开或在侧栏主动发起标注 / 选元素 / 新建 / 发送设计修改时自动恢复，并等待服务端确认后再入框或发送。
  - 关闭状态按会话独立落盘持久化（`~/.dsh/cache/dsh-design-studio-disabled/`），跨实例与重启保持一致、会话归档时自动清理；首帧状态未确认前禁用按钮并显示中性灰点防误触。
- **收紧 `ui-design` Skill 与设计模式触发条件**：
  - 明确日常直接修改已有前端工程代码或样式时，除非用户明确要求先做设计稿 / 原型 / 视觉方案，否则直接改代码，不再默认套用 `ui-design` 流程。
  - 同步优化设计模式提示词，当本会话已关闭设计台时尊重关闭状态，不再要求模型调用已停用工具。

- **Per-session Design Studio toggle in the composer bar**:
  - Added a `● Design Studio` (`● 设计台`) toggle button in DSH's bottom-left composer toolbar (`conversation.input.left`), enabled by default and strictly scoped to the active session.
  - Turning it off disables all 4 layers for that session only: hides all 13 Design Studio tools from the model (zero tool-schema token overhead), removes the `ui-design` skill from the session's skill list, skips `agent/pre-step` auto-open interception, and suppresses preview auto-open; turning it back on—or triggering explicit sidebar design actions (markup, pick, new design, text edits)—restores the session through a serialized queue and waits for server confirmation before inserting or submitting.
  - Persists per-session disabled markers atomically under `~/.dsh/cache/dsh-design-studio-disabled/`, cleans them up on session archive, and keeps the button disabled with a neutral dot until initial state confirmation.
- **Tightened `ui-design` skill & Design preset triggers**:
  - Clarified `ui-design` trigger rules so routine edits to existing frontend codebases edit code directly instead of loading the mockup workflow unless explicitly requested.
  - Updated `preset-design` instructions to respect the disabled session toggle instead of telling the model to call disabled tools.

---

<a id="v260"></a>
## [v2.6.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.6.0) (2026-12-06)

**一条常驻顶栏平级导航、模板三步试用流与存放位置可控、排版级样式面板、微交互组件增至 157 / Unified Top Bar, 3-Step Template Trial Flow, Typography-Grade StylePanel & 157 Components**

- **一条常驻顶栏平级切换 + 卡片视觉统一**：
  - 去掉盖在画布上的全屏首页弹层与双顶栏跳动；`[当前项目]` 与 `[首页 / 素材库 / 我的]` 留在同一条 52px 顶栏平级切换（画布上毛玻璃浮顶、浏览页实底，点项目页签直接回画布），360 / 560 / 640 / 1000 宽窄屏全适配且图标清晰可见。
  - 首页、素材库与「我的 › 设计」统一圆角卡片外框，类型、页数、时间/行业拆为小圆角标签框，扫一眼更利落；多屏封面截图失败时服务端直接回退市场封面 Buffer，彻底杜绝裂图。
- **模板三步开始 + 试用态 + 存放位置可控**：
  - 浏览（去「精选」角标与卡片直接安装）→ 快速预览 / 详情 → 点「用这个开始」落地；支持动态两级筛选菜单（浅/深色、行业、风格）和窄侧栏自适应两行搜索栏。
  - 新建与模板预览均明确展示「存到：当前项目（xxx）/ 默认（DSH 设计）」，支持每套模板独立自定义目录（含桌面文件夹选择器、相对路径与 `~` 展开，路径非法留在预览不丢状态）。
  - 用模板开始后默认进入「试用」态：首屏即带沙盒、不污染首页「最近设计」、不往聊天输入框塞提示词；在「我的 › 设计 › 试过的模板」或顶栏/通知条一键「保留」，真正改文件或让 AI 修改当前设计时自动转正。
- **排版级 StylePanel（Wave 2）**：扩展至 27 项样式属性、5 大分组（文字 / 颜色 / 间距 / 边框与阴影 / 布局与尺寸），支持本页 `<style>` 规则改写、单行还原与选中操作条直接进入。
- **组件库扩充至 157 个（Wave 3）**：新增 25 个 MIT 旗舰微交互与动效背景组件（132 → 157），新增 `bg`（背景）分类并补齐深浅双主题预览。

---

<a id="v250"></a>
## [v2.5.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.5.0) (2026-12-05)

**全链路 Token 大瘦身、拖侧栏自动缩放修复、打开现有项目（含 React 19 定位）、Flutter 交接与 Home Assistant 模板 / End-to-End Token Diet, Sidebar Auto-Zoom, Open Existing Project (React 19), Flutter & Home Assistant**

- **全链路 Token 大瘦身（升级即生效，不改默认开关）**：
  - 13 个内置工具定义压缩 **49.0%**（11,816 → 6,029 字符），标准模式与设计模式每轮对话均直降开销。
  - `SKILL.md` 拆为两层按需加载，主文件压缩 **65.1%**（19,170 → 6,697 字符），细则迁入 `references/craft.md`、`workflow-extra.md`、`homeassistant.md`（0 断链、0 规则丢失）。
  - `look_design` 默认仅截当前选中/聚焦屏（多屏按需传 `screens`），长边降至 1024px、单次最多 4 张、问题局部图最多 2 张。
  - `read_design_changes` 超过 4KB 文本返回路径摘要，二进制文件仅返回元数据（不再内联 base64）。
- **拖侧栏分隔条自动缩放修复**：彻底修复舞台切换分支导致 `ResizeObserver` 失联、滚轮/拖动平移误锁死「跟随宽度」状态，以及小屏设备在宽侧栏被压死 100% 三处问题（嵌入式小屏自动放大至 180%，手机/小程序/邮件至 135%，大画幅与 4 屏以上维持 100% 零闪屏）。
- **打开现有项目改 UI + React 19 源码定位**：侧栏「+」与「更多」菜单新增 **「打开现有项目」**（桌面选目录与网页手输路径均自动识别），按能力分流前端热重载、微信原生小程序、Flutter、React Native 与嵌入式工程；`picker.js` 补齐 React 19 `_debugStack` / `_debugOwner` 业务源码文件定位（自动过滤打包 chunk，兼容 React 18 `_debugSource`）。
- **Flutter 转代码交接 + Home Assistant 仪表盘模板**：`handoff_design` 与转代码面板原生支持 **Flutter（Dart）**（`pubspec.yaml` 识别、`ThemeData` 映射、离网 `--no-web-resources-cdn` Flutter Web 与模拟器截图验收）；公共画廊同步上架 **2 套 Home Assistant 标杆模板**（全屋中控屏 3 屏 + 能源与储能面板 2 屏，模板库 106 → 108）并配套 `references/homeassistant.md`。

- **End-to-End Token Diet**: Slimmed all 13 tool schemas by **49.0%** (11,816 → 6,029 chars); split `SKILL.md` into a two-layer loader (**-65.1%**, 19,170 → 6,697 chars); `look_design` now defaults to the selected/focused screen (1024px cap, max 4 shots / 2 crops); `read_design_changes` summarizes >4KB text and returns metadata only for binaries.
- **Sidebar Auto-Zoom Fixes**: Fixed `ResizeObserver` detachment across stage branches, pan gestures locking width-follow, and small viewports capped at 100% in wide sidebars (embedded up to 180%, phone/mini-program/email up to 135%, desktop/web & >4 screens capped at 100%).
- **Open Existing Project + React 19 Source Locator**: Added **Open existing project** (desktop picker & web path input) with capability-aware routing across web dev servers, native WeChat Mini Programs, Flutter, React Native, and embedded HMI projects; `picker.js` resolves React 19 business source files via `_debugStack`/`_debugOwner` while filtering bundled chunks.
- **Flutter Code Handoff + Home Assistant Dashboards**: Native **Flutter (Dart)** support in `handoff_design` (including offline `--no-web-resources-cdn` Flutter Web & simulator screenshot workflows) plus 2 Home Assistant dashboard templates in `dsh-design-gallery` (106 → 108 templates) and `references/homeassistant.md`.

---

<a id="v240"></a>
## [v2.4.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.4.0) (2026-12-04)

**内置单色图标库与嵌入式 HMI 全套体系 / Built-in Monochrome Icon Library & Embedded HMI Suite**

- **内置单色图标库（`find_icons` / `use_icons`，0 界面侵入）**：新增 **1,506 个** Tabler & Phosphor 单色矢量图标（刻意避开常见 AI 模板风），随包内置 **110 个** 统一线宽离线核心图标（47KB，断网即用），扩展库按需从 `dsh-design-icons` 下载并逐件 SHA-256 校验；自动无损合并写入 `icons.svg`，全品类通用且原生支持导出 LVGL 单色 A8 与 QML PNG。
- **嵌入式 HMI 风格与 Skill 全面升级**：保持 2.0 壳子与 20 张内置风格卡不变，新增 **5 套** LVGL 原生可画工控风格（工控暗钢、智控哑光夜、临床监护、深灰家电、高对比 OLED），替换原本的白底网页后台默认风格；重写 `embedded.md` 补齐 5 大硬件屏版式范式，禁掉网页圆角浅底图标套路。
- **组件库新增「嵌入式 / HMI」分类（122 → 132）**：新增圆弧仪表、设备状态栏、分级报警条、旋钮焦点框、工控数字键、温控调节环、参数步进器、液位刻度柱、实时波形窗、工业拨动键 10 个 LVGL 友好可交互组件。
- **公共画廊同步上新**：画廊新增 **4 张**工控风格卡与 **6 套**嵌入式 HMI 标杆模板（数控 800×480、温控方屏 480×480、医疗监护 1024×600、充电桩 800×480、咖啡机 480×272、便携 OLED 表 240×240），且单屏打包自动保留 `ATTRIBUTION.md` 图标署名。

---

- **Built-in Monochrome Icon Library (`find_icons` / `use_icons`, zero UI bloat)**: Ships **1,506** curated Tabler & Phosphor monochrome SVG icons (110 uniform-stroke Tabler icons baked in at 47 KB for instant offline use; 1,396 extended icons fetched on demand from `dsh-design-icons` with per-file SHA-256 verification). Losslessly merges `<symbol>` entries into `icons.svg` and exports natively to LVGL A8 C arrays and QML PNGs.
- **Authentic Embedded HMI Styles & Craft**: Preserves the 2.0 workbench shell and 20 built-in style wall cards while adding **5** LVGL-safe embedded HMI styles (Industrial Steel, Smart Panel Matte, Clinical Monitor, Appliance Graphite, High-Contrast OLED), replacing the mismatched light web SaaS default and upgrading `references/embedded.md` with 5 hardware screen layout archetypes.
- **10 Live Embedded HMI Components (122 → 132)**: Added the **Embedded / HMI** filter to **Library → Components** with 10 LVGL-faithful interactive widgets (Arc Gauge, Status Bar, Alarm Banner, Rotary Focus, Industrial Numpad, Thermostat Ring, Stepper Param, Tank Level, Waveform Scope, Rocker Switch).
- **First Embedded Gallery Pack & Attribution Preservation**: Published **4** HMI style cards and **6** multi-screen embedded templates to the shared gallery, and ensured single-screen packs retain `ATTRIBUTION.md` when present.

---

<a id="v230"></a>
## [v2.3.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.3.0) (2026-12-02)

**设计规范统一更名与 0 Token 可视化编辑器 / Unified Design Guidelines & Zero-Token Visual Editor**

- **统一更名为「设计规范」**：全界面与文档将原「设计系统 / 品牌」统一更名为「设计规范」（英文统一为 Design guidelines / Guidelines），「整套主题」内的「规范与组件」更名为「规矩与组件」，与「设计规范」区分更清楚；底层命令与旧目录完全兼容。
- **0 Token 可视化新建与编辑**：在「整套主题 › 设计规范」与「我的 › 设计规范」均支持从零新建或直接修改已有规范，可视化调整 7 项核心色（支持 6 位实时预览 / 3 位失焦展开与非法色值拦截）、18 款内置商用字体真实 `@font-face` 渲染预览、5 档圆角预设（市场规范自动隐藏不支持的胶囊档）、文字说明（`DESIGN.md`）以及实时迷你样张，全程本地写入不耗 Token。
- **完整管理动作与防丢保护**：支持直接打开规范样张（`components.html`）、复制一份（保留市场规范署名与隔离属性）、在目录打开、就地二次确认删除（告别浏览器原生弹窗）；未保存改动或保存中切换页签、点顶栏/底栏操作或按 Esc 均会先拦住提醒，并支持按字段保留草稿。

---

- **Unified "Design guidelines" naming**: Renamed "Design system / Brand" across the UI and docs to **Design guidelines** (**Guidelines** in tabs/menus), and renamed the theme drawer section to **Rules & components** for clarity, keeping full backwards compatibility with existing tool names, chat chips, and `~/.dsh/design-systems/`.
- **Zero-Token Visual Guidelines Workbench**: Create custom guidelines from scratch or visually edit saved ones from both **Theme › Guidelines** and **Mine › Guidelines**—tweak 7 core colors (with live 6-digit / blur-expand 3-digit hex validation), preview bundled commercial fonts with real `@font-face` rendering via `GET /api/fonts?id=`, pick radius presets (market-safe 4-preset cap), edit `DESIGN.md` notes, and inspect a live mini specimen with zero AI token cost.
- **Full management & unsaved-edit guards**: Open full specimen (`components.html`), duplicate (preserving market attribution and sandbox), reveal in folder, and delete with inline confirmation; dirty-edit and in-flight-save guards protect drafts across tab switches, drawer/panel closes, and Esc presses, with per-field draft merging on concurrent cache refreshes.

---

<a id="v221"></a>
## [v2.2.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.2.1) (2026-12-01)

**素材库吸顶导航、回到顶部与统一刷新 / Sticky library bar, back-to-top and unified refresh**

- **二级导航栏吸顶冻结**：浏览素材库（模板、风格、组件、设计系统）和「我的」列表时，顶行页签、搜索和排序选项吸顶固定（滚动后浮现毛玻璃底线，宽栏筛选芯片随列表滚走不占视口，窄矮屏菜单按剩余可视高度自适应滚动）。
- **点当前导航回顶 + 回到顶部按钮**：再次点击当前激活的一级或二级页签即可平滑回顶（素材详情页点一级「素材库」先退回列表）；向下滚动超过 320px 后右下角浮现圆形「回到顶部」按钮，适配深浅色、浮动对话条与减弱动效。
- **统一刷新入口**：模板、风格、设计系统三个市场页签统一从右上角选项菜单内刷新并显示更新时间，移除了模板和设计系统列表上方多余重复的独立刷新按钮；风格墙首次加载失败时也保留菜单重试入口。

---

- **Sticky secondary navigation**: In Library (Templates, Styles, Components, Design systems) and Mine, the tabs/search/options row stays sticky with a frosted divider on scroll while wide filter chips scroll with the list; compact menus dynamically cap height to the visible viewport.
- **Tap active tab to scroll to top + floating Back-to-top button**: Tapping an active primary or secondary tab smoothly scrolls to top (tapping Library from a detail page returns to the list first). A circular Back-to-top button fades in past 320px, respects reduced motion, and clears the floating chat bar.
- **Unified refresh**: Templates, Styles, and Design systems now all refresh consistently from the top-right options menu (with last-updated status and retry on initial failure), removing the redundant standalone Refresh button above lists.

---

<a id="v220"></a>
## [v2.2.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.2.0) (2026-12-01)

**Resumes, forms and certificates, dashboards; open-source templates keep their license**

- **Three new design types.** **Resume** and **Forms & certificates** (invoices, quotes, receipts, certificates) are A4 pages: portrait A4 by default, and certificates can be landscape (`<meta name="dsh-design" content="document 1123x794">`). On the canvas they look like sheets of paper, and PDF export gives real A4 pages. **Dashboard** is a 1920×1080 data wall that also comes in 2K and 4K. All three are under **More** in **New**.
- **Open-source adaptations in the gallery.** Templates adapted from projects under MIT, Apache-2.0, BSD-2/3-Clause, ISC or CC BY 3.0 can be installed and shared. They keep the original license, a link to the source (`derivedFrom`) and an `ATTRIBUTION.md` file. Repackaging or sharing them can't switch the license to CC0, and this also holds for a single exported screen or an older version. Gallery entries that need these features only appear in 2.2.0 or later.
- **Safer attribution files and source links.** `ATTRIBUTION.md` in an adapted template must be plain Markdown: no HTML, images or script links. Source links can't carry an email address or phone number.

---

<a id="v211"></a>
## [v2.1.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.1.1) (2026-11-30)

**Picked elements reach the chat again; no blank Alt+Tab cards on Windows**

- **Picked elements reach the chat again (#34, thanks @Xiaolong145682).** After following a link in the preview, or after the file changed while showing all states side by side, **Add to chat** could keep saying the page had changed even right after picking. Picks are now checked against the page they came from. If some picks really are out of date, the fresh ones still go in and a note says how many were left out. The error message no longer covers the pick bar's button.
- **No blank Alt+Tab cards on Windows (#35, thanks @781316853).** Edge listed the plugin's hidden screenshot pages in Alt+Tab, and once a page closed its card stayed blank and could not be opened. The plugin now starts Edge with that listing turned off (checked on Windows 11 with Edge 145), and closes the browser gently instead of force-killing it.

---

<a id="v210"></a>
## [v2.1.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.1.0) (2026-11-29)

**122 components, blank cards fixed, and clearer tabs**

- **Blank component cards, fixed.** In the DSH desktop app many cards in Library › Components could stay empty. They now draw reliably.
- **83 more components (122 in total).** New: app screens, mini program and shop pieces, web sections and charts, plus more small interactions. Try one right in its card, then **Add to chat** and the model builds it into your design.
- **New categories:** App UI, Mini programs & shop, Web, Charts.
- **Easier to tell tabs apart.** The Home / Library / Mine tabs, the Library tabs and the filter chips now have icons or color, stronger contrast and a visible keyboard focus.
- **Lighter to scroll.** Only components near the screen are loaded.
- **Credits.** Many new components are adapted from MIT-licensed projects, including WeUI, TDesign Miniprogram, Vant, Framework7, Konsta UI, HyperUI, daisyUI, Charts.css, cmdk and UI Moments. Full notices are in THIRD_PARTY_NOTICES.md.

---

<a id="v201"></a>
## [v2.0.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.0.1) (2026-11-29)

**2.0 screenshots and a roomier pick bar**

- The README images, the demo GIF and the showcase sample now show the 2.0 interface. The DSH plugin page shows them after you update.
- After you pick elements, the bar's button was squeezed and its text ran into the dot in front of it. It now reads "Add to chat (1)" and fits.

---

<a id="v200"></a>
## [v2.0.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.0.0) (2026-11-29)

**2.0: a new home, a library you can try on, and a calmer canvas**

The studio is rebuilt around three pages and one consistent way of working: pick something, add it to the chat, say what you want.

- **Three pages.** **Home** shows your recent designs and a **New** card: pick a type (web, app, mini program, poster, slides, roadmaps & diagrams, embedded screen…) and **Add to chat**. **Library** has templates, styles, 39 motion components and design systems. **Mine** keeps your designs, favorites and brands. The ＋ in the top bar opens HTML files, design folders, design packages, reference images and brands.
- **Try a style on.** In Library, **Try on** restyles your current design right away so you can see it before asking the model; **Rules & components** shows a design system's rules and parts.
- **Add to chat, everywhere.** Every button that hands something to the model now says **Add to chat** and puts a chip in the input. Nothing is sent until you send.
- **Embedded screens.** A new type for microcontroller and embedded Linux screens, with common screen sizes. Turn a design into LVGL (C) or Qt Quick / QML; the plugin compiles it, renders it and compares it with the design screen by screen, and exports icons in the format the code needs.
- **A calmer canvas.** One top bar; the toolbar under the canvas is the same height as the chat input, lines up with it and stays on one row at any width (on a narrow sidebar, Versions and zoom move into the ⋯ menu). Page setup with several devices side by side; drop files onto any page.
- **Undo everywhere.** ⌘Z / ⇧⌘Z undo and redo text edits, style changes and page setup. Changed values get a dot; **Restore to …** puts back one value, **Restore all** puts back everything.
- **Easier to start.** A two-step tour the first time, soft transitions between pages and popovers, and new illustrations for empty states.
- **Cleaner wording.** Plain labels in Chinese and English, no more decorative middle dots, and proper English plurals.
- **Where things moved.** Submit to gallery is in a Mine › Designs card's ⋯ menu. HTML demo and design ZIP are under Export. Refresh, Open in browser and Open HTML are under Page setup › More. "Two more takes" is in a screen's ⋯ menu. Single-key shortcuts are now V (select screen), H (pan), T (text) and P (draw); every other tool is in the toolbar and in the command palette (⇧⌘K), which now only finds commands.
- **Upgrading from 1.x.** Your designs, versions, settings and saved frames carry over, and messages you sent before still show as chips.
- Motion components adapted from Magic UI, SpinKit, Vaul and Sonner (MIT); see THIRD_PARTY_NOTICES.md.

---

<a id="v150"></a>
## [v1.5.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.5.0) (2026-11-25)

**Clearer names everywhere, and roadmaps right on the home page**

The interface now uses the plain words you'd expect from a design tool, and technical roadmaps for grant proposals are one click away.

- **Roadmaps & diagrams on the home page.** The type row now shows **Roadmaps & diagrams** (路线图·导图) by default. Pick it and a second row appears: Technical roadmap (grant proposal), Research framework, Architecture, Mind map and Product roadmap. Each one swaps in its own example, and the choice is passed to the model with your request. Grant-proposal roadmaps and research frameworks keep the bold "proposal" style by default.
- **Renamed controls (Chinese UI):** 体检 → 检查, 试用 → 演示, 改字 / 调样式 / 画笔 → 文字 / 样式 / 标注, 外观 → 主题 (全局样式 / 微调 / 风格 / 品牌), 业务标注 → 需求说明, 套外框 → 自定义外壳 (外框库 → 外壳库; the phone / browser ring is now 设备框), 画幅 → 尺寸, 单看 → 单页查看, 公网链接 → 在线链接（测试版）, 手机看 → 手机预览, 和做出来的比 → 还原度对比 (卷帘 / 叠加 / 并排 / 差异高亮 / 差异框), 打成 zip → 导出设计包, 每页取景 → 截取方式 (当前可见区域 / 完整长页 / 自定义高度), and the home tab 开始 → 首页.
- **Renamed controls (English UI):** Play → Present, Draw → Annotate, Look → Theme (Global styles / Tweaks / Restyle / Brand), Canvas size → Size, On phone → Phone preview, Public link → Online link, Compare with build → Visual diff (Actual page, Difference, Diff boxes), Save as zip → Export design package, Start → Home.
- **Old names still work.** Searching an old name in the command palette (体检, 外观, 画笔, Play…) still finds the command, and messages you sent before this update are still recognised as chips.
- The model is told to use the new names when it talks to you. README and the feature guide use the new names too.

---

<a id="v141"></a>
## [v1.4.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.4.1) (2026-11-25)

**Design workbench works when DSH is opened from a LAN IP or a domain**

- **Fix (#32, thanks @nohappiness):** on DSH 0.2.3 pre-releases, opening DSH through a LAN address, a reverse proxy or a domain made the whole design workbench show "can't reach the preview" — every plugin API call was refused because the plugin only trusted local connections. The plugin now accepts requests that DSH's own web server has already signed in and checked.
- Only the owner is let in: any other identity DSH may add later is refused, even from this computer.
- Older DSH versions and opening DSH at `127.0.0.1` / `localhost` behave exactly as before.

---

<a id="v140"></a>
## [v1.4.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.4.0) (2026-11-25)

**Real components: write a shared part once, every screen follows**

Parts that repeat across screens — tab bars, top bars, cards — can now be real components (#30, step 1).

- **Plain-HTML components.** Put a component in `components/<name>.html` and use it on any screen as `<c-name>`. Parameters with defaults (`{{title | Untitled}}`), `data-if`, one `<slot>`, and `:param="mock.path"` bindings to mock data are supported. The plugin expands components on the server before the page reaches the browser or any export, so what you export is still plain HTML that opens offline.
- **Change one, all follow.** Editing a component file refreshes every screen that uses it — on the canvas, in thumbnails, remote view, exports and version history.
- **The model uses them on its own.** When it builds a multi-screen design it pulls repeated parts into components; you can also ask it to convert an existing design. `preview_page` and `check_design` list the available components and their parameters.
- **Clear errors.** A broken component shows as a red box in the preview with the reason; `check_design` reports the file and line; formal exports (images, PDF, PPT, HTML demo, public link) refuse to ship a broken component, and an HTML demo refuses images bound to a component that are missing from the design folder.
- **Editing on component screens.** Text edits and style tweaks on a screen that uses components are handed to the model, so the change lands in the right file (component or page).
- **Build as code** lists each component with its parameters and the mock fields it reads.
- Sharing to the design market, frames and named slots come in a later step; designs without `components/` work exactly as in 1.3.0.

---

<a id="v130"></a>
## [v1.3.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.3.0) (2026-11-24)

**Built-in font library: 18 free, commercially usable web fonts**

Pick real typography in the Look panel or ask the model to use one — no external CDN links needed (#31).

- **18 SIL OFL 1.1 web fonts.** 9 Chinese fonts (Noto Sans SC, Noto Serif SC, Smiley Sans, ZCOOL KuaiLe / QingKe HuangYou / XiaoWei, Ma Shan Zheng, Zhi Mang Xing, Long Cang) and 9 Latin fonts (Inter, Space Grotesk, Outfit, Fraunces, Instrument Serif, DM Serif Display, Bebas Neue, JetBrains Mono, Caveat). Packaged separately as `dsh-design-fonts` (~19 MB) and downloaded on demand the first time a library font is used. Chinese fonts are subset to the 6,763 common GB2312 characters (Smiley Sans is shipped untouched from the official v2.0.1 WOFF2 due to Reserved Font Names).
- **Look panel font picker.** Click any font row in the Look panel to browse the font library (with live previews) or fonts installed on your computer. Switching updates the canvas immediately; saving copies the `.woff2` file into the design's `dsh-fonts/` folder and manages the `@font-face` block automatically.
- **`use_fonts` tool.** Ask the model for a specific look (e.g. brush calligraphy headlines, editorial serif, trendy poster) and it calls `use_fonts` to place the font file, write the managed `@font-face` block, and update the target CSS variable.
- **Exports, remote view, history and sharing.** Single-screen HTML, full HTML demos (per-screen inline budget raised to 48 MB, with a clear list if any file is too big to fit) and remote view inline the library fonts. History snapshots skip `dsh-fonts/` and serve cached fonts when viewing older revisions. Sharing / gallery zips strip the managed font block and fall back cleanly to system fonts (since the gallery does not accept font binaries).
- **Design check and handoff.** `check_design` warns if a design references a library font without its `@font-face` block or if a `dsh-fonts/` file is missing. Build as code lists every library font with its official upstream link so teams can swap in full fonts for production.
- Designs that don't use the font library work identically to 1.2.0.

---

<a id="v120"></a>
## [v1.2.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.2.0) (2026-11-24)

**Mock data: prototypes whose clicks really change things**

For big clickable prototypes where one global stage or role changes many pages (#30).

- **Mock data.** Ask for a prototype whose clicks really change things, and the model writes `mock.json` in the design folder as the data source and binds the pages to it with `data-mock-*` attributes: show a value, show or hide a block, repeat a list, change data on click, two-way bind an input, reset. Changes stay across pages and reloads, and screens open side by side on the canvas update together.
- **Global stage or role.** `<meta name="dsh-states" … data-mock="user.stage">` makes a page's state follow the data, so "Accept offer" switches every page to its on-site look at once. Picking a state from the state menu still shows that state; links without `?state=` go back to following the data.
- **Data panel.** **Data** in the bottom bar shows the data as a tree: edit any value in place, add or remove list items, reset, or save the current data as the new initial data (written back to `mock.json`; if the file changed meanwhile, nothing is overwritten).
- **Design check and handoff.** The design check reports fields a page uses but `mock.json` doesn't have (hidden areas, optional fields and empty checks are not reported) and mistyped bindings. Build as code describes the data as initial state plus a global store, with the fields each screen uses.
- **Exports.** The HTML demo carries the data once for all screens, with a Reset data button; local images referenced in the data are packed in (an image or a `mock.json` too big to fit stops the export with a clear message). Remote view, zip, share and submit include `mock.json` too.
- Designs without `mock.json` work as before.
- The built-in skill tells the model when and how to use it. Tried with DeepSeek V4.1: asked for a five-screen app with two stages, it bound every page to `mock.json`, made the pages follow the stage, and didn't fall back to its own localStorage code.

---

<a id="v110"></a>
## [v1.1.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.1.0) (2026-11-23)

**Interactive prototypes: page states, back links, consistent parts**

For big clickable prototypes with many pages (#30).

- **Page states.** The different looks of one page (empty list, with data, paid, error) now live in one file instead of extra screens. Declare them with `<meta name="dsh-states" content="default:With data, empty:Empty list">`, write the differences as CSS on `[data-state="empty"]`, and link to a state with `orders.html?state=empty`. A state button appears next to the screen name on the canvas: switch states there, or lay all states side by side. In single view it sits in the title bar. Play, phone view and the HTML demo follow state links, the design check measures every state, Export can make one page per state, and Build as code describes the page as one component with states.
- **Back links.** Write a back arrow as `<a href="home.html" data-back>`: in Play, phone view and the HTML demo it goes back to wherever you came from, and uses `href` only when there is no previous screen.
- **Consistent parts.** When the same part (a card, a button) is styled differently in several screens' own `<style>`, the design check shows a separate heads-up, not counted as a problem. Click it to ask the model to move one version into the shared `app.css`. Older designs can show it too.
- Frames: the design check no longer reports a saved frame as changed when a newer Chrome names `flex-end` as `flow-end` (it can switch between the two from one launch to the next).
- The built-in skill now tells the model to use all three. Tried with DeepSeek V4.1 Flash: asked for a four-screen food delivery prototype, it wrote the empty list and the paid order as states, linked them with `?state=`, marked its back arrows, and fixed the one part the check flagged.

---

<a id="v102"></a>
## [v1.0.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.0.2) (2026-11-23)

**Smoother single view, smarter Auto style, fewer false overlap warnings**

- Auto style now listens to how you describe the feel: "cute", "minimal", "playful", "retro" (and 可爱 / 简约 / 清新 / 活泼 / 复古) pick the matching style card before the topic does, so "a cute habit-tracker app" no longer gets the neon sports card. Saying you don't want a feel ("not too cute", "不要太可爱、卡通") falls back to the topic as before. The random fallback no longer hands out the sports card.
- Single view: flipping to another screen no longer flashes a blank placeholder. The current screen stays underneath until the next one is ready, then slides away.
- After a refresh, the project name in single view shows the product name you saw before, instead of the lowercase folder name or the long page title.
- Build as code: the "Build with" list no longer shows React + Vite twice when the target folder is already a React + Vite project. The step bar now moves forward: "Model builds" once the handoff package is written, "Compare" once that turn finishes and screens have been compared. If anything is unclear (stopped, error, DSH restarted) it stays on step 1 as before.
- Design check: pinyin set tightly above big characters (as in some lesson slides) is no longer reported as overlapping text. Text that really overlaps is still reported.

---

<a id="v101"></a>
## [v1.0.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.0.1) (2026-11-23)

**Shortcuts keep working with the studio open in several sessions**

- Fixed: with the studio open in two DSH sessions, if the other session's studio was left on Home, the library or the command palette, single keys (V T S P R L C), ← → in single view and Esc stopped working in the studio you are looking at. Each studio now only checks its own panel.
- Esc pressed in another session, in the other half of a split sidebar, or while the right sidebar is collapsed no longer quits unsaved Style / Text edits, Select, Compare or Play in a studio you can't see.

---

<a id="v100"></a>
## [v1.0.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v1.0.0) (2026-11-22)

**A new look: aurora UI, one bottom dock, command palette**

- New title bar: logo = home · project name ▾ (type, size, sizes) · screen switcher · Share / Export / Build as code
- One bottom dock: Ask · Select · Text · Style · Draw · Play · Look · Check; while the model works it turns into a status capsule with a timer and Stop
- Every panel (Look, Check, Style, Versions, Export, Share, Build as code) is one drawer that slides up; only one is open at a time
- Command palette: ⇧⌘K (Ctrl+Shift+K on Windows), registered in DSH Settings → Shortcuts when DSH supports it; single keys V T S P R L C and ← → on the canvas
- Home has four tabs: Start, Gallery, My work (+ frames), Inspiration; a big prompt box, "pick up where you left off" and templates
- Help text moved into a small "?" next to each title (hover to read, click to pin); truncated text shows in full on hover
- Motion: new screens fade in, an aurora ring while the model works, a flash when done, zoom into a single screen and back, page flips, ripples on select; "reduce motion" keeps only fades
- Clear empty states and error cards (this screen won't open → retry / ask the model)
- Frames: Delete moves a frame to the library's trash (cleared after 30 days); rename; show in folder
- Many fixes found while reviewing 1.0: Esc order in menus and the library, IME input, undoing text edits, "Use this take", phone preview state, versions across projects

---

<a id="v0290"></a>
## [v0.29.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.29.0) (2026-11-21)

**Hand edits reach the model (#28); export every screen (#29)**

- #28: when you edit a design by hand in the sidebar (adjust style, edit text, sliders, restoring a version), the model gets a note before its next step (DSH agent/pre-step): what changed, re-read the files, don't undo it; the step shows "The user hand-edited the design (N edits)"
- Adjust style → "Apply to all screens": when the style comes from a shared .css rule, the change goes into that rule so every screen updates (on by default when every screen uses that class on the same kind of element); inline values that would still win are cleared on the selected element, `!important` rules are kept important
- HANDOFF.md lists the versions you tuned by hand and says the inline styles are yours; the design skill and design-mode persona say to re-read files before editing or building into the project
- #29: PDF, PowerPoint, the HTML demo and the public link include screens hidden from the sidebar (over 60), in the order they were made, up to 1000 per export, with "Capturing 120/400…" progress; the sidebar canvas and showcase still use the shown screens
- Large PDF/PPT exports are sent in batches; a lost or mismatched batch now fails cleanly instead of producing a short file

---

<a id="v0280"></a>
## [v0.28.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.28.0) (2026-11-20)

**Public link for the HTML demo (#27, experimental)**

- Export → "Public link (beta)": puts the clickable HTML demo on a temporary public URL through a Cloudflare quick tunnel (trycloudflare.com), with a QR code; opens in WeChat or any browser, no same Wi-Fi needed
- Only that one demo is served (random 24-character path; everything else returns the same 404); it shares the screens listed when the link is created, edits to them show up on refresh, screens added later are not shared
- Closes after 2 hours, on Stop, when the session switches to another design or is archived, and when DSH quits or is killed; shows "Reconnecting" while cloudflared reconnects and closes if it is not back within 90 seconds
- Needs cloudflared: uses one already installed (or the Mobile plugin's), or downloads the official release on click (cancellable; gives up after 30 seconds without progress)
- Tests: test/test-tunnel.mjs (fake tunnel), e2e with a real tunnel (E2E_REAL_TUNNEL=1) including archiving the session

---

<a id="v0270"></a>
## [v0.27.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.27.0) (2026-11-20)

**0.27.0: export the whole design as one HTML demo (#26)**

- Export → "Clickable HTML demo": every screen packed into one .html (styles, images, icon sprites inlined), saved in the design's exports/ without overwriting; opens with a double-click, works offline, no AI
- Player: phone / tablet / browser frame (toggle), screen picker, ← → keys, full screen; phone designs opened on a phone fill the screen with a small top handle
- Links, data-href / data-to, onclick and script navigation switch screens; the page's own click handlers run first (preventDefault respected); in-page anchors and hash-based tabs keep working; outside links open a new tab
- Library (strict) screens keep their CSP and stay cross-origin; light/dark, canvas size, history version and unsaved Adjust values are fixed as shown in the sidebar
- Compare with build: retry once when the preview auto-refresh reloads the page mid-capture
- Tests: test/test-htmlpack.mjs (pack + real browser from file://), e2e export

---

<a id="v0260"></a>
## [v0.26.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.26.0) (2026-11-18)

**0.26.0: compare the design with the built page in the sidebar (#25)**

- "View comparison" (after compare_design, or Export → "Compare with build"): design and the real page together as Split (drag line), Overlay (opacity, Invert) or Side by side, scrolling in sync
- The real page goes through the studio's preview server (dev-server proxy with HMR; local HTML via the file server, root lifted for ../ assets within the session folder)
- Framed designs: the real page covers only the main slot (same measurement as compare_design, lib/slot.js)
- Score and red boxes from the last comparison (kept per design folder, lib/impl.js); click the score for the image; "Compare again" at the current size and theme; boxes hide when either side scrolls away from the top
- Clicking through to another page in the real app offers "Compare this page"; outside links, scripts and forms are not followed inside the comparison
- New endpoints /api/impl, /api/implcmp, /api/implshot; addresses limited to this computer, not the design itself or studio/DSH ports, no https
- Tests: test/test-impl.mjs (records + picker sync in a real browser), implLayout / implAwayUrl, implServe, e2e ⑨y2

---

<a id="v0253"></a>
## [v0.25.3](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.25.3) (2026-11-18)

**调样式能复制颜色，套了外框的设计能和真插件比**

- **调样式能复制颜色**（#24）：「文字」「背景」那行右边多了「复制」，点一下把色值复制走（`#RRGGBB`，半透明的是 `rgba(…)`）；用的是设计变量也复制它的实际颜色。
- **套了外框的设计，转成代码后比得准了**（#25）：用「DSH 插件」或外框库的外框出的设计，`compare_design` 现在只比外框里的主体那块，做出来的页面按那块的尺寸打开，外框不再算成差异；交接说明也写清外框是宿主画的、不用做。真插件自己也套了同一个外框时，可以让它整屏比。

Copy colors in Adjust style; framed designs compare properly

- **Copy colors in Adjust style** (#24): the Text and Background rows have a Copy button that copies the color (`#RRGGBB`, or `rgba(…)` when translucent); a design token copies its actual color.
- **Framed designs compare properly after turning them into code** (#25): for designs made with the DSH plugin type or a frame from the frame library, `compare_design` now compares only the main slot inside the frame and opens your page at that size, so the frame no longer counts as a difference. The handoff notes also say the frame is drawn by the host and does not need to be built. If your plugin page includes the same frame, it can still compare the whole screen.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0252"></a>
## [v0.25.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.25.2) (2026-11-17)

**申报书图默认就是炫酷样式**

- **申报书、结题报告那种图默认用炫酷样式**：以前首页选「图表」、风格「自动」时，题目里带「阅读」这类题材词，会被按题材挑成杂志风等风格卡，盖过了申报书默认的炫酷样式。现在申报书、课题、开题、结题这类图不再自动挑风格卡，直接出申报书炫酷样式；办事流程图、统计图照常挑风格卡；你自己选了风格卡、或说了要素净 / 黑白印刷，照你的来。

Proposal diagrams use the proposal style by default

- **Proposal and project-report diagrams default to the proposal style**: with Diagram picked and Style set to Auto, a topic word like "reading" used to pick a topic style card (e.g. editorial) that overrode the default proposal style. Now grant / research proposal diagrams skip the automatic style card and use the proposal style right away, while how-to-apply flowcharts and data charts still get a style card. If you pick a style card yourself, or ask for a plain or black-and-white look, that wins.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0251"></a>
## [v0.25.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.25.1) (2026-11-17)

**分享表单能选分类和标签；品牌提醒更全**

- **分享 / 一键投稿能选分类和标签**：分享表单在名字、介绍下面多了「分类（选 1–2 个）」「标签（可选，最多 8 个）」和「设计里的文字」（中文 / 英文 / 中英都有）。选的会写进作品包，投稿时市场不用再补；下次分享会记得上次选的。没选分类时「检查并投稿」点不了。
- **真实品牌提醒更全**：多认了一批常见的零售、餐饮、手机、汽车名字（比如胖东来、盒马鲜生、喜茶、宜家），作品里写了会提醒换成虚构名字；同时排除了「适宜家庭」「快手菜」「夏天猫咪」这类日常写法，不再误报。品牌只是提醒，不拦投稿。

Share form: pick categories and tags; better brand reminders

- **Pick categories and tags when sharing**: below name and description, the share form now has "Category (pick 1–2)", "Tags (optional, up to 8)" and "Text in the design" (Chinese / English / Both). Your picks go into the package, so the market no longer has to fill them in, and they're remembered next time. "Check and submit" stays disabled until you pick a category.
- **Better real-brand reminders**: more common retail, food, phone and car brands are recognised (you'll be reminded to use a made-up name), while everyday phrases that only look like brand names no longer trigger it. Brand hits are reminders only; they never block a submission.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0250"></a>
## [v0.25.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.25.0) (2026-11-17)

**自定义画幅：宽×高自己填**

- **自定义画幅**（#23）：左上角屏名菜单（选类型的地方）多了一行「画幅」，显示现在的尺寸。点「自定义…」填宽、高（100–8000），这套设计的单看、画布、导出都按这个尺寸；点「恢复默认」改回原来的。
- **多尺寸多一档**：自定义过画幅，多尺寸并排看时手机 / 平板 / 电脑后面会多出「自定义」一档。

Custom canvas size: enter your own width × height

- **Custom canvas size** (#23): the screen-name menu (top left, where you pick the type) has a new "Canvas" row showing the current size. Click "Custom…" and enter a width and height (100–8000); single view, canvas and export all use that size. "Reset" goes back to the default.
- **One more column in Sizes**: with a custom size set, the Sizes view adds a "Custom" column next to phone / tablet / desktop.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0240"></a>
## [v0.24.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.24.0) (2026-11-17)

**自己做外框：浏览器插件弹窗、软件侧栏都能套**

- **外框库 + 新类型「套外框」**（#19）：照截图或说明让 AI 做一个外框（比如 Chrome 插件弹窗连着一截浏览器工具栏），调 `save_frame` 存进你的外框库（`~/.dsh/design-frames/`），存的时候会截浅色 / 深色图给 AI 核对。以后在首页类型里选「套外框」，下面列出库里的外框，点一个就让 AI 原样复制外框、只在槽位里设计。
- **外框锁住**：体检「外框被改动」对所有外框都管用了——外框页面自己带着指纹，换台电脑打开也能查；改了外框的结构、文字或样式会报出来，只改槽位里面不报。0.22.0 以来做的 DSH 插件设计照样能查。
- **外框只放固定的样子**：外框里不收脚本（`<script>`、`onclick`），`data-frame` 写在 `<body>` 里的一个 `<div>` 上；引用了找不到的文件也不存，会说清是哪个。

Make your own frames: browser-extension popups, app sidebars and more

- **Frame library + new kind "Framed"** (#19): have the AI build a frame from a screenshot or description (for example a Chrome extension popup with a slice of the browser toolbar), then save it to your frame library (`~/.dsh/design-frames/`) with `save_frame`, which returns light and dark shots for checking. Pick "Framed" on the home screen to list your frames; choose one and the AI copies it as-is and designs only inside its slots.
- **Frames stay locked**: the "frame changed" check now works for every frame. Each frame page carries its own fingerprint, so the check works on any computer; changes to the frame's structure, text or styles are reported, while edits inside the slots are not. DSH plugin designs made since 0.22.0 are still checked.
- **Frames are static**: frames can't contain scripts (`<script>`, `onclick`), and `data-frame` goes on a `<div>` inside `<body>`. A frame that references a missing file isn't saved, and the message names the file.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0231"></a>
## [v0.23.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.23.1) (2026-11-16)

**网页不再被右边的面板挡住**

- **右边开面板时网页让开**（#22）：网页单看（铺满右侧栏）时，开业务标注、体检、调样式、外观、版本这些右边的面板，页面按原来的大小定住、整体缩到面板左边，贴右边的内容也看得到；不重新排版，滚动位置也还在。对比两版时一样。侧栏太窄时照旧。
- 代码整理：预览面板里的导出、画笔标注、体检、调样式、演示跳屏各自拆开，用起来没有变化。

Web pages no longer hide under the right-side panels

- **Web pages make room for the right-side panels** (#22): when a web page fills the sidebar and you open annotations, check, styles, look or versions, the page keeps its size and scales down to the left of the panel, so content near the right edge stays visible. No re-layout, and the scroll position is kept. Same when comparing versions. Very narrow sidebars behave as before.
- Code cleanup: export, pen markup, design check, style editing and demo navigation in the preview panel are now separate pieces. Nothing changes in use.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0230"></a>
## [v0.23.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.23.0) (2026-11-15)

**网页按画幅看、更省电**

- **网页可以按画幅看**（#20）：写了画幅的网页设计，单看、演示、对比都按画幅整屏缩放，和 App、海报一样，侧栏多宽都不变形；屏名菜单里「按画幅显示」可以随时切回铺满。没写画幅的照旧铺满。
- **更省电**（#21）：没用过设计台的会话、窗口在后台时少问后台；体检和截图用的后台浏览器用完 30 秒就关（缩略图 10 秒）；「转成代码」大图比对的热力图缩小来画、1 像素的差别照样查得出；体检一次最多同时查 4 页。
- 代码整理：类型表只留一份、删掉没人用的文案和样式，加了测试看住。

Web designs at their real size, lighter on battery

- **Web designs can show at their set size** (#20): a web design with a set size now scales as a whole screen in single view, demo and compare, like App and poster designs, so it keeps its layout at any sidebar width. "Fit to canvas size" in the screen menu switches back to filling the sidebar. Designs without a set size still fill it.
- **Lighter on battery** (#21): sessions that never opened the studio and background windows poll less; the headless browser used for checks and screenshots closes 30 seconds after use (10 for thumbnails); "Turn into code" compares large images faster while still catching 1-pixel differences; a design check runs at most 4 pages at a time.
- Code cleanup: one shared table of design types, unused strings and styles removed, with tests to keep it that way.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0220"></a>
## [v0.22.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.22.0) (2026-11-15)

**新类型「DSH 插件」：套着 DSH 外框设计插件界面**

- **四个位置的 DSH 外框**：类型选「DSH 插件」，每屏四周就是 DSH 桌面端的样子——左侧栏入口（点开主区整页）、设置里的分区、会话顶上的标签页、会话顶栏按钮点开的右侧栏面板。照 DSH 0.2.2 量的，浅色、深色都有。
- **只设计插件那一块**：模型只写插件区域，默认用 DSH 自己的配色和圆角，装进 DSH 是什么样一眼就看出来；一个插件可以几个位置都做。
- **外框锁住**：外框的结构、文字、样式被改了，体检报「外框被改动」；插件里的小字、对比度、按钮太小照常查。

New type "DSH plugin": design plugin UIs inside the DSH frame

- **DSH frames for four positions**: pick the "DSH plugin" type and every screen sits inside the DSH desktop app: a left sidebar entry that opens a full page, a section in Settings, a tab in a session, or a session header button that opens a right sidebar panel. Measured from DSH 0.2.2, in light and dark.
- **Design only the plugin area**: the model writes only inside the plugin area and uses DSH's own colors and corners by default, so you see exactly how it looks once installed. One plugin can use several positions.
- **Locked frame**: the design check reports "Frame was changed" if the frame's structure, text or styles are touched; text size, contrast and tap targets inside the plugin are still checked.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0210"></a>
## [v0.21.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.21.0) (2026-11-14)

**申报书图表：先理逻辑、版块之间画关系、照参考图画、「炫酷样式」**

- **先理逻辑，确认了再画**：申报书、结题报告里的框架图、模式图、技术路线图，第一次画之前先列「逻辑骨架」——核心是什么、分几块、哪个问题对应哪项内容和目标（推出来的标「推测」），请你确认后再画。说「直接做」就列完接着画；改已有的图不问。
- **版块之间有关系**：新加带关系词的箭头（支撑、破解、对应、反馈……），上下层之间的箭头自动对准模块；同一层里的递进也能串起来。不再是几块各管各的卡片。
- **申报书炫酷样式**：立体渐变的层名竖条、色带标题、红色立体标签、粗箭头、回环箭头、发光面板，配色跟着设计风格走，深色和导出都正常。申报书这类图默认就用它；要素净的说一声就行。
- **照参考图画**：附一张参考图，照它的版式和画法画（几层几栏、标签和箭头的样子），不只是取颜色。
- **字够大，贴进 Word 看得清**：图表文字整体放大；体检新增「字偏小」（告诉你贴进 Word 大约几磅、该放到多大）和「箭头没对着模块」。

Proposal diagrams: logic first, relations between blocks, follow a reference image, and a bold "proposal" style

- **Logic first, then draw**: for framework, model and technical-route diagrams in grant proposals and final reports, the model first lists a logic skeleton (the core idea, the blocks, which problem maps to which task and goal, with inferred links marked) and asks you to confirm before drawing. Say "just do it" and it lists the skeleton and keeps going; edits to an existing diagram never ask.
- **Blocks are connected**: new arrows with a relation word on them (supports, solves, maps to, feeds back…); arrows between layers line up with the modules automatically, and steps within a layer can be chained too. No more stacks of unrelated cards.
- **Bold proposal style**: 3D-gradient layer rails, gradient title bands, raised red tags, thick arrows, return loops and glowing panels, colored from your design style, in light or dark and in export. Proposal-type diagrams use it by default; ask for something plainer if you prefer.
- **Follow a reference image**: attach one and the model copies its layout and drawing style (layers and columns, tags, arrows), not just its colors.
- **Text big enough for Word**: diagram text is larger overall; the design check adds "text too small" (with the point size it would print at in Word and the size to use) and "arrow not pointing at a module".

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。
Update: on DSH 0.2.2 or later, click Update on the Plugins page; on older versions remove the plugin and add `dsh-design-studio` again (a new version can be installed about a day after release).

---

<a id="v0200"></a>
## [v0.20.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.20.0) (2026-11-14)

**新类型「图表」：思维导图、技术路线图、产品路线图、架构图**

- **新类型「图表」**：说一句「做个……的思维导图 / 技术路线图 / 产品路线图 / 架构图」，或者在首页选「图表」。技术路线图就是申报书、开题报告里那种（阶段、研究内容、关键方法、阶段成果，箭头和分叉汇合一目了然）。连线、分叉、箭头自动排好，改字、加节点自己重排；配色跟着设计风格走，深浅色都行。
- **导出贴进 Word / PPT**：图表是固定画幅，导出高清 PNG 或 PDF 直接用。
- **设计体检认识图表**：图比画幅大、一层放太多、节点字太多、路线图横条超出时间轴、导图节点写法不对，都会提醒怎么改。
- **导出图片更准**（所有类型）：`border:0 solid` 的页面（比如用 Tailwind 的）不再多出粗边；粗体里写回正常字重的字不再变粗；SVG 里用 CSS 改回默认的颜色、字号照样生效。

New kind "Diagram": mind maps, technical route charts, product roadmaps, architecture diagrams

- **New kind "Diagram"**: ask for "a mind map / technical route chart / product roadmap / architecture diagram of …", or pick "Diagram" on the home screen. The technical route chart is the kind found in grant proposals and theses (phases, research tasks, key methods and phase outputs, with arrows, branches and merges). Lines, branches and arrows are laid out for you and re-flow when you change text or add nodes; colors follow the design style, in light or dark.
- **Drop it into Word or PowerPoint**: diagrams have a fixed size; export a high-resolution PNG or PDF and use it directly.
- **Design check understands diagrams**: it flags a diagram bigger than its canvas, too many items in one level, node text that's too long, roadmap bars running past the timeline, and mind-map nodes written in a way the lines can't reach, and says how to fix each.
- **More accurate image export** (all kinds): pages with `border:0 solid` (Tailwind, for example) no longer get thick extra borders; text set back to normal weight inside bold text no longer turns bold; CSS that resets SVG colors and font sizes is kept.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0191"></a>
## [v0.19.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.19.1) (2026-11-13)

**设计模式跟上 DSH 0.2.2 新版的标准模式**

- **设计模式里也能处理 Office 文件了**：DSH 0.2.2-rc.2 起，标准模式加了 Office 工具（渲染、转换 Word / Excel / PPT，重算表格）和 DSH 自带的文档技能，设计模式之前没跟上，在设计模式里让模型处理 Office 文件时会缺工具。现在和标准模式一样都有；旧版 DSH 上设计模式照常能用。
- 另外几处小设置也和标准模式对齐了（比如不再多出一个 apply_patch 工具）。

Design mode catches up with DSH 0.2.2's standard mode

- **Office files work in design mode too**: since DSH 0.2.2-rc.2 the standard mode has Office tools (render and convert Word / Excel / PowerPoint, recalculate spreadsheets) and DSH's built-in document skill, but design mode didn't pick them up, so asking the model to work on Office files in design mode left it without the tools. Design mode now has them just like standard mode; on older DSH versions design mode keeps working as before.
- A few small settings now match standard mode too (for example, no extra apply_patch tool).

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0190"></a>
## [v0.19.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.19.0) (2026-11-12)

**画布：屏多也全看得见，Windows 不再透底**

- **屏多也全看得见**（#17）：画布上屏很多、右侧栏拉得很宽时，离镜头远的屏以前只显示「挪近就加载」。现在先显示一张插件在后台截的缩略图（页面改了会自动换新、标题也对），挪近了再换成真页面，显存照旧省着。
- **Windows 上画布不再透底、重叠**（#18）：放大再全屏后，画布没画出来、底下的对话透上来、屏变灰的问题修好了（去掉了让显卡内存撑爆的写法）。拖宽度、加删屏时的动画也更顺。
- **远程看画布更省流量**（#16，感谢 nohappiness）：在别的设备上看画布时，每屏的打包结果按内容缓存，没改的屏不再重新传。

Canvas: every screen visible, no more see-through canvas on Windows

- **Every screen visible on a big canvas** (#17): with many screens and a wide sidebar, screens far from the view used to show only "Move closer to load". They now show a thumbnail the plugin takes in the background (refreshed when the page changes, with the right title) and turn into the live page when you move closer, still saving graphics memory.
- **No more see-through or overlapping canvas on Windows** (#18): after zooming in and going fullscreen, the canvas could stay unpainted, the chat showed through and screens turned gray. Fixed by dropping the styling that exhausted graphics memory. Dragging the width and adding or removing screens also animates more smoothly.
- **Remote canvas uses less data** (#16, thanks to nohappiness): when you view the canvas from another device, each screen's bundle is cached by content, so unchanged screens aren't sent again.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0180"></a>
## [v0.18.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.18.0) (2026-11-11)

**一键投稿到设计市场**

- **一键投稿**：「分享到设计市场」查过之后，连一次 GitHub（在 GitHub 上输个码、点授权），以后点「一键投稿」就交上去了：插件替你把 zip 放进你自己的 GitHub 仓库、开好投稿 issue，不用再自己上传、填表。只申请公开仓库权限，随时可以「断开」。不想连 GitHub，照旧用网页表单交。
- **投稿说明更清楚**：投稿被挂起时，机器人的回复写清每 6 小时自动重查、不用重新提交。

One-click submit to the Design Market

- **One-click submit:** after "Share to Design Market" checks your design, connect GitHub once (enter a code on GitHub and authorize). From then on, "Submit" sends it in one click: the plugin puts the zip in your own GitHub repository and opens the submission issue for you, so there is nothing to upload or fill in. It only asks for public-repository access, and you can disconnect at any time. If you would rather not connect GitHub, the web form still works.
- **Clearer submission replies:** when a submission is held, the bot now says it rechecks every 6 hours and you do not need to submit again.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0170"></a>
## [v0.17.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.17.0) (2026-11-10)

**按题材挑风格，加业务标注（试验）**

- **按题材挑风格**：没定风格时，模型先挑一张适合题材的风格卡（配色、字体、圆角）再动手，民宿、奶茶店、复盘幻灯片不再都是一个米色调。你自己说了风格或配色，就照你说的做。
- **业务标注（试验，默认关）**：在「插件」页的设计工作台里打开「业务标注」后，模型做设计时会同时写一份 `annotations.json`，记界面上看不出来的规则、状态和边界。页面上标编号，右侧栏列卡片，点哪一边都能定位到另一边。选择器失效时按文字找，再找不到就标「定位不到」。转成代码时这些规则一起交给开发。开着时出图会稍慢一点（#15）。
- **其他**：照片库里比例合适的照片不够时，会照实告诉模型。体检碰上页面还没排好版时，不再误报「没发现问题」，会提示过一会儿再查。

A style that fits the subject, plus business annotations (experimental)

- **A style that fits the subject:** when you have not chosen a style, the model first picks a style card that suits the subject (colors, fonts, corner radius) and then builds, so a homestay app, a bubble-tea shop and a review deck no longer all come out beige. If you name a style or colors, it follows yours.
- **Business annotations (experimental, off by default):** turn on "Business annotations" under Design Studio on the Plugins page, and the model also writes `annotations.json` with the rules, states and edge cases the UI does not show. Numbered markers appear on the page and cards in the sidebar, and clicking either one finds the other. If a selector breaks, the marker falls back to the text; if that fails too, the card says it cannot be located. Code handoff passes the rules on to developers. Designs take a little longer while it is on (#15).
- **Also:** when the photo library has too few photos in the right shape, the model is told so plainly. A check that runs before the page is laid out no longer says nothing was found; it asks you to check again in a moment.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0161"></a>
## [v0.16.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.16.1) (2026-11-10)

**导航里加「画布」，再修一批真机问题**

- **一键回画布**：顶部「首页」旁边多了「画布」，在任何视图都能直接回去，版本对比也会退出（#14）。
- **第一屏更早看到**：模型一开始写第一个文件，右侧栏就打开，不用等写完。
- **看得到屏幕外的改动**：改的地方不在视野里，会滚过去闪一下，闪完回原位。你自己滚动或去做别的操作，它就不再滚回去。
- **整页导出的底栏**：贴底的标签栏、悬浮按钮画在整张图的底部，里面的跳转链接也跟着走。
- **版本面板不挡按钮**：看旧版本时「回到这一版」点得到，窄侧栏也一样。
- **体检复查更准**：问题只是换了个尺寸出现、这次没量成，或者同一个原因只修了一处，都不再算修好。
- **其他**：窄侧栏顶部按钮收起文字，不再互相压住；屏数超过上限时，正在看的屏留在原位；交接说明写本地时间并带时区；「纯画面」导出的文件名带 `-plain`，不覆盖带框版本；检查用的无头 Chrome 退出时不留临时文件。

Canvas in the top bar, plus a batch of real-device fixes

- **One click back to the canvas:** "Canvas" now sits next to "Home" and works from any view, including version compare (#14).
- **See the first screen sooner:** the sidebar opens as soon as the model starts writing the first file, not after it finishes.
- **Off-screen changes are visible:** if a change is out of view, the preview scrolls to it, flashes it and returns. If you scroll or start something else, it stays where you are.
- **Bottom bars in full-page exports:** tab bars and floating buttons are drawn at the bottom of the full image, and their links move with them.
- **Version panel no longer covers buttons:** "Restore this" stays clickable, including in a narrow sidebar.
- **More accurate re-checks:** an issue that only moved to another size, could not be measured this time, or was only partly fixed no longer counts as fixed.
- **Also:** top-bar labels collapse in a narrow sidebar instead of overlapping; the screen you are viewing keeps its place when screens exceed the limit; handoff notes use local time with the time zone; "plain" exports get a `-plain` file name so they do not overwrite framed ones; the headless Chrome used for checks no longer leaves temp files behind.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0160"></a>
## [v0.16.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.16.0) (2026-11-09)

**自带照片库：靠照片的设计不再只有插画**

- **自带照片库**：64 张照片，8 类题材（民宿酒店、餐饮、奶茶咖啡、健身、美妆、服饰、教育、旅行风景）。做这类设计时，模型会按需要找图，放进设计文件夹，离线预览、导出、分享都带得走。第一次用到时下载约 8 MB，「设计库不联网」开着就不下载。
- **都是 AI 生成的示意图**：由 OpenAI 图像生成，经人工挑选，不是真实的店铺、产品或人物。文件名带 `ai-photo-`，导出和转代码时会提醒你上线前换成真实照片。你给了自己的照片，模型会优先用你的。
- **分享时只带用到的图**：找图时多拿的、页面没用上的不进分享包。

Built-in photo library: photo-led designs no longer stop at illustrations

- **Built-in photo library:** 64 photos across 8 themes (hotels, food, cafes and milk tea, fitness, beauty, fashion, education, travel). For these designs the model picks what it needs and copies it into the design folder, so offline preview, export and sharing all keep working. About 8 MB is downloaded the first time it is needed, and nothing is downloaded while "Gallery offline" is on.
- **All AI-generated placeholders:** made with OpenAI image generation and screened by a person. They are not real places, products or people. File names start with `ai-photo-`, and export and handoff remind you to replace them with real photos before launch. If you provide your own photos, the model uses those first.
- **Sharing only includes what is used:** extra photos that no page uses stay out of the shared package.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0150"></a>
## [v0.15.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.15.0) (2026-11-09)

**屏多的设计不再被悄悄截掉**

- **最多显示 60 屏**：之前一个目录只显示最早的 24 屏，后面生成的会被悄悄藏起来。现在最多 60 屏；超过时留最新的，正打开的那屏一定在，还会提示有几屏没显示（感谢 @Alpha351-spec，#12）。
- **屏多也不卡**：超过 24 屏时，画布只加载镜头附近的 24 屏，其余的挪近就加载。
- **拖宽度不再闪**：屏多时拖右侧栏宽度，画布跟手缩放，换行时每屏平滑滑到新位置。
- **生成时能看已做好的页面**：生成途中双击或从菜单点开做好的页面，看到的就是这一页，不再被生成动画盖住，写完也不会把你带走（感谢 @znyang，#13）。
- **导出和打包跟着放宽**：PDF、PPT 能导出全部屏；自己打 zip 和导入最多 60 屏。分享到设计市场仍是最多 24 屏。

Designs with many screens are no longer cut off silently

- **Up to 60 screens:** a folder used to show only its first 24 screens, hiding anything generated later. It now shows up to 60. Past that it keeps the newest, always keeps the screen you have open, and tells you how many are hidden (thanks @Alpha351-spec, #12).
- **Still smooth with many screens:** past 24 screens the canvas loads only the 24 nearest the view. The rest load as you move closer.
- **No more flicker when resizing:** with many screens, the canvas follows the pane as you drag it, and screens slide smoothly when the column count changes.
- **View finished screens while generating:** double-clicking or picking a finished screen during generation now shows that screen instead of the generating animation, and you stay on it when the new screen lands (thanks @znyang, #13).
- **Export and packaging follow:** PDF and PowerPoint include every screen, and your own zip files and imports can hold up to 60 screens. Sharing to the design market is still limited to 24.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0140"></a>
## [v0.14.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.14.0) (2026-11-09)

**导出选项和导出前预检**

- **导出选项**：导出菜单里多了「导出选项」，可以选版面（16:9、4:3、A3 横向、自定义）、每页取景（一屏、整页、指定高度）、每页拼 2 屏。不动这里，导出的文件和原来一样（感谢 @FenrirCait，#10）。
- **导出前预检**：有内容会被裁时先给一张清单，可以一键按内容改画幅；点了没反应的链接也会提醒（#10）。
- **单看时也能导出所有屏**：之前单看时，PDF、PPT、整套展示图只出正在看的那一屏。
- **画幅探测更准**：按页面真正生效的 CSS 判断，用视口单位写的页面、一个文件里竖排几页、页面改小，都不再判错。
- **整页截图**：页面根元素写了 `height:100%` 时，下面的内容不再被裁掉。

Export options and a pre-export check

- **Export options:** the export menu now has "Export options" for page size (16:9, 4:3, A3 landscape, custom), what each page shows (one screen, full page, a set height) and two screens per page. Leave them alone and the file is the same as before (thanks @FenrirCait, #10).
- **Pre-export check:** if anything would be cut off, you get a checklist first, with a one-click fix that fits the canvas to the content. Links that do nothing are flagged too (#10).
- **Single view exports every screen:** PDF, PowerPoint and the showcase used to contain only the screen you were looking at.
- **Better canvas detection:** it now reads the CSS that actually applies, so viewport-unit pages, several pages stacked in one file and pages that got smaller are judged correctly.
- **Full-page capture:** content below the first screen is no longer cut off when the page sets `height:100%` on its root element.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0131"></a>
## [v0.13.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.13.1) (2026-11-09)

**幻灯片、海报的画幅跟着页面走**

- **画幅自动探测**：幻灯片、海报比默认画幅大、又没在 meta 里写尺寸时，画幅和导出都按页面的实际大小，不再裁掉右边和底部（感谢 @FenrirCait，#10）。写了 `宽x高` 的仍以你写的为准，比如 `<meta name="dsh-design" content="slides 1440x810">`。
- **首页风格面板不再被盖住**：选风格的面板不会被下面的「接着做」挡住（感谢 @FenrirCait，#9）。
- **单看时换设计目录后能正常导出**：之前会等到超时，然后提示导出失败。

Slides and posters now follow the page's size: when a page is larger than the default canvas and its meta has no size, the canvas and exports use the page's real size instead of cropping the right and bottom edges (#10, thanks @FenrirCait). A `WIDTHxHEIGHT` you write still wins. Home's style popover is no longer covered by the section below it (#9, thanks @FenrirCait). Exporting after switching to another design folder in single-screen view no longer times out.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0130"></a>
## [v0.13.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.13.0) (2026-11-08)

**出图更快、风格不再千篇一律**

- **风格按题材挑**：首页风格选「自动」时，插件按你说的题材替模型挑一张风格卡（跑步→运动能量、SaaS→专业科技、民宿→清新自然、奶茶→活泼年轻……），连配色、字体一起交给模型。以前模型自己定，十套里大半是米色底配砖红。你在话里说了风格、手选了风格卡、放了参考图，或者有默认的品牌设计系统，就照你的来。
- **先交，不再没完没了地抠**：量出来、看出来的问题改完就交，想再精修会在最后问你。实测同一组题，原来 25 分钟还没做完的，现在大多 10–20 分钟交。
- **写清楚就直接做**：说了做什么、要哪几屏（幻灯片说了页数），就不再停下来提问。
- **每套设计一个文件夹**：不会再把 index.html 直接写在项目最外层，覆盖你原来的文件。

Style picked for the subject: when Home's style is "Auto", the plugin now picks a style card that fits what you asked for (runners → Sport, SaaS → Tech, stays → Fresh, bubble tea → Playful…) and hands its colors and fonts to the model, instead of the model drifting to beige and terracotta every time. Your own words, a chosen style card, a reference image or a default brand design system still win. Delivers instead of polishing forever: it fixes what the checks find, then hands over and asks before further polish; the same test prompts now mostly finish in 10–20 minutes. Specific briefs (what and which screens, or how many slides) start right away without questions. Each design gets its own folder, so it never overwrites files in your project root.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0120"></a>
## [v0.12.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.12.0) (2026-11-08)

**画布改版：工具挪进画布四角、首页像独立应用、边写边看**

- **画布改版**：顶上的长工具栏拆成画布四角的浮块和底部工具坞，按钮都带字，悬停有说明卡。视图和类型并进左上角屏名菜单，缩放变成「37% ▾」。「演示」改叫「试用」，「交付」改叫「导出」。
- **首页**：一个大输入框，写完直接发；下面是「接着做」（最近的设计）和模板大图。开着设计时也能回首页开新的一套。
- **边写边看**：模型写页面时，右侧栏跟着它一段段长出来，几只鼠标在写到的地方拖框、刷色、打字，顶上状态条带计时。模型服务把整页一次给完时，约 3 秒快速回放一遍。
- **界面打磨**：空白页、外观面板（颜色和调节滑块合在一起）、设计库、提示文案。窄侧栏的「试用」收进「更多」。

Canvas redesign: the long top toolbar is now floating groups in the canvas corners plus a bottom dock, with text labels and hover cards. View and design type live in the top-left screen menu, zoom is a "37% ▾" menu, "Demo" is now "Try it" and "Deliver" is now "Export". Home works like a standalone app: one big prompt box that sends right away, "Continue" with your recent designs, and large template cards; you can go back to Home while a design is open. Watch it being written: while the model writes a page, the side panel grows with it and a few cursors draw boxes, fill colors and type where it is writing, with a timer in the status bar; if the model service delivers the whole page at once, it replays in about 3 seconds. Also: polished blank page, Look panel (colors and tweak sliders together), design library and copy; "Try it" moves into "More" on narrow sidebars.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0110"></a>
## [v0.11.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.11.0) (2026-11-07)

**设计库和设计市场 + 小程序直接转成 uni-app / 原生代码**

- **设计库**（issue #4、#5）：「更多」→「设计库」，三页：
  - **市场**：大家分享的模板、设计系统和风格卡，能搜、按类型和风格筛，看每屏大图、「实时看」，「用这个开始」把整套复制进当前会话接着改。首批 16 套模板、3 套设计系统、20 张风格卡；插件自带一份离线目录，断网第一次打开也能用。
  - **我的作品**：以前在各个会话里做的设计都在这，能打开、打包、分享。
  - **灵感**：收的参考图、网址、风格卡和收藏的市场设计。
- **分享到设计市场**：填名字和授权（CC0 / CC BY），插件先查真实个人信息、再断网体检，过了生成投稿包，拖进投稿页提交，机器人审过就上架。
- **小程序直接转成代码**（issue #4）：「转成代码」认得出 uni-app 项目（包括 HBuilderX 建的、没有 package.json 的）、Taro 和微信原生小程序，「跟现有项目一样」直接往里加页面。小程序的设计多两个选项：uni-app、微信原生小程序（默认 uni-app）。交接说明按小程序写：页面登记进 pages.json / app.json、view / text / image、rpx、主包 2MB；uni-app 跑网页版照样逐像素比。
- 空白页多一排「从模板开始」。海报按自己的尺寸截图；字体名不再被当成品牌。

Design library (issues #4, #5): "More" → "Design library" with three tabs. Market: shared templates, design systems and style cards with search, filters, full-size screens and live view; "Start from this" copies a set into the current session. The first batch is 16 templates, 3 design systems and 20 style cards, and the plugin ships an offline copy so it works even before the first fetch. My work: every design you made in any session. Inspiration: saved references, URLs, style cards and starred market designs. Share to the market: pick a license (CC0 / CC BY); the plugin checks for real personal data and runs an offline design check before building the submission zip. Mini programs straight to code (issue #4): "Build as code" now recognizes uni-app projects (including HBuilderX ones without package.json), Taro and native WeChat mini programs, so "same as the project" adds pages right into them. Mini program designs get two more choices, uni-app (default) and native WeChat; the handoff note follows mini program rules (pages.json / app.json, view / text / image, rpx, 2MB main package), and uni-app's H5 build is still pixel-compared. The blank page gets a "Start from a template" row; posters are captured at their own size, and font names are no longer flagged as brands.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v0100"></a>
## [v0.10.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.10.0) (2026-11-06)

**画笔标注 + 小标签 + 打开已有 HTML**

- **画笔标注**（#6）：工具栏画笔，直接在预览上画：画笔、荧光笔、箭头、方框、圆圈、文字、橡皮，能撤销重做。点「交给模型」，看得到的几屏截下来叠上标注交给模型；点「复制」（⌘C），标注图进剪贴板，贴到别处用。单页和画布都能画。
- **输入框里变成小标签**（#7）：点选的元素、标注、调样式、风格、体检清单放进输入框都是一个小标签（悬停看详情），不再是一大段字，发出去也是标签；模型照样拿到完整内容。旧版 DSH 照旧插字。
- **打开已有的 HTML**（#8）：空白页点「浏览…」选一个 HTML，或把 HTML 文件 / 文件夹拖进右侧栏，直接预览、点选、标注（桌面版）。
- **转成代码选文件夹更聪明**：选到现有项目的子目录、纯 HTML 站点、后端或 monorepo 根目录都放对地方，别的有东西的文件夹里新建一个子目录，不往设计目录里塞。
- **截图更准**：滚过的页面、吸顶栏、滚动框、贴底栏、内嵌页、SVG 渐变、固定背景都在原位。

Brush markup (#6): draw on the preview with pen, highlighter, arrow, box, circle, text and eraser, then send the marked-up screenshot to the model or copy it (⌘C) to paste elsewhere. Picked elements, markup, style tweaks, styles and design-check lists now go into the composer as small chips (hover for details) instead of long text (#7); older DSH still gets text. Open existing HTML (#8): browse for a file or drag an HTML file or folder into the sidebar (desktop). Turn-to-code picks the right place when you choose a project subfolder, a plain HTML site, a backend or a monorepo root. Screenshots keep scrolled, sticky, fixed and embedded content in place.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v090"></a>
## [v0.9.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.9.0) (2026-11-05)

**小程序按规矩画 + 桌面软件 + 风格卡 20 张样板**

- **修：DSH 0.2.2 里没有「设计模式」**（新版 DSH 去掉了一个它引用的官方插件，整组起不来）。现在新旧 DSH 都能用。
- **小程序 / App 按规矩画**：状态栏 + 导航栏（右边给胶囊留位，二级页有返回）、底部标签栏（2–5 项）或底部操作栏，并让出底部横条。体检新查：字或按钮伸进灵动岛 / 底部横条、标签栏超过 5 项、小程序页面没画导航栏。
- **新类型「桌面软件」**（1280×800 的软件窗口）：默认画 Mac 左上角红绿灯；说「Windows 软件」就画右上角三个按钮，顶栏深色时按钮变白。体检会查字或按钮有没有压在窗口按钮上，导出的图也带窗口按钮。
- **风格卡 15 → 20 张，每张都是样板**：新增日系原木、瑞士网格、粗野主义、奶油风、运动能量。卡片上是用这套风格画好的一小屏界面，点开看原大样板，左右键翻着比，满意了点「用这个风格」。

Fixes the missing Design mode on DSH 0.2.2. Mini programs and apps now follow platform layout (status bar, nav bar with room for the capsule, 2–5 tab bar or action bar, home-indicator safe area), and the design check flags text under the Dynamic Island or home indicator, tab bars with more than 5 items and mini programs without a nav bar. New "desktop app" type (1280×800 window with macOS traffic lights, or Windows caption buttons). Style cards 15 → 20, each now a live sample screen you can open full size and flip through.

更新：DSH 0.2.2 起在「插件」页直接点更新；更早的 DSH 卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后才装得到）。

---

<a id="v080"></a>
## [v0.8.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.8.0) (2026-11-04)

**做微信小程序 + 风格卡 15 张**

- **微信小程序**：新类型「小程序」（375×812），画布和导出的图都画上微信右上角的胶囊；顶栏是深色时胶囊自动变白（也可以在页面里指定）。体检会查出被胶囊挡住的字和按钮。说「做个小程序」模型就按小程序的规矩来：给胶囊留位置、底部 tabBar、安全区。
- **风格卡 9 → 15 张**：新增国潮、中式雅致、赛博朋克、可爱卡通、复古、电商促销。点缀色不够清楚时，会告诉模型只拿来做色块和图形，不拿来写字。
- **体检对比度更准**：按字下面实际画着的东西算——不可点的装饰底、半透明层、隐藏层、叠放顺序、第二屏和滚动区里还没滚到的字、吸顶 / 固定的底都算对了；Tailwind 4 的 oklch 颜色也认得。体检不滚页面、不改页面，长列表也不变慢。

New "mini program" type for WeChat (375×812): the canvas and exports draw the WeChat capsule, which turns white over a dark top bar, and the design check flags text and buttons hidden under it. Six new style cards (15 in all). Contrast checks now use what is really painted behind the text: decorative layers, translucent groups, stacking order, off-screen and scrolled-away text, sticky and fixed backgrounds, and oklch colours.

更新：在 DSH「插件」页卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后按包名才装得到）。

---

<a id="v071"></a>
## [v0.7.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.7.1) (2026-11-03)

**英文提问做英文界面**

- **界面语言跟着你走**：用英文提需求就做英文界面，用中文就做中文界面；说了「给日本用户」「做英文版」就照说的来。货币、日期、人名地名也跟着那个市场。
- **说明页改版**：首页换成实拍效果图和新演示动图，完整功能和开发说明挪到 docs/。

UI copy now follows the language you write in: an English prompt gets an English UI, a Chinese prompt a Chinese one, and a named language or market wins (currency, dates and names follow it). The README has a new hero image and demo; full feature docs moved to docs/.

更新：在 DSH「插件」页卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后按包名才装得到）。

---

<a id="v070"></a>
## [v0.7.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.7.0) (2026-11-02)

**新手更顺手、原型连线重画**

- **原型连线重画**：选中一屏只画它能跳去哪；线从按钮出发，沿屏和屏之间的空当横平竖直走，转角圆角，几条线各走各的道、不交叉、不穿过别的屏；底栏、返回这种每屏都有的导航只描虚线框。
- **画布到 6 屏后预览不再刷新（修复）**：右侧栏统一转告改动，不再每屏各开一条连接把浏览器占满。
- **「✓ 就要这个」**：几个方向并排时每屏标题旁都有，不用先选中再找。
- **空白页给三句示例**：点一下放进输入框，回车就发。
- **点选后接着打字另起一行**：光标直接停在新的一行上。
- 其他：右侧栏拉宽后画布自动变成更多列；右侧栏预览不再带电脑滚动条（体检数字和模型的对得上）；导出的图里外部图标不再是空的；整套展示图的大标题用产品名。

Prototype flow lines redrawn: only where the selected screen leads, routed through the gaps with rounded corners and no crossings; tab bars and back buttons get a dashed outline. Fixed previews stopping to refresh once a design has 6 screens. "Use this" sits next to every option, the empty state offers three example prompts, picking an element leaves the caret on a new line, and the canvas reflows into more columns when the sidebar is widened.

更新：在 DSH「插件」页卸载后按包名 `dsh-design-studio` 再添加一次（新版发布约一天后按包名才装得到）。

---

<a id="v062"></a>
## [v0.6.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.6.2) (2026-10-31)

**简介补上新功能**

- DSH 插件页和 npm 上的简介写上 0.6 加的三样：从网站提取品牌设计系统、滑块调设计变量、设计转代码并逐像素对比。
- README 写上怎么更新：插件页卸载后再添加。新版发布约一天后，按包名才装得到。
- 代码没有改动，已经装好的不用更新。

The plugin description in DSH and on npm now lists the 0.6 features (design systems, tweak sliders, design-to-code). No code changes.

---

<a id="v061"></a>
## [v0.6.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.6.1) (2026-10-31)

**安装说明更新**

- 安装改成：DSH「插件」页 →「添加插件」，填 `dsh-design-studio`。新版 DSH 的 `dsh plugin add` 要带 `--profile`，桌面版的 profile 又不让命令行装，以前 README 里的写法照着做会报错。
- 按包名装时，DSH 连不上 npm 官方源会自动改用国内镜像（npmmirror），不用连 GitHub。
- 代码没有改动，已经装好的不用更新。

Install instructions now say: DSH Plugins page → Add plugin → enter `dsh-design-studio`. The old `dsh plugin add` line fails on current DSH (it needs `--profile`, and the desktop profile is app-managed). By package name, DSH falls back to the npmmirror mirror when npm is unreachable. No code changes.

---

<a id="v060"></a>
## [v0.6.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.6.0) (2026-10-30)

**提取品牌设计系统、调节滑块、一键转成真代码**

- **提取品牌设计系统**：新工具 `extract_design_system`，给官网地址、项目文件夹或 HTML 文件，提出配色角色、字体、字号阶梯、圆角、阴影和按钮 / 输入框 / 卡片的样子，存进 `~/.dsh/design-systems/`，附样张。设为默认后，以后做新设计都照它来；右侧栏能看、能换默认。
- **调节滑块**：模型给设计配一份 `tweaks.json`（圆角、主色、间距、几选一的版式……），右侧栏拖动实时看效果，满意了一键写回样式文件，自动存一版。
- **一键转成真代码**：`handoff_design` 把设计整理成交接包（每屏截图、路由、跳转、设计变量、该抽的组件、做法和验收），模型照着用 React / Vue / Next / 纯 HTML 做出来；`compare_design` 把做出来的本机页面和设计稿逐像素对比，标出差在哪、是哪个元素，差异降到 3% 以下再做下一屏。右侧栏「转成代码」选框架和放哪。
- 其他：会话目录重启后还记得；写回只改真正的声明（注释、字符串里的不碰），软链接指到外面的文件一律不碰；比对只开本机地址，跳转到外网的也拦下。

Extract a brand design system from a website or project (`extract_design_system`) and make it the default for new designs. Tweak sliders let you adjust radius, colors and layout variants live and write them back to the source. `handoff_design` turns the design into a handoff pack for React / Vue / Next / HTML, and `compare_design` diffs the built page against the design pixel by pixel until it is within 3%.

更新：`dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`

---

<a id="v050"></a>
## [v0.5.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.5.0) (2026-10-27)

**导出 PDF / PPT、设计体检 2.0、模型自己看图、调样式、风格卡、远程也能看**

- **导出 PDF / PPT**：所有屏导成 PDF（每屏一页、带书签）或 PPT（每屏一张），屏和屏之间的跳转照样能点，导出的文件就是能点的原型。
- **设计体检 2.0**：模型调 `check_design` 时，插件在电脑上另开一个看不见的 Chrome / Edge，按真实尺寸（可以一次量几种，也能量深色）量每一屏。新查底栏 / 顶栏压住内容、脚本报错、资源没载到、死链；对比度、字太小写明是哪条样式规则、在哪个文件第几行。
- **体检附截图**：严重问题自动附上那一块的局部截图（最多 4 张），红框标出差多少；文字叠在一起时给出可能的原因和规则位置。复查时写「修好几个、新出几个」。
- **模型自己看图**：新工具 `look_design`，按指定尺寸截顶上 / 滚到底 / 整页 / 某个元素，图直接交给模型。
- **调样式**：点元素拖滑块改字号、颜色、圆角、内边距，可以写回文件，或连同「由哪条规则决定、第几行」交给模型。
- **风格卡**：九套现成风格，空白时点一张开局，已有设计时一键换风格。
- **远程也能看**：从手机或别的电脑打开 DSH 网页，本地 HTML 设计打包传过去显示，选择、改字、体检、导出照样能用。
- 其他：从零做设计时先问两三个问题再出三个方向；模型等你回答时底部提示变橙；体检新查按钮断行；面板关着时按钮上标出还剩几个问题。

PDF / PPT export with clickable links between screens. Design check 2.0: `check_design` measures every screen at real sizes in a hidden Chrome / Edge, finds bars covering content, script errors, missing assets and dead links, points contrast and font-size issues to the CSS rule and line, and attaches cropped screenshots of serious problems. New `look_design` tool hands the model real screenshots. Also: a style panel, nine style cards, and remote viewing of local designs from a phone or another computer.

更新：`dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`

---

<a id="v041"></a>
## [v0.4.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.4.1) (2026-10-26)

**本地装法下设计模式也能起来；远程打开时说明为什么看不到预览**

- **设计模式**：插件用 `link:` 指向本地文件夹装时（插件开发者常这么装），模式列表里没有「设计模式」，现在修好了。npm / 商店装的不受影响。
- **远程打开**：从手机或别的电脑打开 DSH 时，画布上的预览不再一片空白，而是说明原因：预览跑在电脑本机上；想在手机上看，就在电脑上点「在手机上看」扫码。

Design mode now loads when the plugin is installed via `link:` from a local folder. When DSH is opened from a phone or another computer, the canvas explains why previews can't load there instead of showing blank frames.

更新：`dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`

---

<a id="v040"></a>
## [v0.4.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.4.0) (2026-10-26)

**设计模式，各部分单独开关**

- 新会话的模式菜单里多了「设计模式」：标准模式的全部工具，加上设计技能和右侧工作台预览，人设换成做设计的（#1）。
- DSH「插件」→「设计工作台」里，每个部分都能单独开关，马上生效：工作台、自动打开预览、其他模式的预览工具、其他模式的设计技能、设计模式。
- 只想在设计模式里做设计：关掉两个「（其他模式）」，标准、创造等模式就不带设计的工具和技能了。
- 关掉「自动打开预览」后，模型写的设计稿只在右侧栏给一个「预览刚写的 …」按钮，点了才开。

Design mode and per-part switches: new sessions can pick a Design mode (Standard's tools plus the design skill and sidebar previews, with a design persona). Under Plugins → Design Studio, the studio, automatic previews, the tool and skill in other modes, and the Design mode each have their own switch.

更新：`dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`

---

<a id="v033"></a>
## [v0.3.3](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.3.3) (2026-10-25)

**Windows 上的修正**

- Windows 上历史、参考图、设置放进用户目录，文件路径按 Windows 的写法。
- macOS 上用法不变。

Windows fixes: history, reference images and settings live in the user folder; file paths use Windows conventions.

更新：`dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`

---

<a id="v032"></a>
## [v0.3.2](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.3.2) (2026-10-21)

**安全修复**

安全修复，建议升级。

- **预览服务**：项目里的软链接读不到项目外的文件；预览页只和 DSH 通信，页面自己的脚本伪造不了点选、改字。
- **回退版本**：存档失败就不回退；历史存满了也不会丢掉要回退的那一版；不会顺着软链接写到项目外。
- **更稳**：预览服务器被回收后自动重开；断开时收掉连接；大页面原样透传；某些文件名不会再让 DSH 退出。
- **手机上看**：二维码跟着电脑上当前那一屏；手机连上时补发一次错过的换屏。
- 模型干活时改字按钮变灰，免得你的改动被模型覆盖。

Security fixes — please update. Symlinks can no longer read files outside the project, and the preview only talks to DSH. Restoring a version never writes outside the project and refuses to run if the backup fails. The phone QR code follows the screen you are on.

安装 / 升级：`dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`，装完重启 DSH。

---

<a id="v031"></a>
## [v0.3.1](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.3.1) (2026-10-19)

Windows 修复：在 Windows 上选中元素时，告诉模型的文件路径改成反斜杠，模型能直接找到文件。

Windows fix: picked elements now report file paths with backslashes on Windows.

---

<a id="v030"></a>
## [v0.3.0](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v0.3.0) (2026-10-19)

**DSH 设计工作台首发**

第一个公开版本。DSH 右侧栏的设计工作台：模型做网页、App、海报、幻灯片时，一屏屏生成在画布上，套好设备外框，看到哪里不对点一下就能让模型改。

![演示](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/demo.gif)

### 能做什么
- **画布**：同一目录的几屏并排摆好，生成时一屏屏长出来；手机 / 平板 / 浏览器外框
- **点选改**：点元素或框一块区域，整理成一段文字进输入框，补一句话发出去
- **设计规范**：页面里的设计变量分组列出，点一个就能让模型改它，全部屏幕一起变
- **版本**：每轮对话前后自动存一版，名字就是你那句话；看旧版、左右拖动对比、一键回去
- **导出**：单屏带外框、整套展示图，存进设计目录并复制到剪贴板
- **在手机上看**：扫码在手机上打开，电脑上选哪屏手机跟着跳
- **可点原型**：屏和屏之间画跳转箭头，演示模式里点按钮就切屏
- **还有**：多尺寸并排、在预览里直接改字、拖入参考图取色、开发服务器代理（热更新照常）
- 自带 `ui-design` 技能，模型做设计时自己加载

### 安装
```sh
dsh plugin add https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz
```
装完重启 DSH。DSH「插件」页里显示为「设计工作台」。

---
