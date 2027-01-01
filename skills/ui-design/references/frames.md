# 套外壳（kind: framed）与新建外壳

外壳存放在 `~/.dsh/design-frames/<id>/`，独立版在 `~/.design-studio/design-frames/<id>/`（DSH 自带外壳见 `references/dshplugin.md`）。外壳篡改、脚本、PII、缺文件与 CSS 作用域违规由 `save_frame` 与 `check_design` 自动拦截。

## 套用已有外壳

1. 用 `cp` 原样复制外壳目录的样式、`assets/` 与位置 HTML 进设计目录（**勿手写**，须保留 `<template id="dsh-frame">` 指纹），只改 `<title>` 与 `data-slot` 内容，外壳文字/结构/样式/meta 一字不动。
2. 插件 `<style>` 每条选择器以 `[data-slot="main"]` 开头；默认继承外壳 `--*` 变量保一体感（仅用户要求独立风格时建 `tokens.css`）；不在槽位重画外壳已有标题/工具栏，弹窗/下拉不盖外壳；多屏小槽位名称与图标保持一致。

## 新建外壳并存库（`save_frame`）

1. 在独立源目录（如 `frames-src/<id>/`）建 `frame.json`（含 `id`/`name`/`size`/`css`/`frames[].slots`，必须含 `main` 槽位）、共享 CSS（带外壳类前缀，不写裸 `body`/`*`；颜色用 `--frame-*` 变量并补 `[data-theme="dark"]`）与各位置 HTML（顶层 `<div data-frame="<id>/<pos>">` 内放 `data-slot="main"`，`<body style="margin:0">`）。
2. 照参考截图量准尺寸与色值，文字全用虚构占位。
3. 调 `save_frame` 存库并对照返回的浅/深色截图迭代修正，存成后再从库目录 `cp` 使用。
