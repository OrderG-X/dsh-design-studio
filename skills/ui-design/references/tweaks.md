# 调节滑块（`tweaks.json`）

用户要滑块调参或收到〔调节滑块〕时，全套完成后挑 3–5 个最值得试的维度写入设计目录 `tweaks.json`（上限 8 个，格式/未接线/默认值漂移由 `check_design` 自动核对）：

```json
{ "tweaks": [
  { "id": "density", "label": "留白", "var": "--density", "min": 0.8, "max": 1.4, "step": 0.05, "value": 1 },
  { "id": "radius", "label": "圆角", "var": "--radius-md", "min": 0, "max": 24, "unit": "px", "value": 12 },
  { "id": "brand", "label": "主色", "var": "--color-primary", "type": "color", "value": "#c26a32" },
  { "id": "layout", "label": "排法", "attr": "data-layout", "options": [{ "label": "两列", "value": "grid" }, { "label": "大图", "value": "list" }], "value": "grid" }
] }
```

- **真实接线**：`var` 在 `tokens.css` 的 `:root` 设相同默认值（倍数类用 `calc(var(--space-4) * var(--density))`）；`attr`（须 `data-` 开头）给每项选项写对应 CSS 规则（`[data-layout="list"] …`）并在 `<html>` 标默认属性。
- **收到〔调节〕**：将拖好的值写回样式源文件并同步更新 `tweaks.json` 对应 `value`。
