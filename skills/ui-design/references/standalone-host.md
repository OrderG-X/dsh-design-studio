# 独立宿主 / Standalone hosts

独立版通过本机 MCP 连接 Design Studio。每个 MCP 连接绑定一个工作区会话，画布按宿主能力在原生面板或独立窗口里打开。
The local MCP server binds each connection to a workspace session. The canvas opens in a native panel or its own window, depending on the host.

## 画布在哪里打开 / Where the canvas opens

| 宿主 / Host | 打开方式 / How it opens |
| --- | --- |
| Codex（已装插件 / with the plugin） | 右侧原生面板。首次调 `open_studio`，之后用 `preview_page` 刷新 / Native side panel. Call `open_studio` once, then refresh with `preview_page` |
| Antigravity（已装插件 / with the plugin） | 侧边面板，用法与 Codex 相同。命令行版用独立窗口 / Side panel, used the same way as Codex. The CLI uses its own window |
| Grok Build 桌面版，原 Cursor（已装插件 / with the plugin） | Agent 窗口右侧的画布面板。每个对话调一次 `open_studio`，再照它返回的步骤做完 / Canvas panel of the Agents Window. Call `open_studio` once per conversation, then carry out the steps it returns |
| 支持 MCP Apps（`ui://`）的宿主 / Hosts with MCP Apps (`ui://`) | 宿主内的原生面板，用法相同 / Native panel inside the host, used the same way |
| 终端宿主，如 Claude Code CLI、Grok Build 终端版、OpenCode / Terminal hosts such as Claude Code CLI, Grok Build TUI and OpenCode | 运行 `design-studio ui`，画布在没有地址栏的独立窗口打开 / Run `design-studio ui` to open the canvas in its own window without an address bar |
| SSH 或没有桌面的环境 / SSH or no desktop | `design-studio ui` 显示链接，由用户转发端口后打开 / `design-studio ui` prints the link for the user to open through a forwarded port |

- 用户可以自己点开设计台，不用等你来开：Codex 在侧栏「更多 → Design Studio」（刚装完先点进一次「插件」页），Antigravity 在对话右侧面板「+ → 插件 → Design Studio」（侧栏也有，但那是整页、没有对话，要求会复制好让用户粘贴到新对话），Grok Build 桌面版在 Agent 窗口右侧面板的 Canvas 里（新项目要先由你用 `open_studio` 打开一次才会出现）。Codex 和 Antigravity 点开是设计列表，选一个或新建，Grok Build 点开是当前项目的画布。用户问在哪打开时照此告诉他们。
  The user can open Design Studio without you: in Codex under More in the sidebar (open the Plugins page once after installing), in Antigravity under + → Plugins → Design Studio in the side panel of a conversation (the sidebar entry is a full page with no conversation, where requests are copied for the user to paste into a new one), in Grok Build desktop under Canvas in the side panel of the Agents Window (in a new project only after you have called `open_studio` once). In Codex and Antigravity it opens on a list of designs to pick from or add to, in Grok Build on the canvas of the current project. Tell the user this when they ask where it is.
- 工具列表里有 `open_studio` 就说明画布能在宿主里打开。每个对话只需调一次，用户关掉面板后才重新打开。
  `open_studio` appears in the tool list when the canvas can open inside the host. Call it once per conversation, and again only after the user closes the panel.
- 在 Grok Build 桌面版，`open_studio` 只准备好画布，还要做两步才看得到。先用 `open_resource` 打开它给的画布文件，再把它给的监听命令放到后台。用户在画布上发消息时，监听会叫醒对话，这时调 `wait_for_feedback`。每次调工具都带上 `workspace`。同一个项目开了多个对话时，画布上的消息发给最后启动监听的那个对话。画布文件由设计台自己写，不要改。面板里是完整画布，设计一改就自己刷新。接入开发服务器的页面、别人做的设计（素材库、设计包来的）在面板里是静态的，用户想操作它时，运行 `design-studio ui` 打开独立窗口。面板没有沙盒隔开页面脚本和画布，来路不明的项目也用独立窗口看。它给的是浏览器面板的链接时，照返回的步骤做。
  In Grok Build desktop, `open_studio` only prepares the canvas. Two steps remain: open the canvas file it returns with `open_resource`, then run the watch command it returns in the background. The command wakes the conversation when the user sends something from the canvas. Call `wait_for_feedback` then. Pass `workspace` in every tool call. When several conversations share a project, messages from the canvas go to the one which started its watch command last. Design Studio writes the canvas file itself, so never edit it. The panel is the whole canvas and refreshes when the design changes. Pages of a dev server and designs by others (library, design pack) are static in it: to let the user operate one, run `design-studio ui`, which opens a separate window. The panel has no sandbox between page scripts and the canvas, so show projects from an untrusted source in the separate window as well. When it returns a link for the browser panel instead, follow the steps it lists.
