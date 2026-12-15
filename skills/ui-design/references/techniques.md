# 材质与动作片段

先把静态终态做完整，再选能解释产品动作的片段组合。下例只拆解工艺思路（色值、尺寸和时间均随实物重做），同题材切勿机械照搬同一意象。

## 热敏纸与笔顺签名 · paceslip

纸边用一条连续锯齿 SVG，填色与纸面共用 `--paper`，紧贴纸底重叠 1px 避免漏光。出纸时固定槽口，移动纸卷；局部显影可从 `clip-path: inset(0 0 100% 0)` 过渡到 `inset(0)`。
签名按真实笔顺拆成无填充路径，每笔设 `pathLength="1"`，下一笔的 `--delay` 取前面各笔时长之和。只在签名动作后描线。

```css
.signed path { stroke-dasharray: 1 2; stroke-dashoffset: 0; }
@media (prefers-reduced-motion: no-preference) {
  .signed path { animation: write var(--time, .3s) ease-in-out var(--delay, 0s) both; }
}
@keyframes write { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
```

## 惯性与滚动联动 · miwen-vinyl

分层表现受力。盘面细纹随盘转，扇形反光相对光源静止。抽出唱片先加速，越过终点一点，再回落。用 `linear()` 的位置采样控制过冲，重物减小峰值。
滚动驱动（scroll-driven）让封套经过视口中心时正对读者。时间轴写在 animation 简写之后，避免被重置。

```css
@media (prefers-reduced-motion: no-preference) {
  .disc { transition: transform .46s linear(0, .3 15%, .86 42%, 1.03 66%, 1); }
  @supports (animation-timeline: view()) {
    .sleeve { animation: tilt linear both; animation-timeline: view(); animation-range: cover 0% cover 100%; }
  }
}
@keyframes tilt { from { rotate: -5deg; } 50% { rotate: 0deg; } to { rotate: 5deg; } }
```

## 扇形与层叠 · cardfolio

同一叠卡共享透视与开合进度。每张给带符号的序号 `--i`（如 −1、0、1）和非负层深 `--depth`。收拢仍露出可点的纸边，展开时围绕下方支点转动。

```css
@property --open { syntax: "<number>"; inherits: true; initial-value: 0; }
.deck { perspective: 1000px; transform-style: preserve-3d; --open: 0; }
.deck.expanded { --open: 1; }
.card { transform-origin: 50% 130%; transform: translate3d(0, calc(var(--depth) * 8px), calc(var(--depth) * -6px)) rotate(calc(var(--i) * var(--open) * 12deg)); }
@media (prefers-reduced-motion: no-preference) { .deck { transition: --open .35s ease-out; } }
```

## 跨页推拉与角色反馈 · mochi-lingo

同源两页都声明导航过渡，每页只给一个主容器同名。旧页短退、新页整幅推入，返回时反向。保留真实链接和返回目标。答题用 `.quiz:has(.correct input:checked)` 同步切换文字与角色表情，错误时指出下一步，静止也能判断正误。

```css
@media (prefers-reduced-motion: no-preference) {
  @view-transition { navigation: auto; }
  main { view-transition-name: screen; }
  ::view-transition-old(screen) { animation: retreat .28s ease-out both; }
  ::view-transition-new(screen) { animation: enter .28s ease-out both; }
}
@keyframes retreat { to { transform: translateX(-22%); } }
@keyframes enter { from { transform: translateX(100%); } }
```

## 玻璃折光 · ios-sky

先放能保证文字对比度的实色底。支持 `backdrop-filter` 时换成随背景明暗调整的半透明底，叠斜向明暗渐变与 `blur(24px) saturate(160%)`。同一侧接光，内沿亮，背光边暗，外影拉开距离。
局部示例用 `box-shadow: inset 0 1px .5px #fff9, inset 1px 0 .5px #fff3, inset 0 -1px #fff2, 0 14px 36px #040e2240`。在最亮和最暗的背景上都检查小字；关闭特效后仍应清晰。
