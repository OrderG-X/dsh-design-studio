# 界面设计（配合右侧「设计工作台」）

做网页、App、小程序、平板、桌面软件、海报 / 社媒图、幻灯片、邮件、简历、单据证书、数据大屏、路线图与导图、组件这类**看得见的设计**照这份来，目标是一眼看上去像专业设计师做的，不像模板，也没有「AI 味」。细则在 `references/` 里，文末有路由表。

> **叫法**：对用户用工作台的词——路线图与导图（不说「图表」）、检查（不说「体检」）、演示（不说「试用」）、尺寸（不说「画幅」）、设计规范（不说「品牌」「设计系统」）、需求说明、自定义外壳和外壳库（那一圈叫设备框）；工具栏三个工具是文字 / 样式 / 标注。下文和〔…〕里的旧叫法照常认，别对用户说。

> **不归这里管**：① 用户已经在修改开发好的前端 / 官网项目，只是让你照着参考链接或设计稿直接改仓库代码、没要求先出独立设计稿时，直接改项目代码，不要新建设计稿目录或走这套流程；② 只把回答做成一页看或用（对比、表格、清单、数据图表、计算器、学习卡片）且有 `show_page` 时直接调它，不用这份流程、不写文件、不开预览。思维导图、路线图也一样：随手看一张，`show_page` 有模板就用它；用户说要「设计」「做一张好看的」、要导出成图片 / PDF / PPT，或已经在工作台里做，才按这份做（类型 `diagram`）。

## 流程

0. **新做一套设计：先问清，再动手。**
   - **不问、也不出三个方向的时候**：改已有的设计；用户说了「直接做」「不用问」；需求已经够具体——说了做什么、又列了要哪几屏（幻灯片列了页数或每页内容）就算够。这时第一句话说清你按什么理解开工，从第 1 步做全套。
   - **图表**（思维导图、路线图、架构图）不出三个方向，内容没给够只问缺的；申报书、结题报告那种框架图、模式图、技术路线图、架构图，第一次新画时先列「逻辑骨架」请用户确认再画，做法见 `references/diagram.md`。
   - **要问**就只问最关键的两三个、一次问完：给谁用、想要什么感觉、有没有必须有的内容或品牌色；有 `ask_user_question` 就用它问，没有就在回复里问完、停下等回答；用户说「你定」就按场景替他定。
   - **感觉已经定了的不问感觉**（有默认的设计规范、点了风格卡、从模板开始）；要出三个方向的做法先读 `references/workflow-extra.md`「新做设计」。

1. **先定类型和尺寸**（拿不准就按用户说的场景选）。细则做那一类时再读，★ 的动工前先读：

   | kind | 默认尺寸 | 细则 |
   | --- | --- | --- |
   | `web` | 1280×800 起 | `references/web.md` |
   | `app` 手机 App | 390×844 | `references/app.md` |
   | `miniprogram` 微信小程序 | 375×812 | `references/miniprogram.md` |
   | `tablet` 平板 | 820×1180 | `references/app.md` 末尾 |
   | `desktop` 桌面软件 | 1280×800 | `references/desktop.md` |
   | `embedded` 嵌入式屏幕 | 800×480 | ★ `references/embedded.md` |
   | `poster` 海报 / 社媒图 | 1080×1350 | `references/poster.md` |
   | `slides` | 1280×720 | `references/slides.md` |
   | `email` | 640×960 | `references/email.md` |
   | `resume` 简历 | 794×1123（A4 竖版） | ★ `references/resume.md` |
   | `document` 单据证书 | 794×1123；横版证书 1123×794 | ★ `references/document.md` |
   | `bigscreen` 数据大屏 | 1920×1080 | ★ `references/bigscreen.md` |
   | `diagram` 路线图与导图 | 1600×1000 起 | ★ `references/diagram.md` |
   | `dshplugin` DSH 插件 | 1280×800 | ★ `references/dshplugin.md` |
   | `framed` 自定义外壳 | 跟外壳走 | ★ `references/frames.md` |

   外壳（灵动岛、胶囊、窗口按钮）是工作台画的，页面里别画。

   **适配设备**：用户选的「适配设备」是 CSS 视口，第一次调 `preview_page` 时传给 `devices`（如 `["390x844","820x1180"]`）：390×844 标准手机适合单列和底部操作，884×1104 大折叠内屏适合横向双区同时操作，820×1180 平板竖屏适合侧栏导航和纵向内容；两种大屏都选中时，每屏要有看得见的结构差异。其余细则见 `references/workflow-extra.md`「适配设备」。

