# 组件（`components/`）

多屏共用 HTML 结构写成纯 HTML 组件 `components/<名>.html`，各屏用 `<c-名>` 引用（展开为纯 HTML，改一处全变）。全部语法、透传、嵌套、CSS 作用域和路径错误由组件引擎在 `check_design` 实时带行号与改法输出，本页只留使用决策与最小契约。

## 什么时候抽组件

- **该用**：整套 **≥ 4 屏** 且同一块出现在 **≥ 2 屏**（底栏、顶栏、卡片、列表项、按钮组），或用户明确要求抽组件。
- **别用**：≤ 3 屏或只出现一次的区块（直接写 HTML + `app.css` 更轻）。组件文件只放 `components/` 下。

## 完整示例（覆盖核心语法）

```html
<!-- components/activity-card.html -->
<article class="activity-card" data-status="{{status | open}}">
  <img class="ac-cover" src="{{cover | }}" alt="{{title}}" data-if="cover">
  <h3 class="ac-title">{{title}}</h3>
  <span class="ac-tag" data-if="tag">{{tag | }}</span>
  <div class="ac-actions"><slot></slot></div>
</article>
<style>
  .activity-card { padding: var(--space-4); border-radius: var(--radius-md); background: var(--color-surface); }
  .activity-card[data-status="ended"] { opacity: .6; }
</style>
```

```html
<!-- 页面里用（如 home.html） -->
<c-activity-card title="周末徒步" tag="热门"><a href="detail.html">查看</a></c-activity-card>
<c-activity-card title="读书会" status="ended" />
<div data-mock-each="act in activities"><template>
  <c-activity-card :title="act.title" :cover="act.cover" :status="act.status">
    <button data-mock-set="act.joined = true">报名</button>
  </c-activity-card>
</template></div>
```

## 关键契约与分工

- **结构**：单根元素 + 可选 `<style>`（选择器以根 class 开头）；资源路径按设计根目录写（不写 `../`）。
- **参数与插槽**：`{{名}}` 必填，`{{名 | 默认}}` / `{{名 | }}` 可选（同参默认值只写一处）；最多一个匿名 `<slot></slot>`；`:名="字段路径"` 仅收纯数据路径（不支持表达式）。
- **状态分工**：整页状态用 `<html data-state>`（`dsh-states`），组件外观用 `data-status` / `data-variant`（组件禁写 `data-state`）。
- **`data-if` 真假陷阱**：静态属性只要非空即为真（`flag="false"`、`count="0"` 算真，要隐藏需省略属性或传 `""`）；动态 `:名` 按 JS 假值判断。
- **工作台手改**：带组件的屏改字/调样式会转交模型，先确认改组件定义（全站生效）还是改单屏调用参数。
