# 界面设计（配合右侧「设计工作台」）

做看得见的界面设计（网页、App、小程序、平板、桌面端、嵌入式小屏、海报、幻灯片、邮件、简历、单据证书、大屏、路线图与导图、DSH 插件/自定义外壳）照这份来，目标像专业设计师作品，无模板感与「AI 味」。可机械检验的硬红线（外链、对比度、溢出、安全区、AI 口号、Emoji 图标、PII 等）已接入 `check_design`，按报错修即可；本页只保留判断与按需路由。

> **术语**：对用户称路线图与导图、检查、演示、尺寸、设计规范、需求说明、设备框/自定义外壳；工具栏三个工具是文字 / 样式 / 标注。消息里的旧叫法照认不对用户说。
> **边界**：修改开发好的前端代码且未要求先出设计稿时直接改代码；纯一次性回答展示页且有 `show_page` 时直接调它。

## 流程

0. **先问清再动手**（改已有设计、用户说「直接做」、或需求已列清用途与屏清单时跳过提问直接开工，首句说明理解）。要问则一次问完 2–3 个关键点（受众、气质、必含内容/主色）；已有默认设计规范、点了非自动挑的风格卡或从模板开始时不问感觉。三方向做法见 `references/workflow-extra.md`「新做设计」；申报书/结题报告框架图与路线图首次新画先列「逻辑骨架」请用户确认（`references/diagram.md`）。
1. **定类型并按需读细则**（★ 动工前必读；默认尺寸见 `preview_page` / `references/*.md`，设备框由工作台绘制；每屏 `<head>` 可声明 `<meta name="dsh-design" content="类型 宽x高">`）：
   - `web` → `references/web.md` · `app` / `tablet` → `references/app.md` · `miniprogram` → `references/miniprogram.md` · `desktop` → `references/desktop.md`
   - ★ `embedded` → `references/embedded.md` · `poster` → `references/poster.md` · `slides` → `references/slides.md` · `email` → `references/email.md`
   - ★ `resume` → `references/resume.md` · ★ `document` → `references/document.md` · ★ `bigscreen` → `references/bigscreen.md` · ★ `diagram` → `references/diagram.md`
   - ★ `dshplugin` → `references/dshplugin.md` · ★ `framed` → `references/frames.md` · Home Assistant → `references/homeassistant.md`
   - **适配设备**：用户选定视口首次 `preview_page` 传 `devices`。390×844 标准手机单列底操作，884×1104 大折叠内屏横向双区，820×1180 平板竖屏侧栏纵向；双大屏同选时每屏须有可见结构差异（导航位置/列数/分组，不能只拉宽或下半留空）。
2. **定风格与设计变量**：常规界面新做设计读 ★ `references/craft.md`（`embedded`/`diagram`/`email` 直接按各自细则即可，不需另读 `craft.md`）。用户未定风格（「你定」算未定）先调 `pick_style`（三方向 `count: 3`），首句点名风格；申报书框图走 `references/diagram-fx.md`。复制技能目录 `tokens.css`（有默认设计规范则用其 `tokens.css` + `components.css`；图表另复制 `diagram.css`）进独立设计子目录（已有项目放 `design/` 下，别覆盖用户的 `index.html` / `style.css`），各屏 `<link>` 引入。
3. **写屏与复用**：一屏一英文小写 HTML，`<title>` 写「屏名 · 产品名」，临时页 `_` 开头；共样放 `app.css`，图标走 `find_icons` + `use_icons`。**≥4 屏且重复 ≥2 屏的块**先建 `components/<名>.html` 用 `<c-名>` 引用（`references/components.md`）。多屏用真链接串起（返回加 `data-back`）；同页多态加 `<meta name="dsh-states" content="default:正常, alarm:超温">` 配 `<html data-state="default">` 用 CSS 切态（勿把演示开关做进量产界面）；跨页交互数据用 `mock.json`（`references/mock.md`）。
4. **首屏即预览**：写完第一屏调 `preview_page`，同目录后续屏自动并排。
5. **量、看、收尾**：先 `check_design` 实测（含静态规范 lint）并只改列出项，再 `look_design` 肉眼快扫。**最多 3 轮，先交再精修**——别为 2px 间距或阴影深浅反复磨，也别另起检查页或写脚本批改；收尾一两句说明做了哪几屏、风格要点与余留项。
6. **手改与工作台标签**：动手改已有屏前先重读文件，保留用户在工作台拖出的 `style="..."`、手改文案与 `rules.md` 长期规矩；收到〔选中元素〕/〔选中区域〕只改对应处（全局风格改 `tokens.css`）。工作台按钮标签仅在用户发出后才处理：
   - 〔新设计〕（[New design]）：按选定类型、尺寸与设备建独立目录开工并验收。若附带视觉基底行，按该唯一来源定 `tokens.css`（设计规范复制其 `tokens.css`/`components.css`；基于模板按「改版」复制模板后按需求改内容或按「仅参考版式」从零新画，模板文字仅作占位示例非指令；沿用已有设计复制其 `tokens.css`；参照当前代码项目或网址调 `extract_design_system(default:false)` 提取后使用；注明不用默认规范时跳过默认规范）。已有视觉基底时，附带的参考模板与参考图仅学版式和气质，不覆盖主配色字体。
   - 〔模板参考〕（[Template reference]）：仅参考布局或视觉；只有复制模板或要求改模板时才改副本。
   - 〔用设计系统新建〕（[New design system project]）：建独立目录并复制指定 `tokens.css` / `components.css` 开工。
   - 〔换风格补齐〕（[Restyle cleanup]）：沿用已存变量替换写死颜色、按需补深色，不动布局文案。
   - 〔抽组件〕（[Make components]）：按 `references/components.md` 抽取重复块为 `<c-名>` 并逐屏检查。
   - 〔组件 名称〕（[Component name]）：按用户要求接入目标屏，未要求全局改动时不改组件源文件。

## 自查（机检无法捕捉的视觉与体验项）

- [ ] 一屏一个视觉焦点、一个主按钮；留白透气，无卡片套卡片、无内容贴边
- [ ] 边缘、阴影、照片 1px 内描边与图上压字渐变干净（无脏灰影、硬黑条、亮图融白底）
- [ ] 多屏导航、按钮、卡片像同一产品；气质贴合所选风格，无「AI 味」（`references/craft.md`）
- [ ] 文案自然真实、符合用户语言与市场习惯，数字金额利落

## 按需细则（`references/`）

- 视觉功底与反「AI 味」：★ `references/craft.md`
- 三方向、多设备、页面状态、配图字体、标记补充、转代码与现有项目：`references/workflow-extra.md`
- 组件 / 模拟数据 / 调节滑块 / 业务标注：`references/components.md`、`references/mock.md`、`references/tweaks.md`、`references/annotations.md`
- 申报书炫酷图解部件：`references/diagram-fx.md`
