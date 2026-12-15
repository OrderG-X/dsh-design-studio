# 组件设计与跨屏复用

## 1. 借用内置组件（`find_components`）

需要调频旋钮的吸附感、抽屉的跟手拖动、开关的回弹，或卡片堆叠、滑块、磁吸按钮、图表数据条时，优先查内置 168 个组件。

1. **先找列表**。用 `query` 搜部件或动作，如 `{"query":"旋钮"}`。也可按 `category` 筛分类，用 `needs` 限定实现方式。
2. **再取一个**。看候选如何响应按下、拖动和松手，选最贴近操作的那项。把返回的 `id` 传给 `find_components`，取去掉演示舞台的精简源码。
3. **只借交互骨架与物理手感**。保留拖动范围、吸附阈值、回弹节奏，并保留源码里的开源出处注释（如「改写自…」）。删掉无关的光晕、底座和演示占位文案，绝不照抄原色块。

把源码放到实际页面里，按用途映射到当前项目的 `tokens.css`。以调频旋钮为例：

| 部位 | 融入本页的做法 |
| --- | --- |
| 盘面与刻度 | 盘面取 `--color-surface`，刻度取 `--color-line`，读数取 `--color-text`，仅指针用 `--color-accent` |
| 轮廓与光源 | 保留圆形转盘，外框沿用邻近控件的 `--radius-md` 与 `--shadow-sm`。扁平面板可去掉投影 |
| 数字与单位 | 沿用本页字族 `--font-sans`，读数用 `font-variant-numeric: tabular-nums` 防跳动，单位降一级字号 |

海报、PPT、简历、单据、大屏、图表等静态载体只查 `needs: "css"` 或直接写静态 HTML/CSS，不带 `<script>`，固定在信息最完整的一帧（如数据条直接显示终值和单位）。邮件（`email`）因禁 flex/grid 与 CSS 变量，不使用内置组件库。

## 2. 自设组件的五条规则

1. **外尺寸归调用方，内部管呼吸**。父级用 grid / flex 决定列宽、位置与间隔。根元素随容器伸缩，不写死外边距 `margin` 或绝对定位。
   组件只管 `padding`、内部对齐与最小触控或内容区。窄列给长标题留换行空间，金额和操作保持可读。
2. **全走语义变量，兼容深浅色**。背景、文字、边框、强调色和圆角都读 `tokens.css`。主色底配 `--color-primary-ink`，局部材质用 `color-mix()` 派生。
   在浅色和深色页面各看一次，尤其检查从原舞台移出后，文字与图标是否仍有足够对比度。
3. **状态完整，手感克制**。交互区至少 44 × 44px。默认态看得出能操作，`:hover` 提示目标，`:active` 反馈按下，`:focus-visible` 保留清晰焦点。
   补齐禁用或加载态，防重复触发。动效只解释状态变化，`prefers-reduced-motion: reduce` 下直接呈现结果。
4. **一个组件一个视觉焦点**。例如账单行突出金额，日期用小一号常规字重和较低的文字不透明度退后。避免卡片套卡片，别给每个字段加边框、浅色底或胶囊。
5. **单职责，隔离作用域**。一个组件只做一件事。所有选择器从根类名开始，如 `.activity-card .ac-title`，禁写全局 `h3`、`button`。
   外观变体用 `data-variant` / `data-status`，整页状态留给 `<html data-state>`。

以报名按钮为例。按下时底色向文字色靠近，文字和周围布局保持原位。

```css
.join-button {
  min-inline-size: 44px; min-block-size: 44px; padding-inline: var(--space-4);
  border: 1px solid var(--color-line); border-radius: var(--radius-md);
  font: inherit; color: var(--color-text); background: var(--color-surface);
  transition: background-color var(--dur-fast) var(--ease);
}
.join-button:enabled:hover { background: var(--color-surface-2); }
.join-button:enabled:active { background: color-mix(in oklch, var(--color-text) 12%, var(--color-surface)); }
.join-button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.join-button:disabled { color: var(--color-muted); cursor: not-allowed; }
@media (prefers-reduced-motion: reduce) { .join-button { transition: none; } }
```

## 3. 跨屏复用与 `<c-名>` 契约

### 什么时候抽组件

- 整套 **≥ 4 屏** 且同一块重复出现在 **≥ 2 屏**，或用户明确要求时，把底栏、顶栏、卡片、列表项、按钮组等共用结构抽成组件。
- 改编自 `find_components` 且在 ≥ 4 屏项目中跨 ≥ 2 屏复用的部件，直接存成 `components/<名>.html`，改一处全站同步。交互脚本放在允许脚本的调用页，按实例绑定。
- 其余 ≤ 3 屏的小项目或仅出现一次的区块，直接写 HTML + `app.css`。组件文件只放在设计目录的 `components/` 下。

### 完整示例

在 `mock.json` 放入 `{"activities":[{"title":"夜游古城","cover":"","status":"open","joined":false}]}`，下方列表即可演示报名。
```html
<!-- components/activity-card.html -->
<article class="activity-card" data-status="{{status | open}}">
  <img class="ac-cover" src="{{cover | }}" alt="{{title}}" data-if="cover">
  <h3 class="ac-title">{{title}}</h3>
  <span class="ac-tag" data-if="tag">{{tag | }}</span>
  <div class="ac-actions"><slot></slot></div>
</article>
<style>
  .activity-card { padding: var(--space-4); border-radius: var(--radius-md); background: var(--color-surface); color: var(--color-text); }
  .activity-card .ac-cover { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--radius-sm); }
  .activity-card .ac-title { margin: 0; font-size: var(--text-lg); }
  .activity-card .ac-cover + .ac-title, .activity-card .ac-actions:not(:empty) { margin-top: var(--space-3); }
  .activity-card .ac-tag, .activity-card[data-status="ended"] .ac-title { color: var(--color-muted); }
</style>
```

```html
<!-- home.html，按钮样式放 app.css -->
<c-activity-card title="周末徒步" tag="热门"><a href="detail.html">查看</a></c-activity-card>
<c-activity-card title="读书会" status="ended" />
<div data-mock-each="act in activities"><template>
  <c-activity-card :title="act.title" :cover="act.cover" :status="act.status">
    <button class="join-button" data-mock-show="act.status == 'open'" data-mock-set="act.joined = true" data-mock-attr="disabled: act.joined"
            data-mock-text="act.joined ? '已报名' : '报名'">报名</button>
  </c-activity-card>
</template></div>
```

### 关键契约与分工

- **结构**。单根元素 + 可选 `<style>`，选择器以根 class 开头。资源路径按设计根目录写，不写 `../`。调用标签展开为纯 HTML。
- **参数与插槽**。`{{名}}` 必填，`{{名 | 默认}}` / `{{名 | }}` 可选，同参默认值只写一处。最多一个匿名 `<slot></slot>`。动态参数 `:名="字段路径"` 只收纯数据路径，不能写表达式。
- **状态分工**。整页用 `<html data-state>`（`dsh-states`），组件用 `data-status` / `data-variant`，组件禁写 `data-state`。列表数据和报名状态见 `references/mock.md`。
- **`data-if` 真假陷阱**。静态属性非空即为真，`flag="false"`、`count="0"` 都算真。要隐藏就省略属性或传 `""`。动态 `:名` 按 JS 假值判断。
- **工作台手改**。带组件的屏改字或调样式会转交模型。先确认改组件定义（全站生效）还是改单屏调用参数。用 `check_design` 按行号修正语法、透传、嵌套、CSS 作用域与路径错误，逐屏复看。
