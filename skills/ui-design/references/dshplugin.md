# DSH 插件（kind: dshplugin）

为 DSH 桌面端设计插件界面（只写 `data-slot` 内，外壳篡改与未带 `[data-slot="main"]` 的样式污染均由 `check_design` 强检）。

## 做法与位置

1. **选位置**：未指定时给用户 4 选 1，对应技能目录 `frames/dsh/`（详细槽位尺寸见同目录 `frame.json`）：`sidebar.html`（左侧栏全页）、`settings.html`（设置分区）、`view.html`（会话标签页）、`panel.html`（右侧栏 574px 窄面板，单列为主）。一位置一屏。
2. **原样复制外壳**：用复制命令把 `dsh-shell.css` 与对应外壳 HTML 复制进设计目录（可改英文小写文件名与 `<title>`），外壳结构/文字/样式零改动。
3. **只填槽位**：主体写 `<div data-slot="main">`，图标槽（`entry-icon`/`button-icon`）放 16×16 `stroke="currentColor"` 线条 SVG，标签槽写 2–6 字插件名；多屏图标与名字一致。
4. **样式隔离与原生风格**：插件 `<style>` 每条选择器必须以 `[data-slot="main"]` 开头；深色覆盖用 `[data-theme="dark"] [data-slot="main"] …`。默认不用 `pick_style`/`tokens.css`，直接用 `dsh-shell.css` 内 `--dsh-*` 变量（正文 14px、标题 16–20px、1px `--dsh-line` 框、圆角 12–16、主钮高 28–32 `--dsh-btn`）。
5. **边界**：不画重复窗口/侧栏；插件弹窗/下拉菜单 `position: absolute` 留在 `main` 内不盖外壳；外壳占位账号勿换真 PII。其他软件外壳见 `references/frames.md`。