- 回复里不要贴 `localhost` 或 `127.0.0.1` 链接，也不要让用户去浏览器里打开。只说画布已打开，或说明改了什么。
  Never paste a `localhost` or `127.0.0.1` link in a reply or ask the user to open one. Say that the canvas is open, or what changed.
- 独立窗口使用单独的浏览器资料，不影响日常浏览器。本机没有 Chrome、Edge、Chromium 或 Brave 时，会改用默认浏览器并说明原因。
  The window uses its own browser profile, separate from everyday browsing. Without Chrome, Edge, Chromium or Brave, the canvas opens in the default browser and the command says so.

## 接入 / Setup

- 用 `design-studio install <host>` 接入并重新加载宿主。可用参数为 Claude Code（`claude`）、Codex（`codex`）、Grok Build（`grok`，桌面版和终端版一起装；只装桌面版用 `cursor`）、OpenCode（`opencode`）、VS Code（`vscode`）、Windsurf（`windsurf`）和 Antigravity（`antigravity`）。
  Run `design-studio install <host>` and reload the host. Use one of the host identifiers above. `grok` covers both the Grok Build desktop app and the TUI, `cursor` only the desktop app.
- Codex 会优先安装原生插件，并清理 3.0 留下的 MCP 条目和技能，避免重复。手动改过的内容会保留并给出说明。装好后点进一次「插件」页或重启 Codex。电脑上只有 Codex 桌面版、没有命令行也能装（macOS）。旧版 Codex 不支持插件时，自动改为直接注册。
  For Codex, the command installs the native plugin and removes the 3.0 MCP entry and skill, so nothing is registered twice. Anything you edited is kept and reported. Open the Plugins page once afterwards, or restart Codex. On macOS the Codex app alone is enough, without the command line. Codex versions without plugin support get a direct registration instead.
- 也可以从 Git 安装插件。Grok Build 终端版运行 `grok plugin install OrderG-X/dsh-design-studio --trust`（找不到 Node 时先 `grok plugin uninstall design-studio --confirm`，再运行 `design-studio install grok`）。Antigravity 请用 `design-studio install antigravity`。Codex 先运行 `codex plugin marketplace add OrderG-X/dsh-design-studio`，再运行 `codex plugin add design-studio@design-studio`。Claude Code 先运行 `claude plugin marketplace add OrderG-X/dsh-design-studio`，再运行 `claude plugin install design-studio@design-studio`。
  You can also install the plugin from Git. For Grok Build TUI, run `grok plugin install OrderG-X/dsh-design-studio --trust`. If it cannot find Node, run `grok plugin uninstall design-studio --confirm`, then `design-studio install grok`. For Antigravity, use `design-studio install antigravity`. For Codex, run `codex plugin marketplace add OrderG-X/dsh-design-studio`, then `codex plugin add design-studio@design-studio`. For Claude Code, run `claude plugin marketplace add OrderG-X/dsh-design-studio`, then `claude plugin install design-studio@design-studio`.
- 从程序坞启动的 Codex 找不到 Node 时，运行 `design-studio install codex`，插件会记下 Node 的绝对路径。
  If Codex cannot find Node when opened from the Dock, run `design-studio install codex`. It saves the absolute Node path in the plugin.
- 默认安装到用户级。可加 `--scope project` 安装到当前项目，Grok Build（`grok`）和 Windsurf 仅支持 `--scope user`。用相同范围执行 `design-studio uninstall <host>` 可卸载。两个命令均支持 `--dry-run` 预览操作。
  Installation defaults to user scope. Use `--scope project` for the current project. Grok Build (`grok`) and Windsurf support user scope only. Run `design-studio uninstall <host>` with the same scope to remove it. Both commands accept `--dry-run`.
