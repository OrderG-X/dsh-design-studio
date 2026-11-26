# 调节滑块（tweaks.json）

用户说「做几个滑块」「让我自己调」，或消息以〔调节滑块〕开头时：全套做完后，挑 3–5 个这套设计最值得试的维度（留白疏密、圆角、主色、标题字号、卡片排法……），写进设计目录的 `tweaks.json`。右侧工作台把它们列成滑块，用户拖的时候所有屏一起变（只改页面上的 CSS 变量和 `<html>` 上的属性，不动文件），满意了写回文件或交给你。

```json
{ "tweaks": [
  { "id": "density", "label": "留白", "var": "--density", "min": 0.8, "max": 1.4, "step": 0.05, "value": 1, "note": "卡片和区块的内边距" },
  { "id": "radius", "label": "圆角", "var": "--radius-md", "min": 0, "max": 24, "unit": "px", "value": 12 },
  { "id": "brand", "label": "主色", "var": "--color-primary", "type": "color", "value": "#c26a32" },
  { "id": "layout", "label": "商品排法", "attr": "data-layout", "options": [{ "label": "两列", "value": "grid" }, { "label": "大图", "value": "list" }], "value": "grid" }
] }
```

- `var` + `min` / `max`（+ `unit`）→ 滑块；`var` + `"type": "color"` → 取色；`options` → 几选一（`var` 或 `attr`，`attr` 只能是 `data-` 开头）。`label` 两到四个字，最多 8 个。
- **要真接上**：每个变量在 `tokens.css` 的 `:root` 里有默认值（和 `value` 一样），样式里真用到它；倍数类的写成 `padding: calc(var(--space-4) * var(--density))`。几选一的属性：样式里给每个选项写规则（`[data-layout="list"] .grid { grid-template-columns: 1fr }`），默认选项写在每屏的 `<html data-layout="grid">` 上。
- 写完调 `check_design`，末尾会列出没接上的滑块，照着补。
- 消息以〔调节〕开头：用户拖好了值（「原来 → 现在」），照着改样式源文件，`tweaks.json` 里对应的 `value` 也改成新值；相关的地方可以顺手协调。