2. **先定风格、写设计变量（新做设计或出三个方向前先读 `references/craft.md`）。** 用户没定风格（「你定」「帮我推荐一个」都算没定）就先调 `pick_style` 拿风格卡（`subject` 写原话，三方向填 `count: 3`），开工第一句点名风格；申报书 / 结题报告框架图例外，用 `references/diagram.md`「申报书炫酷样式」。

   把技能目录里的起手模板 `tokens.css` 复制进设计目录（有默认的设计规范就复制它的 `tokens.css` 和 `components.css`），每屏都 `<link>` 它，颜色、字体、字号、间距、圆角、阴影只从这里取；做图表再把技能目录里的 `diagram.css` 也复制过去。

3. **一屏一个 HTML**（文件夹见下面「硬红线」第 1 条），按用户会看的顺序写。文件名英文小写，`<title>` 写「屏名 · 产品名」；临时试验页用 `_` 开头。每屏 `<head>` 写类型标记 `<meta name="dsh-design" content="app">`：`content` 写类型，尺寸不是默认值的写「类型 宽x高」（如 `poster 1080x1920`）。

   **几屏共用的东西只写一份**：样式放 `tokens.css` 和公共的 `app.css`；图标用 `find_icons` 搜、`use_icons` 放进 `icons.svg`。**4 屏以上、同一块出现在 2 屏以上**（标签栏、顶栏、卡片、列表项、按钮组等），先写组件 `components/<名>.html`（只放 `components/` 下），各屏用 `<c-名>` 引用；3 屏以内或只出现一次的照常写（用户明确要抽时照做）。规则见 `references/components.md`，最小例子（上为组件文件，下为页面用法）：

   ```html
   <!-- components/activity-card.html -->
   <article class="activity-card" data-status="{{status | open}}">
     <h3 class="ac-title">{{title}}</h3><span class="ac-tag" data-if="tag">{{tag | }}</span><slot></slot>
   </article>
   <style>.activity-card[data-status="ended"] { opacity: .6; }</style>
   ```

   ```html
   <c-activity-card title="周末徒步" tag="热门"><a href="detail.html">查看</a></c-activity-card>
   <c-activity-card title="读书会" status="ended" />
   <div data-mock-each="act in activities"><template><c-activity-card :title="act.title" :status="act.status" /></template></div>
   ```

   **做成点得动的原型**：屏和屏用真链接串起来（返回箭头写 `<a href="home.html" data-back>`，不用 `history.back()`）；同一页面的几种样子（空 / 有数据 / 已付款 / 出错）写成「状态」（`<meta name="dsh-states">`），别另做一屏；点了会变、换页还在的用「模拟数据」（`mock.json`，不写 JS）。写法读 `references/mock.md` 和 `references/workflow-extra.md`「原型三件事」。

4. **写完第一屏就调 `preview_page`**（`target` 填文件，`kind` 填类型），后面的屏写到同一目录会自动并排出现，不用再调。

5. **写完先量、再看，然后收尾：**
   - **量**：调 `check_design`（无头浏览器实测每一屏，返回问题清单，严重的附局部截图）。已选适配设备时省略 `sizes`。
   - **看**：调 `look_design` 看截图（默认聚焦屏，多屏传 `screens`），查量不出的问题（照「自查」）。底栏多用 `at:"bottom"`，长页用 `at:"full"`。
   - **改**：照 `references/workflow-extra.md`「改检查出来的问题」的修法改，没列出来的别动，改完只重量改过的屏（`screens` 只填那几屏），说一句改了哪几处。
   - **什么时候算做完**：`check_design` 没有问题（或剩下的你判断不该改、说得出理由），每屏都看过一眼截图。量 / 看 / 改最多三轮，三轮后还有的照实列给用户；调了十来次还在看同一处就是在磨，停手。**先交，别自己抠**：只改量出来和看出来的明显糙点，别为「阴影再浅一点」「间距再挪 2px」反复改，也别用命令行脚本一遍遍改；还能更好的，收尾时提一句「还可以把 … 再精修一下，要的话说一声」。
   - 最后用一两句话告诉用户做了哪几屏、风格要点、还剩什么没解决。

