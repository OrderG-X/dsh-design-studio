# 模拟数据（mock.json）

点了会变、换页还在的原型，用「模拟数据」（多角色 / 多阶段、有列表和表单、点按钮后内容要跟着变的 App 原型；只是静态展示的不用）：在这套设计的目录里写一个 `mock.json`（一个对象，整套原型共用，用户名、阶段、列表、表单都放这里，写真实的样例内容），页面里不写 JS 就能用：

```html
<span data-mock-text="user.name"></span>                       <!-- 显示；也可以拼：'¥' + order.total -->
<div data-mock-show="user.stage == 'onsite'">…</div>           <!-- 条件不成立就藏起来；&& || ! 比较 三元都能写 -->
<button data-mock-set="user.stage = 'onsite'; unread = 0">接受邀约</button>   <!-- 点了改数据，几句用 ; 隔开；也可以同时是链接 -->
<a data-mock-class="on: tab == 'home'" data-mock-set="tab = 'home'">首页</a>  <!-- 按条件加 class -->
<button data-mock-attr="disabled: !form.agree">下一步</button>  <!-- 按条件设属性 -->
<input data-mock-model="form.phone">                            <!-- 输入框、勾选框和数据双向，填了换页还在 -->
<ul data-mock-each="app in applications"><template><li><b data-mock-text="app.title"></b><button data-mock-set="app.status = 'done'">完成</button></li></template></ul>
<button data-mock-reset>重置演示数据</button>
```

页面的状态可以跟着数据走：`<meta name="dsh-states" content="interviewing:面试中, onsite:在项" data-mock="user.stage">`——数据里 `user.stage` 是几，这页就是哪个状态；角色、阶段这种全局的东西这样写，一处改了所有页一起变，不用每种组合做一屏。改了的数据存在浏览器里，换页、刷新都还在；`mock.json` 一改就从新文件重新开始。复杂的逻辑写脚本：`mock.get('user.stage')`、`mock.set('cart.count', 2)`、`mock.push('cart.items', {…})`、`mock.remove('cart.items', 0)`、`mock.on((data) => …)`、`mock.reset()`——**不要自己用 localStorage 另写一套数据**。mock.json 里有的东西（名字、金额、状态），页面上显示它的地方都绑上，别这屏绑了、那屏写死——用户在右侧栏「数据」里改一处，所有屏要一起变。条件里只能写字段、字面量和运算，不能调函数。写错的条件、找不到的字段 `check_design` 会报出来。
