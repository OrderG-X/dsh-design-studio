# 邮件（kind: email）

> 禁 flex/grid、须用 `<table>`、样式行内化、禁脚本/外链与对比度由 `check_design` 强检。

- **兼容结构**：外层满宽背景表套 600px 居中主表，核心样式全写 `style="..."`（`<style>` 仅放手机 `@media` 100% 宽）；字体用 `Arial, "PingFang SC", "Microsoft YaHei", sans-serif` 兜底；主按钮做「防弹按钮」（带底色 `<td>` + `<a>`，高 44–48px）；不靠背景图承载关键信息。
- **版式**：Logo + 隐藏 preheader → 单主标题（24–28px）+ 主图（带 `alt`）+ 2–3 短段（16px / 行高 1.6）+ 唯一主按钮 → 灰字公司信息与退订链接；兼顾手机深色模式反转阅读。
