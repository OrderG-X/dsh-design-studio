# App 界面（kind: app）· 平板（kind: tablet）

> 默认尺寸、viewport/假灵动岛/底部 34px 安全区、标签栏 ≤ 5 项、触控 ≥ 44px 与对比度由 `check_design` 实测；本页保留移动端版式、平台参考与多设备结构规范。

## 布局与组件要点

- **视口流式**：`width: 100%` 随视口自适应，**不写死 `width: 390px` 或居中定宽盒**；顶留 54px 状态栏（自画时间 9:41/信号/电量，中间留空给设备框灵动岛），底留 34px 横条安全区（设计稿写死 `padding-bottom: 34px`，预览中 `env()` 为 0）；左右边距 16–24px，卡片间距 12–16px。
- **结构**：让核心操作落在拇指能触及的位置。多入口可用底栏，单任务可让内容占满视口，二级页保留清晰返回路径。列表行高 56–72px，表单一字段一行，框高 48–56px；危险操作二次确认，空状态说明下一步。
- **多屏一致**：共享控件、字体和材质放进 `app.css` + `tokens.css`。保留核心物件的空间位置，让用户知道自己从哪里来。

## 平台风格（仅通用系统工具参考）

有鲜明品牌或材质概念的 App，直接让材质和内容主导视觉，不要套用通用系统灰底或统一悬浮条（示例仅说明思路，同题材切勿照搬）。仍需满足触控、可读性、导航和安全区规范。

仅当制作系统设置、文件管理等无特定品牌性格的通用工具时，可按目标平台选用原生习惯：

- **iOS 风格参考**：浅色分组底 `#F2F2F7` + 纯白卡片（连续平滑圆角 `16–22px`、左侧缩进 `0.5px` 分隔线）；深色 OLED 真黑底 + 两档抬升实色表面；一级页 `34px` 左对齐大标题与克制单一强调色；悬浮磨砂胶囊底栏仅在贴合原生工具气质时使用。
- **安卓 / Material（点名时）**：顶栏 64px、Material 3 色调表面 + FAB、圆角 12–16、涟漪反馈。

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
