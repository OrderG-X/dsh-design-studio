# 独立宿主 / Standalone hosts

独立版通过本机 MCP 连接 Design Studio。每个 MCP 连接绑定一个工作区会话，画布 URL 来自该会话。
The local MCP server binds each connection to a workspace session and returns that session’s canvas URL.

## 接入 / Setup

- 用 `design-studio install <host>` 接入并重新加载宿主。可用参数为 Claude Code（`claude`）、Codex（`codex`）、Cursor（`cursor`）、OpenCode（`opencode`）、VS Code（`vscode`）、Windsurf（`windsurf`）和 Antigravity（`antigravity`）。
  Run `design-studio install <host>` and reload the host. Use one of the seven host identifiers above.
- 默认安装到用户级。可加 `--scope project` 安装到当前项目，Windsurf 仅支持 `--scope user`。用相同范围执行 `design-studio uninstall <host>` 可卸载。两个命令均支持 `--dry-run` 预览操作。
  Installation defaults to user scope. Use `--scope project` for the current project. Windsurf supports user scope only. Run `design-studio uninstall <host>` with the same scope to remove it. Both commands accept `--dry-run`.
- T3 Code 等通用宿主可运行 `design-studio install generic` 获取 stdio MCP 配置，并将该注册加入宿主的 MCP 配置。T3 Code 可在其 MCP 设置中添加。
  For T3 Code and other hosts, run `design-studio install generic` and add the printed stdio registration to the host’s MCP configuration. In T3 Code, add it through the MCP settings.
- `design-studio` 可替换为 `node /绝对路径/bin/design-studio.js`。MCP 进程应在项目目录启动，或传 `--workspace <dir>`。
  Substitute `node /absolute/path/bin/design-studio.js` if needed. Set the MCP working directory or pass `--workspace <dir>`.
- 用 `design-studio doctor` 查 Node、浏览器、目录权限及守护进程状态。
  Use `design-studio doctor` to check Node.js, the browser, data permissions and daemon status.

## 九个工具 / Nine tools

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

## 一次设计 / A design task

1. 调 `begin_design_task`。新稿有可显示的首屏后立即调 `preview_page`。已有项目先启动自己的开发服务器，再预览对应地址。
   Call `begin_design_task`, then `preview_page` once you have a screen. For an existing project, start its development server and preview its local URL.
2. 将画布 URL 放进宿主的右侧预览。Codex App、T3 Code、Cursor、VS Code 有内置浏览器或 Preview 时，优先通过宿主的预览能力打开。纯终端使用系统浏览器并排显示。
   Open the returned canvas URL in the host’s right-hand browser or Preview panel when available. In a terminal, open it in your browser alongside the terminal.
3. 改真实设计文件或已有工程的源码。遇到画布上的手改，先读 `studio_context` 和 `read_design_changes`，按已确认的版本继续。
   Edit the design files or project source. When the canvas changes by hand, read `studio_context` and `read_design_changes` before editing.
4. 用 `check_design` 查尺寸与布局，用 `look_design` 看真实画面并走通相关交互。验证后调 `finish_design_task`，带上实际状态。
   Run `check_design` and `look_design`, exercise the relevant interactions, then call `finish_design_task` with the actual outcome.

右侧预览可先用 `design-studio ui --no-open` 取链接。一个目录有多个会话时用 `design-studio sessions` 查 ID，再加 `--session <id>`。
Use `design-studio ui --no-open` to print the canvas URL. When several sessions share a workspace, run `design-studio sessions` and pass `--session <id>`.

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
node /absolute/path/bin/design-studio.js ui --no-open
node /absolute/path/bin/design-studio.js open http://localhost:5173 --no-open
node /absolute/path/bin/design-studio.js check --sizes 390x844,1280x800
node /absolute/path/bin/design-studio.js look --full --output-dir /tmp/studio-shots
node /absolute/path/bin/design-studio.js feedback --wait --timeout 30000
```

CLI 截图以文件路径返回。`--json` 输出附文件摘要，适合宿主读取。
The CLI returns screenshots as file paths. `--json` includes file summaries for host tooling.

## 功能范围 / Availability

独立版仅开放上面九个 MCP 工具。公网分享、手机局域网预览、作品投稿以及 DSH 的素材工具属于 DSH 宿主功能。
Standalone exposes the nine tools above. Public sharing, phone preview over LAN, submissions and DSH asset tools require the DSH host.
