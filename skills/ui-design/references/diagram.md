# 图表（kind: diagram）

思维导图、技术路线图、产品路线图、架构图。复制技能目录 `tokens.css` 与 `diagram.css` 进设计目录，写语义骨架由 CSS 自动排布连线（**勿改 `diagram.css`**，结构/字号/溢出错误由 `check_design` 实测）。

## 选型

| 需求 | 类型 | 根元素 |
| --- | --- | --- |
| 脑图、大纲、知识梳理 | 思维导图 | `<div class="dg mm">` |
| 申报书/论文研究步骤与方法流 | 技术路线图 | `<div class="dg tr">` |
| 按季度/月份排期的版本规划 | 产品路线图 | `<div class="dg rm">` |
| 分层系统架构 / 申报书总体研究框架 | 架构图（层间加 `dg-links`） | `<div class="dg ar">` |

「技术路线」按时间排期走 `.rm`，按步骤递进走 `.tr`；带任意回环的流程图手画 SVG 连到框边。

## 通用骨架与变量

`<body class="dg-page"><main class="dg-canvas">` 内放可选 `<header class="dg-head">`、主图、可选 `<footer class="dg-foot">`。分支色自动取自 `tokens.css`（可用 `c1`–`c6` 指定，根元素加 `data-tone="mono"` 仅主色或 `data-tone="multi"` 多色）；调间距/字号在 `<style>` 覆盖 `--gx` / `--dg-scale`。

## 四类骨架速查

- **思维导图 `.mm`**：`<div class="dg mm"><div class="mm-root">主题<small>副题</small></div><ul class="mm-side mm-right"><li><span class="mm-node">一级</span><ul><li><span class="mm-node">二级</span></li></ul></li></ul><ul class="mm-side mm-left">…</ul></div>`。≥5 分支左右均分；一级 3–7 支、≤4 层、关键词 2–12 字。
- **技术路线图 `.tr`**：`<section class="tr-stage"><h3 class="tr-label">阶段</h3><div class="tr-body"><div class="tr-row"><div class="tr-box">步骤</div></div></div><div class="tr-out"><b>成果 1</b>数据集</div></section>`。阶段间与行间自动画箭头与分叉汇合（勿隐藏 `.tr-body::before` / `.tr-row::before/::after`）；同行先后加 `.tr-row.seq`；框可标 `.soft` / `.key`；竖排阶段名根加 `data-label="vertical"`；3–6 阶段。
- **产品路线图 `.rm`**：`<div class="dg rm" style="--cols: 4"><div class="rm-head"><span>Q1</span>…</div><section class="rm-lane"><h3 class="rm-name">泳道</h3><div class="rm-track"><div class="rm-bar done" style="--from:1;--span:2">任务</div><div class="rm-ms" style="--at:2">发布</div></div></section><div class="rm-now" style="--at:2.4"><span>今天</span></div></div>`。状态可加 `.done` / `.plan`，里程碑可加 `.mid` / `.end`；3–7 泳道。
- **架构图 `.ar`**：`<div class="dg ar"><div class="ar-main"><section class="ar-layer"><h3 class="ar-name">层名</h3><div class="ar-mods"><div class="ar-mod key">模块</div></div></section><div class="dg-links"><div class="dg-link"><b>落实</b></div></div>…</div><aside class="ar-side">…</aside></div>`。上用户下基础；分组用 `.ar-group`，同层递进用 `.ar-mods.seq`，贯穿侧栏 `ar-side` ≤2 栏，3–7 层。

## 先理逻辑，确认了再画

框架图、模式图、技术路线图、架构图（三块以上且块间有支撑/对应关系）**首次新画必须先列逻辑骨架请用户确认**（即便给了完整原文或参考图；导图、产品路线图、改已有图可省）：

1. 在回复中用十几行内列清：**核心**、**几块**、**关系**（如 `问题① ↔ 内容① ↔ 目标①`、`实践 —支撑→ 课堂`）、**版式**，推断出的关系标「（推测）」。
2. 用 `ask_user_question` 或回复等确认（用户说「直接做」则列完即画）；画图时逐条落实为可见连线/编号。

## 版块之间要有关系

动笔前理清谁支撑谁、谁对应谁，每屏至少用 2–3 种表达：**带关系词箭头**（`dg-link` 配 `up/right/left/two` 或层间 `dg-links`）、**上下对齐成栏**、**同编号同色对应**、**中心核心辐射或回环**、**层内递进（`seq`）**。画完自查无孤立散块。

## 照参考图画

收到〔参考图〕先拆分层数、栏数、层名形态、箭头与色彩占比；可不套 `.mm/.tr/.rm/.ar` 改写自由 HTML + `dg-link`，立体渐变申报书风格直接用 `fx-*`；只学画法不抄字，画完并排比对。

## 申报书炫酷样式

课题申报书、结题报告、教学成果奖与育人模式框架图默认使用立体渐变 `fx-*` 部件（`diagram.css` 内置），详见 `references/diagram-fx.md`。

## 字号

贴进 Word（约 16cm 宽）会等比缩字：**正文字号 ≥ 画幅宽 ÷ 70**（1600 宽约 23px、1200 宽约 17px），整体调大改 `.dg-page { --dg-scale: 1.6 }`；申报书插图优先 1200×900 或 1100×1400，放不下就删减或拆图（加大画幅只会让 Word 里的字更小）。