- T3 Code 等通用宿主可运行 `design-studio install generic` 获取 stdio MCP 配置，并将该注册加入宿主的 MCP 配置。T3 Code 可在其 MCP 设置中添加。
  For T3 Code and other hosts, run `design-studio install generic` and add the printed stdio registration to the host’s MCP configuration. In T3 Code, add it through the MCP settings.
- `design-studio` 可替换为 `node /绝对路径/bin/design-studio.js`。MCP 进程应在项目目录启动，或传 `--workspace <dir>`。
  Substitute `node /absolute/path/bin/design-studio.js` if needed. Set the MCP working directory or pass `--workspace <dir>`.
- 用 `design-studio doctor` 查 Node、浏览器、独立窗口、重复注册、目录权限及守护进程状态。
  Use `design-studio doctor` to check Node.js, the browser, the app window, duplicate registrations, data permissions and daemon status.

## 工具 / Tools

以下工具在所有宿主可用。支持原生面板的宿主另有 `open_studio`，用来打开面板。
These tools are available in every host. Hosts with native panels also list `open_studio`, which opens the panel.

| 工具 / Tool | 用途 / Purpose |
| --- | --- |
| `begin_design_task` | 开始一次设计任务 / Mark the start of a design task |
| `preview_page` | 打开 HTML 文件、设计目录或本机开发服务器 / Open HTML, a design directory or a local dev server |
| `check_design` | 检查溢出、遮挡、对比度及资源 / Check overflow, overlap, contrast and assets |
| `look_design` | 截图检查构图与真实渲染 / Review rendered screenshots |
| `studio_context` | 读取当前画布和任务上下文 / Read the current canvas and task context |
| `read_design_changes` | 分批读取用户在画布中的手改 / Read manual canvas edits in batches |
| `wait_for_feedback` | 接收点选、画笔标注或修复便签 / Receive selections, brush marks or fix notes |
| `ack_feedback` | 确认已经接收的反馈或变更批次 / Acknowledge received feedback or a batch of changes |
| `finish_design_task` | 记录任务结束和状态 / Record the task outcome |
| `find_photos` | 占位照片、博物馆实物抠图、材质、画作 / Placeholder photos, museum cut-outs, textures and paintings |
| `find_icons`、`use_icons` | 找图标，一次取齐整套 / Search icons and take a whole set at once |
| `find_components` | 找交互组件和动效，取源码 / Search interactive components and take their source |
| `use_fonts` | 把字体库里的字体装进设计 / Bring fonts from the library into the design |
| `pick_style` | 按气质挑配色、字体和圆角 / Choose colors, type and corners by mood |
| `extract_design_system` | 从网站或项目提取设计规范 / Extract design guidelines from a site or project |
| `save_frame` | 把外壳存进外壳库 / Save a shell to the library |
| `handoff_design`、`compare_design` | 转成代码的说明，还原度对比 / Hand-off notes for code, visual diff with the real page |

## 一次设计 / A design task

1. 调 `begin_design_task`。新稿有可显示的首屏后立即调 `preview_page`。已有项目先启动自己的开发服务器，再预览对应地址。
   Call `begin_design_task`, then `preview_page` once you have a screen. For an existing project, start its development server and preview its local URL.
2. 有 `open_studio` 时首次调用它打开画布（Grok Build 桌面版还要做完它返回的两步），之后每次 `preview_page` 都会刷新同一个面板。纯终端运行 `design-studio ui` 打开独立窗口，已打开的窗口会自动更新。
   If `open_studio` is available, call it once to open the canvas. In Grok Build desktop, also carry out the two steps it returns. Each later `preview_page` refreshes that panel. In a terminal, run `design-studio ui` to open the canvas window. An open window updates by itself.
3. 改真实设计文件或已有工程的源码。遇到画布上的手改，先读 `studio_context` 和 `read_design_changes`，按已确认的版本继续。
   Edit the design files or project source. When the canvas changes by hand, read `studio_context` and `read_design_changes` before editing.
