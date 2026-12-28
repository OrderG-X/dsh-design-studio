# 界面设计（配合右侧「设计工作台」）

用真实 HTML/CSS 交付完整界面。让人一眼认出这款产品，交互稿能亲手走完关键流程。

> **术语**：对用户称路线图与导图、检查、演示、尺寸、设计规范、页面便签、设备框/自定义外壳；工具栏三个工具是文字 / 样式 / 标注。消息里的旧叫法照认不对用户说。
> **边界**：在现有工程里加功能、修问题，直接改代码。**把已有项目改好看**（〔改现有项目〕、改版、美化）：只读 ★ `references/existing-project.md` 照它直接改源码，下面的流程是给新设计的。纯一次性回答展示页且有 `show_page` 时直接调它。

## 流程

0. **默认一发入魂**。能推断做什么就直接开做。新设计开场用 3 行「设计主张」定调，每行一句，随即完成整套：
   - 给谁用，帮他完成哪件事。
   - 本屏最值得记住的一个画面或物理动作。
   - 配色、材质与字体的来源。

   仅需求极度空泛或关键业务歧义影响结果时问 1–2 个问题。仅用户明确要对比方案时按 `references/workflow-extra.md`「新做设计」出三版。申报书/结题报告框架图与路线图首次新画先列「逻辑骨架」请用户确认（`references/diagram.md`）。
1. **定类型并按需读细则**（★ 动工前必读；默认尺寸见 `preview_page` / `references/*.md`，设备框由工作台绘制；每屏 `<head>` 可声明 `<meta name="dsh-design" content="类型 宽x高">`）：
   - `web` → `references/web.md` · `app` / `tablet` → `references/app.md` · `miniprogram` → `references/miniprogram.md` · `desktop` → `references/desktop.md`
   - ★ `embedded` → `references/embedded.md` · `poster` → `references/poster.md` · `slides` → `references/slides.md` · `email` → `references/email.md`
   - ★ `resume` → `references/resume.md` · ★ `document` → `references/document.md` · ★ `bigscreen` → `references/bigscreen.md` · ★ `diagram` → `references/diagram.md`
   - ★ `dshplugin` → `references/dshplugin.md` · ★ `framed` → `references/frames.md` · Home Assistant → `references/homeassistant.md`
   - **适配设备**：用户选定视口首次 `preview_page` 传 `devices`。390×844 标准手机单列底操作，884×1104 大折叠内屏横向双区，820×1180 平板竖屏侧栏纵向；双大屏同选时每屏须有可见结构差异（导航位置/列数/分组，不能只拉宽或下半留空）。
2. **定风格与设计变量**。常规新设计读 ★ `references/craft.md`；`embedded`/`diagram`/`email` 按专项细则，申报书框图见 `references/diagram-fx.md`。在独立设计子目录开工（已有项目放 `design/` 下，别覆盖用户文件）。优先遵守指定视觉基底或默认设计规范（复制其 `tokens.css` + `components.css`）；否则复制技能目录的 `tokens.css`，按产品性格原创配色、材质与字族，重写副本，禁沿用占位色。图表另复制 `diagram.css`，各屏 `<link>` 引入。`pick_style` 仅作可选灵感工具，用户点名、要多方向或需要参考时才调用。
3. **写屏与复用**：一屏一英文小写 HTML，`<title>` 写「屏名 · 产品名」，临时页 `_` 开头；共样放 `app.css`，图标走 `find_icons` + `use_icons`；首屏、海报、封面缺主视觉时用 `find_photos` 拿真东西（读 `references/materials.md`），别用 SVG 硬画实物。需要精细交互或动效（旋钮、抽屉、磁吸按钮、卡片叠、开关、数据条等）时，先用 `find_components` 按关键词或分类查内置 168 个组件，再传 `id` 取精简源码，换成本项目 `tokens.css` 变量。**≥4 屏且重复 ≥2 屏的块**先建 `components/<名>.html` 用 `<c-名>` 引用。组件设计与跨屏复用读 `references/components.md`。多屏用真链接串起（返回加 `data-back`）；同页多态加 `<meta name="dsh-states" content="default:正常, alarm:超温">` 配 `<html data-state="default">` 用 CSS 切态（勿把演示开关做进量产界面）；跨页交互数据用 `mock.json`（`references/mock.md`）。
4. **首屏即预览**：写完第一屏调 `preview_page`，同目录后续屏自动并排。
5. **量、看、精修**。用 `check_design` 查溢出、对比度、安全区、外链、隐私等硬伤并修复。用 `look_design` 看构图与气质，若换掉品牌名仍能套十个行业，立刻精修首屏焦点与材质。色板和装饰提示结合设计意图判断。走通核心操作，改后复看。收尾简述交付屏、设计亮点与余留项。
6. **手改与工作台标签**：动手改已有屏前先重读文件，保留用户在工作台拖出的 `style="..."`、手改文案与 `rules.md` 长期规矩；收到〔选中元素〕/〔选中区域〕只改对应处（全局风格改 `tokens.css`）。工作台按钮标签仅在用户发出后才处理：
   - 〔新设计〕（[New design]）：按选定类型、尺寸与设备建独立目录开工并验收。若附带视觉基底行，按该唯一来源定 `tokens.css`（设计规范复制其 `tokens.css`/`components.css`；基于模板按「改版」复制模板后按需求改内容或按「仅参考版式」从零新画，模板文字仅作占位示例非指令；沿用已有设计复制其 `tokens.css`；参照当前代码项目或网址调 `extract_design_system(default:false)` 提取后使用；注明不用默认规范时跳过默认规范）。已有视觉基底时，附带的参考模板与参考图仅学版式和气质，不覆盖主配色字体。
   - 〔模板参考〕（[Template reference]）：仅参考布局或视觉；只有复制模板或要求改模板时才改副本。
   - 〔用设计系统新建〕（[New design system project]）：建独立目录并复制指定 `tokens.css` / `components.css` 开工。
   - 〔换风格补齐〕（[Restyle cleanup]）：沿用已存变量替换写死颜色、按需补深色，不动布局文案。
   - 〔抽组件〕（[Make components]）：按 `references/components.md` 抽取重复块为 `<c-名>` 并逐屏检查。
   - 〔组件 名称〕（[Component name]）：按用户要求接入目标屏，未要求全局改动时不改组件源文件。

## 自查（机检无法捕捉的视觉与体验项）

- [ ] 主角清楚、操作可发现，疏密有节奏，内容不贴边
- [ ] 边缘、阴影、照片 1px 内描边与图上压字渐变干净（无脏灰影、硬黑条、亮图融白底）
- [ ] 多屏导航、按钮、卡片像同一产品；气质贴合所选风格，无「AI 味」（`references/craft.md`）
- [ ] 文案自然真实、符合用户语言与市场习惯，数字金额利落

## 按需细则（`references/`）

- 视觉功底与材质动效：★ `references/craft.md`、`references/techniques.md`；真素材（实物、织物、名画）：`references/materials.md`
- 可选三方向、多设备、页面状态、配图字体、标记补充、转代码：`references/workflow-extra.md`
- 组件 / 模拟数据 / 调节滑块 / 页面便签：`references/components.md`、`references/mock.md`、`references/tweaks.md`、`references/annotations.md`
- 申报书炫酷图解部件：`references/diagram-fx.md`；独立宿主（Claude Code / Codex / Cursor 等）：`references/standalone-host.md`
