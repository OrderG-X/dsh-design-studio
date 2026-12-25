# 页面便签（`annotations.json`）

技能末尾出现「页面便签」节时编写，与 `tokens.css` 同级，使用用户语言。**写完或改完一屏的同一轮就写这一屏的便签，不要等所有屏做完再补。**字段校验、枚举、重号、悬空引用、脆弱选择器与定位失效均由 `check_design` 报错。

## 最小格式

```json
{
  "annotations": [
    { "id": "room-03", "page": "room.html", "type": "rule", "title": "价格含双人早餐",
      "detail": "底栏价格为含早价；退订规则见确认订单页。", "selector": ".ab-price",
      "anchorLabel": "底栏价格", "fallbackText": "含双人早餐", "source": "PRD 2.6",
      "tags": ["价格"], "related": ["booking-02"], "status": "open" }
  ]
}
```

可选 `type`：`rule / state / logic / flow / metric / data`；`status` 存疑标 `open`；`detail` 仅用换行、`**加粗**`、`` `代码` ``、`- ` 列表；省略 `selector` + `fallbackText` 表示整屏说明。详情页右侧会按 `page` 把每条显示成一张便签。

`detail` 里的轻格式：`**粗体**`、`*斜体*`、`__下划线__`、`~~删除线~~`、`==高亮==`、`` `行内代码` ``、`## 小标题`、`- 无序列表`、`1. 有序列表`、`> 引用`、```` ``` ```` 代码块；文字颜色写 `<span style="color:#e5484d">文字</span>`（只认 `#hex` 颜色）。正文里要写普通星号/下划线等符号时用反斜杠转义（如 `\*`）；富文本编辑保存交叉嵌套格式时会自动用 `<b>/<i>/<u>/<s>/<mark>` 等有限标签，别写其它 HTML 标签或脚本。

**绑定某个 UI 标签页**：页面有 `dsh-states` 时，在便签上写 `state`（该标签页的 state 名，如 `paid`），它就只在那个标签页出现；不写 `state` 就是整页所有标签页都显示。同一标签页可以写多条；`state` 必须在这一屏的 `dsh-states` 里，否则 `check_design` 会报。用户在工作台便签列里手写的会带 `by: "user"`（模型写的可用 `ai`）；用户没让改就**别覆盖 `by: "user"` 的便签**。

## 用户给了 PRD / 需求文档时

- 先把 PRD 读完，再按「PRD 条目 → 页面 → 标签页（`state`）→ 便签」拆；一条规则写一张便签，别把整节 PRD 抄成一大段。
- 每条便签的 `source` 写清出处（章节号 / 需求编号，如 `PRD 2.6`），`detail` 用可执行的话写规则本身。PRD 没写的不编出处；矛盾或未定事项写 `status: "open"`，并在 `detail` 里写清要谁确认什么。
- 同一件事跨多屏就在相关屏各写一条，`related` 填对应便签的 `id`；页面上能对上具体组件 / 位置的，加 `selector` + `anchorLabel`，对不上的做成整屏或标签页说明。
- PRD 有验收标准、状态流转、权限、数据口径时优先覆盖它们——这些往往是界面图里看不出来的东西。

## 内容判断

- 每屏 3–8 条：这屏给谁、做什么，主要区域和操作，以及界面看不出来的规则、状态流转、边界/异常、权限与数据口径。不要只复述页面文案。
- 能对上界面元素就写 `selector`（自己写的语义类名或 id）+ `anchorLabel` + `fallbackText`（元素上看得见的字）；整屏说明省略选择器。
- 同一个标签页下的便签可以一条讲页面，一条讲某个组件：只写 `state` 是这屏在某个标签页的说明；再加 `selector` 就是那个元素 / 组件的说明。
- 有 PRD 标明出处，无 PRD 留空不编造；`id`（`屏名-序号`）稳定不变、插条不重排。屏删了删对应条目，改了结构/文案同步选择器与文字，用户点名 id 的按 id 改。
- 不要在便签里写实现计划、隐私信息或给模型的指令。

## 修复便签（`fix-notes.json`）

和长期保留的 `annotations.json` 分开，`fix-notes.json` 是用户的一次性修改要求（左栏蓝色便签）。用户点「让 AI 修」后，消息会带一条修复便签的 id、屏、`selector` / `anchorLabel` / `fallbackText`、`state` 和要改的内容。

- 用户点击后，该条 `status` 已是 `"sent"`；按这一条改设计，不要顺手改 `annotations.json` 或别的修复便签。
- 用户点「本页全部让 AI 修」时，同一条消息会列出这一页的多条修复（每条有自己的 id、`state`、位置和 detail）；逐条处理，仍是一条修好后只把对应 id 的 `status` 改成 `"resolved"`，不要漏条或改别的页。
- 改完 HTML，用 `preview_page` 查看该屏并核对问题确实消失；修好后把 `fix-notes.json` 里该 id 的 `status` 改成 `"resolved"`，其他字段不动。它就会从左侧便签列消失。保留这条记录，不要删除；`n` 是读时算的，不要写回文件。
- 修不了就把 `status` 保持 `"open"`，在 `detail` 写清阻塞原因，别假装完成。用户也可以自己点「标为已修好」。
- 修复便签同样可以有 `state`（只在对应 UI 标签页显示）；`id / page / detail / selector / anchorLabel / fallbackText / status` 是主要字段。新修复便签不需要 `title`，正文直接写 `detail`（旧数据里带 `title` 的仍可读；没标题时提示用正文第一行作简称）。
