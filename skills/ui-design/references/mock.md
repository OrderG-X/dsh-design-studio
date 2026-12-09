# 模拟数据（`mock.json`）

仅用于多角色/多阶段、跨页状态联动的交互原型（纯静态不用）。在设计目录建一个共享 `mock.json`（填真实样例数据），无需写 JS 即可绑定；语法错误、`?.`/`??` 误用、漏字段与混用 `localStorage` 均由 `check_design` 报错。

```html
<span data-mock-text="user.name"></span>                        <!-- 文本/拼接：'¥' + order.total -->
<div data-mock-show="user.stage == 'onsite'">…</div>            <!-- 条件显隐：支持 && || ! 比较 三元 -->
<button data-mock-set="user.stage = 'onsite'; unread = 0">接受</button>
<a data-mock-class="on: tab == 'home'" data-mock-set="tab = 'home'">首页</a>
<button data-mock-attr="disabled: !form.agree">下一步</button>
<input data-mock-model="form.phone">                            <!-- 跨页双向表单 -->
<ul data-mock-each="app in applications"><template><li><b data-mock-text="app.title"></b></li></template></ul>
<button data-mock-reset>重置</button>
```

- **数据驱动页面状态**：`<meta name="dsh-states" content="interviewing:面试中, onsite:在项" data-mock="user.stage">`，一处改全局同步。
- **脚本 API**（复杂逻辑）：`mock.get(p)`、`mock.set(p, v)`、`mock.push(p, x)`、`mock.remove(p, i)`、`mock.on(fn)`、`mock.reset()`。
- **全屏一致**：`mock.json` 中存在的字段在所有显示它的屏上都要绑定，不要这屏绑、那屏写死。
