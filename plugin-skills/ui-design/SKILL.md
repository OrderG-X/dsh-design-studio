---
name: ui-design
description: Design, preview, restyle and check user interfaces with Design Studio. Use when the user wants a new page, app screen, poster, slides, diagram or other visual design, wants an existing project to look better, or asks to open the design canvas, annotate a page, or check layout, contrast and overflow. 用设计工作台做界面、改版美化、预览标注和检查排版时使用。
---

# Design Studio

Use the `design-studio` MCP tools to work on real HTML and CSS beside the conversation. 在对话旁的画布里做真实页面，边改边看。

The full design guide ships with this plugin. Paths are relative to this file. 完整规范随插件提供，路径相对本文件：

- `../../skills/ui-design/references/standalone-host.md`: the tools and workflow for this host. Read it first. It takes precedence where the two differ. 宿主指南，先读，有出入时以它为准。
- `../../skills/ui-design/SKILL.md`: the design process, page types, tokens and self-check. Read it before designing. 设计流程与自查，动手前读。
- `../../skills/ui-design/references/` and `../../skills/ui-design/tokens.css`: open the ones the guide asks for. 按规范指引按需读取。

Tools the guide mentions but this host does not list are DeepSeek Harness features. Skip them and continue with your own file tools. 规范里提到而当前没有的工具属于 DSH，跳过即可。

## Open the canvas 打开画布

1. Call `begin_design_task` before the first edit. Keep the returned `taskId`.
2. If `open_studio` is available, the host can show Design Studio as a native panel. Call it once, the first time the user needs the canvas. 有 `open_studio` 时首次调用一次，画布会在宿主右侧的原生面板打开。
3. Call `preview_page` as soon as the first screen exists, and again after later changes. It refreshes the open panel, so do not call `open_studio` again unless the user closed the panel. 之后统一用 `preview_page` 刷新。
4. If `open_studio` is not available, call `preview_page`, then run `design-studio ui` to open the canvas in its own window. 没有 `open_studio` 时，用 `design-studio ui` 打开独立窗口。

If the command is not on PATH, run `node ../../bin/design-studio.js ui --workspace <project>` with the script path resolved from this file.

Never paste a `localhost` or `127.0.0.1` link in a reply, and never ask the user to open one. Say that the canvas is open, or what changed in it. 回复里不贴 `localhost` 或 `127.0.0.1` 链接，只说画布已打开或改了什么。The only exception is a session without a desktop, such as SSH, when the user asks for the link.

Pass absolute paths to `preview_page`. The plugin may start in its own folder instead of the project. If a tool accepts `workspace` and asks for it, pass the absolute path of the project. 给 `preview_page` 传绝对路径，工具要求 `workspace` 时传项目的绝对路径。

## Work and verify 修改与验收

1. Edit the design files or the project's own source. Before changing a page the user may have touched, read `studio_context` and `read_design_changes`, and keep their edits. 先读用户的手改再动文件。
2. When the user turns on continuous design, call `wait_for_feedback`, fix only the selected element or area, then confirm it with `ack_feedback`. 持续设计时只改选中的范围，改完确认。
3. Run `check_design` for overflow, contrast, overlap and missing assets. Review `look_design` screenshots yourself and try the main interactions.
4. Call `finish_design_task` with the `taskId` and the real outcome. Then tell the user in a few sentences what was delivered and what is left. 如实收尾。
