# 桌面软件（kind: desktop）

> 默认 1280×800（Windows 写 `content="desktop windows"`）、窗口按钮避让区（`winctl`）与点击区（≥ 24px）由 `check_design` 强检。

- **自适应不滚整窗**：`width: 100%; height: 100vh`，侧栏（220–260px）、列表（280–360px）、详情各用 `overflow: auto` 独立滚动，栏间 1px 分隔线，工具栏与可选 24px 状态栏常驻。Mac 顶菜单在系统栏不在窗内；Windows 传统软件可在标题栏下放菜单行。
- **高密度尺度与规范**：正文 13px（Mac）/ 14px（Win），说明 11–12px；行高 28–36，按钮/输入框高 28–32，工具栏图标钮 28×28；菜单项右标快捷键（`⌘N` / `Ctrl+N`）；Mac Sheet 按钮「取消 / 好」，Win 对话框「确定 / 取消」；设置页用侧边分组 + 右表单；空状态配简插画 + 说明 + 主按钮。
- **平台质感**：Mac（默认）用 `-apple-system, "SF Pro Text", "PingFang SC", sans-serif`，圆角 6–10，侧栏可轻毛玻璃；Win 11 用 `"Segoe UI Variable", "Microsoft YaHei UI", sans-serif`，浅灰云母底 + 白卡圆角 4–8 + 线条图标。深顶栏胶囊色不准时补 `<meta name="dsh-capsule" content="white|black">`。
