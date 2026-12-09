# 业务标注（`annotations.json`）

仅当技能末尾出现「业务标注」节时编写，与 `tokens.css` 同级，使用用户语言。字段校验、枚举、重号、悬空引用、脆弱选择器与定位失效均由 `check_design` 报错。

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

可选 `type`：`rule / state / logic / flow / metric / data`；`status` 存疑标 `open`；`detail` 仅用换行、`**加粗**`、`` `代码` ``、`- ` 列表；省略 `selector` + `fallbackText` 表示整屏说明。

## 内容判断

- 只记界面看不出的规则、状态流转、边界/异常、权限与数据口径（每屏 3–8 条），不复述页面文案。
- 有 PRD 标明出处，无 PRD 留空不编造；`id`（`屏名-序号`）稳定不变、插条不重排；设计改动时同步维护对应条目。