4. 用 `check_design` 查尺寸与布局，用 `look_design` 看真实画面并走通相关交互。验证后调 `finish_design_task`，带上实际状态。
   Run `check_design` and `look_design`, exercise the relevant interactions, then call `finish_design_task` with the actual outcome.

一个目录有多个会话时用 `design-studio sessions` 查 ID，再加 `--session <id>`。
When several sessions share a workspace, run `design-studio sessions` and pass `--session <id>`.

## 持续设计 / Continuous design

- 用户明确开启持续设计后，通过 `wait_for_feedback` 等待点选、画笔或便利贴。一次只处理当前选中的范围，并保留返回的反馈 ID 和租约。
  When the user starts continuous design, use `wait_for_feedback` for selections, brush marks and sticky notes. Keep the returned item IDs and lease for the current scope.
- 用 `ack_feedback` 确认已接收的项。变更回执跟随原批次确认，继续分批读取 `more` 指示的内容。
  Use `ack_feedback` for the items received. Acknowledge a change receipt with its original batch and keep reading while `more` is true.
- 修完便利贴并复查画面后，将设计目录 `fix-notes.json` 中对应 ID 的 `status` 改为 `resolved`，保留记录及其他字段。
  After verifying the fix in the canvas, set the matching `fix-notes.json` record’s `status` to `resolved` and keep the record and its other fields.
- 尚未修好的项保持 `open`，在 `detail` 简短说明原因。用户结束持续设计后收尾任务。
  Keep unfinished items `open` and explain the blocker in `detail`. Finish the task when the user ends continuous design.

## 终端 / Terminal

```sh
node /absolute/path/bin/design-studio.js ui
node /absolute/path/bin/design-studio.js open ./design/index.html
node /absolute/path/bin/design-studio.js check --sizes 390x844,1280x800
node /absolute/path/bin/design-studio.js look --full --output-dir /tmp/studio-shots
node /absolute/path/bin/design-studio.js feedback --wait --timeout 30000
```

`ui` 和 `open` 默认打开独立窗口。加 `--browser` 改用默认浏览器，加 `--url` 或 `--no-open` 只显示链接。链接含一次性票据，只能打开一次。
`ui` and `open` use the app window by default. Pass `--browser` for the default browser, or `--url` or `--no-open` to print the link only. The link contains a one-time ticket and works once.

CLI 截图以文件路径返回。`--json` 输出附文件摘要，适合宿主读取。
The CLI returns screenshots as file paths. `--json` includes file summaries for host tooling.

## 功能范围 / Availability

独立版的功能和在 DSH 里一样：素材库、收藏、设计规范、外壳库、手机预览、在线链接、设计包、投稿、转成代码和还原度对比都在。
Standalone has the features of the DSH plugin: the library, favorites, design guidelines, shells, phone preview, online links, design packages, submissions, code hand-off and visual diff.

- 用户存过设计规范或外壳时，`begin_design_task` 和 `studio_context` 的返回里有 `library`，写着默认用哪套、放在哪。照它做，用户另有要求时以用户为准。
  When the user has saved design guidelines or shells, `begin_design_task` and `studio_context` return `library` with the default one and where it is. Follow it unless the user asks for something else.
- 素材要联网下载，只在用到时才下，来自 npm 镜像，下过的留在本机。不想联网就设环境变量 `DESIGN_STUDIO_OFFLINE=1` 再重启宿主，这时只有自带的和下载过的能用。
  Materials are downloaded from npm mirrors when they are needed and stay on this computer. Set `DESIGN_STUDIO_OFFLINE=1` and restart the host to stay offline with what is bundled or downloaded already.
- 「我的」里只列当前项目的设计，别的项目从首页打开。工具和画布只读写当前项目，以及用户的设计规范和外壳库。
  My designs lists the current project. Open designs of other projects from the home page. Tools and canvas only touch the current project and the user's guidelines and shells.
- Grok Build 桌面版的面板每取一次新内容会重新载入一下。投稿和还原度对比在面板里打不开，点了会另开独立窗口。模板里的脚本在面板里不运行，点链接换屏可以。
  The panel of Grok Build desktop reloads for a moment whenever it fetches something. Submissions and visual diff open in a separate window. Scripts inside templates do not run in the panel, links between their screens do.
