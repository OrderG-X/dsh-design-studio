# App 界面（kind: app）· 平板（kind: tablet）

> 默认尺寸、viewport/假灵动岛/底部 34px 安全区、标签栏 ≤ 5 项、触控 ≥ 44px 与对比度由 `check_design` 实测；本页保留移动端版式、原生 iOS 质感与多设备结构规范。

## 布局与组件要点

- **视口流式**：`width: 100%` 随视口自适应，**不写死 `width: 390px` 或居中定宽盒**；顶留 54px 状态栏（自画时间 9:41/信号/电量，中间留空给设备框灵动岛），底留 34px 横条安全区（设计稿写死 `padding-bottom: 34px`，预览中 `env()` 为 0）；左右边距 16–24px，卡片间距 12–16px。
- **结构**：一级页用底栏导航 + 34px 大标题（滚后收成 17px 居中）；二级页顶部返回 + 标题 + 右侧动作；主按钮高 50–56、圆角 12–16 放下半屏或固定底栏；列表行高 56–72 用浅底分组少画线；表单一字段一行、框高 48–56；危险操作用 Action Sheet；空状态给插画 + 说明 + 行动按钮。
- **多屏一致**：同套标签栏/顶栏/卡片放共用 `app.css` + `tokens.css`（典型流：启动/登录 → 首页 → 列表 → 详情 → 下单/表单 → 结果 → 我的）。

## 平台风格（默认原生 iOS 旗舰质感）

除非点名安卓或特定风格卡，App 默认按 **Apple 原生 iOS（HIG / 液态玻璃手感）** 克制打造，避免像套在手机壳里的网页：

- **表面与层级**：浅色用系统分组底 `#F2F2F7` + 纯白 `#FFFFFF` 分组卡片（连续平滑圆角 `16–22px`，靠明度差不靠重阴影）；组内分隔线用 `0.5px`（`rgba(60,60,67,.12)`）且**左侧缩进对齐文字（`52–56px`）**。深色用 OLED 真黑 `#000000` / `#0A0A0C` 底 + `#1C1C1E` / `#2C2C2E` 两档抬升实色表面 + 顶部 `inset 0 .5px 0 rgba(255,255,255,.12)` 微光。
- **液态悬浮胶囊底栏**：一级页优先底部悬浮毛玻璃胶囊 Tab Bar（`border-radius: 999px`、左右留边 `18–22px`、底部留出 34px 横条安全距、`backdrop-filter: blur(24px) saturate(180%)` + `0.5px` 折光边 + 选中态柔和液态底块），或极轻磨砂通栏底栏；不画厚重直角塑料条。
- **字阶与唯一强调色**：一级页 `34px / 700 / -.025em` 左对齐大标题 + 右上 `32–36px` 圆形轻磨砂动作钮；核心数字 `40–56px` 等宽字配细单位；次要说明 `13px` 系统灰（浅 `#595960` / 深 `rgba(235,235,245,.68)`，过 ≥ 4.5:1 对比度）；全套只选**一个**系统强调色（如 `#007AFF` / `#FF9F0A` / `#30D158` / `#FF375F`）。
- **原生微控件**：开关 `51×31px` 配 `27px` 白钮；分段控制器浅灰槽 + 纯白轻影悬浮滑块；底部抽屉顶中 `36×5px` Grabber；行尾细灰 `chevron`；禁用虚线框、厚描边或大面积渐变发光按钮。
- **安卓 / Material（仅点名时）**：顶栏 64px、Material 3 色调表面 + FAB、圆角 12–16、涟漪反馈。

## 平板（kind: tablet）与多设备自适应

平板（820×1180）用两栏（左列 320–360px + 右详情）或侧边导航，字号与手机相同不放大。多设备同 HTML 按视口与宽高比重排，交付先 `check_design` 再用 `look_design` 逐视口核对结构差异：

- **标准手机 390×844**：单列连续浏览，主操作落拇指区。
- **大折叠内屏 884×1104**：近方形，左右双区同时看两件关联内容，各区操作留在本区。
- **平板竖屏 820×1180**：常驻紧凑侧栏切页 + 纵向内容或多列目录。

```css
.app { display: grid; grid-template-areas: "main" "detail" "nav"; }
.app > nav { grid-area: nav; }
.app > main { grid-area: main; }
.app > aside { grid-area: detail; }
@media (min-width: 640px) {
  .app { grid-template-columns: 10rem minmax(0, 1fr);
         grid-template-areas: "nav main" "nav detail"; }
}
@media (min-width: 640px) and (min-aspect-ratio: 3/4) {
  .app { grid-template-columns: repeat(2, minmax(0, 1fr));
         grid-template-areas: "nav nav" "main detail"; }
}
```