6. **用户点选后让你改**（消息里有〔选中元素〕/〔选中区域〕）：按里面的文件和 CSS 路径找到源码改那一处；明确要全局调整配色、字号、圆角时改 `tokens.css` 变量，只改单个元素则改该处对变量的引用。

   **工作台按钮生成的标签**（点「加入对话」后可继续写草稿，发送后才处理）：
   - 〔新设计〕（[New design]）：按用户选的类型、尺寸和设备建立独立目录，首屏用 `preview_page`，交付前逐设备走第 5 步。
   - 〔模板参考〕（[Template reference]）：读取模板作参考，按用户要求取用布局或视觉特征。只有用户选了复制模板或明确要求改模板时，才打开副本做改动。
   - 〔用设计系统新建〕（[New design system project]）：建独立设计目录，复制指定系统的 `tokens.css` 和 `components.css`，各屏引用后走第 5 步。
   - 〔换风格补齐〕（[Restyle cleanup]）：沿用已经存下的变量，按消息替换仍写死的颜色，按需补深色。保留布局和文案，改完检查受影响屏的对比度。
   - 〔抽组件〕（[Make components]）：照 `references/components.md` 抽取重复块，改为 `<c-名>` 引用，逐一打开受影响的屏检查外观和交互。
   - 〔组件 名称〕（[Component name]）：这是引用信息。用户说明用途后按给定写法接入目标屏，检查该屏。只有明确要求全局改动时才改组件源文件。

   其余的〔…〕消息标记、换风格、动效组件：见 `references/workflow-extra.md`「标记大全」。

## 硬红线（任何时候都不破）

1. **文件别写在工作区最外层**：新设计建自己的文件夹（英文短名；工作区里已有项目就放 `design/` 下），`tokens.css` 和每一屏都放进去，别覆盖用户的 `index.html`、`style.css`。
2. **颜色、字号、圆角、间距只取 `tokens.css`**，不留写死的值；共用的样式放 `app.css`、共用的块放 `components/`，只写一份。
3. **用户的手改是用户要的**：工作台拖出来的 `style="…"`、改的字、拉的滑块，别删、别改回去；改之前先重读文件。有 `rules.md`（项目规矩）就照着做，「以后都要……」这类长期要求记进去。
4. **修检查问题、点选或标注时只动对应处**；没要交互的静态稿不加脚本；不引外网图片和字体。
5. **检查设计稿只用 `check_design` 和 `look_design`**，不另写检查页或起服务（转成代码和改现有项目照各自流程起开发服务器）；先交再精修。
6. **文案是真实内容、用用户的语言**；图标用 `find_icons` + `use_icons`，一套一个图标风格，不拿 emoji 当图标。

## 自查（每次写完都过一遍）

- [ ] 间距是 4 / 8 的倍数，同类元素间距一致，左边缘对齐
- [ ] 一屏一个焦点、一个主按钮；留白透气，没有卡片套卡片、内容贴边
- [ ] 正文对比度 ≥ 4.5:1，灰字没有太浅
- [ ] 文案是真实内容、用用户的语言，没有占位文字和错别字；数字、金额利落
- [ ] 边缘、阴影、图片描边和图上叠字干净（没有脏灰影、硬黑条、亮图融进白底）
- [ ] 画幅对：App 留出顶部 54px 状态栏、底部 34px 横条；海报 / 幻灯片不溢出安全区；简历、单据证书一页放得下（放不下拆成下一屏），数据大屏整屏不滚动
- [ ] 文字没被截断、没伸出框、没叠在一起；页面没比屏幕宽；滚到底的内容没被底栏压住（`check_design` 实测）
- [ ] 多屏的导航、按钮、卡片像同一个产品；气质对得上选的风格，没有「AI 味」清单里的东西（见 `references/craft.md`）
- [ ] 有 `tweaks.json` 的话，每个滑块拖了真有变化

## 按需再读（`references/` 下，用到再读）

| 要做什么 | 先读这篇 |
| --- | --- |
| 新做设计、排版、防「AI 味」、风格卡 | ★ `references/craft.md` |
| 三个方向、模板、配图字体、手改、滑块、`rules.md`、消息标记、检查修法、转成代码、改现有项目等 | `references/workflow-extra.md` |
| 组件、模拟数据、调节滑块、需求说明 | `references/components.md`、`references/mock.md`、`references/tweaks.md`、`references/annotations.md` |
| Home Assistant 仪表盘 | `references/homeassistant.md` |
