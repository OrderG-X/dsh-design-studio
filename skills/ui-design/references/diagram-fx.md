# 申报书炫酷样式 `fx-*`（`diagram.css` 专项部件）

课题申报书、结题报告、开题、教学成果奖、育人模式与人才培养框架图默认用这套立体渐变部件（素净黑白/期刊论文用 `references/diagram.md` 普通四类图）。部件都在 `diagram.css` 内，勿从零重写；「先理逻辑骨架」与版块关系原则照常执行。

## 入口与配色

- 复制 `tokens.css` 与 `diagram.css`，以 `<body class="dg-page fx-page">` 起步（去点阵底则省 `fx-page`），不套 `.mm / .tr / .rm / .ar`；推荐画幅 `1600` 宽、高度随内容，2–3 个 `fx-panel`。
- 三种色调类挂在任意父/子层向下继承：`fx-main`（默认主色 `--color-primary`）、`fx-warm`（红 `--color-danger`，问题/结论标签）、`fx-cool`（主色互补，目标/场景），深色模式自动适配。

## 部件速查

- **布局骨架**：`fx-wrap`（整页）、`fx-head`（页头含 `fx-gem` 眉标 + `fx-title` 渐变大标题）、`fx-panel`（大面板）、`fx-sec`（左 `fx-rail` 竖排层名 ≤ 6 字 + 右内容）、`fx-flow`（等宽多栏自动粗箭头，可用 `--fx-at: 36%` 调箭头高度）、`fx-col`（单栏纵排）、`fx-bridge`（层间 `fx-arrow down` + `fx-ribbon` 丝带横幅）、`fx-map`（五栏对照：问题 | 箭头 | 内容 | 箭头 | 目标，`--fx-cols` 调栏宽）。
- **内容件**：`fx-band`（色带栏题 `<i></i>名称<small>副题</small>`）、`fx-card`（白卡）、`fx-tag`（红立体结论标签 2–6 字）、`fx-slab`（立体板）、`fx-item`（左色条条目，`.solid` 实心，配 `<b class="fx-num">1</b>`）、`fx-list`（编号列表）、`fx-arrow`（粗箭头，`.left/.down/.up`）、`fx-loop`（栏下回环闭环箭头）、`fx-core` / `fx-disc`（发光核心球 / 立体圆台）、`fx-shift`（灰→红转变块）。

## 骨架示例

```html
<body class="dg-page fx-page">
<main class="fx-wrap">
  <header class="fx-head"><span class="fx-gem">课题申报 · 研究框架</span><h1 class="fx-title">「三环联动」社区阅读推广模式</h1><p>以三所社区图书馆为试点</p></header>
  <section class="fx-panel">
    <div class="fx-sec">
      <div class="fx-rail">三环联动</div>
      <div>
        <div class="fx-flow" style="--fx-at: 36%">
          <div class="fx-col"><div class="fx-band"><i></i>引读</div><div class="fx-card"><small>理论对接</small><b>阅读动机理论</b></div><span class="fx-tag">兴趣引领</span></div>
        </div>
        <div class="fx-loop" style="margin-inline: 12%"><span>循环推进 · 螺旋上升</span></div>
      </div>
    </div>
    <div class="fx-bridge"><i class="fx-arrow down fx-cool"></i><span class="fx-ribbon">三环落到三类场景</span><i class="fx-arrow down fx-cool"></i></div>
    <div class="fx-sec fx-cool"><div class="fx-rail">三类场景</div><div class="fx-flow">…</div></div>
  </section>
</main>
```

每节挑 2–3 种部件即可不堆满；自写文字用 `calc(16px * var(--dg-scale, 1.25))` 起步。
