<div align="center">

![设计工作台：一句话做出三个方向，挑一个做全套，点一下就改](assets/hero-sm.jpg)

# 设计工作台 · DSH Design Studio

**DeepSeek Harness（DSH）右侧栏的 AI 设计工作台 — 一句话出三方向，挑中做全套，点选即改，一键转代码**

<p>
  <a href="https://orderg-x.github.io"><img src="https://img.shields.io/badge/官网-orderg--x.github.io-4D6BFE?style=flat-square" alt="Website" /></a>
  <a href="https://github.com/OrderG-X/dsh-design-studio/releases"><img src="https://img.shields.io/github/v/release/OrderG-X/dsh-design-studio?label=release&color=4D6BFE&style=flat-square" alt="release" /></a>
  <a href="https://www.npmjs.com/package/dsh-design-studio"><img src="https://img.shields.io/npm/v/dsh-design-studio?color=10B981&style=flat-square" alt="npm" /></a>
  <a href="https://awesome-dsh-plugin.com"><img src="https://img.shields.io/badge/DSH-plugin-4D6BFE?style=flat-square" alt="DSH plugin" /></a>
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License: MIT" />
</p>

<p>
  <b>简体中文</b> ·
  <a href="README.en.md">English</a> ·
  <a href="https://orderg-x.github.io">产品官网</a> ·
  <a href="https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/功能详解.md">完整功能文档</a> ·
  <a href="llms.txt">llms.txt</a>
</p>

</div>

---

说一句要做什么，模型生成的 **网页、App、微信小程序、桌面软件、平板、海报、幻灯片、邮件、简历、单据证书、数据大屏、路线图与导图、DSH 插件、嵌入式小屏** 会在 DSH 右侧画布上一屏屏实时长出来，自动套上设备框。看中哪个方向点一下，哪里不对点一下元素或拿画笔画圈就能改，做完直接导出或逐屏转成前端 / 小程序 / 嵌入式代码。

| 模板库 | 风格墙 | 交互组件 | 单色图标库 |
| :---: | :---: | :---: | :---: |
| **112 套**（含嵌入式与 6 套 HA） | **50 套**（含工控屏） | **157 个**（含 HMI 与背景） | **1,506 个**（110 离线内置） |

---

## 🎬 效果预览

![演示：一句话 → 三个方向 → 挑一个做全套 → 点一下改](assets/demo.gif)

| 全品类模板库（持续更新，现已 112 套） | v2.2 新增：数据大屏 · 简历 · 单据证书 |
| :---: | :---: |
| ![全品类模板库（现已 112 套）](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/templates-100.jpg) | ![v2.2 新增三大类型：数据大屏、简历、单据证书](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/new-kinds.jpg) |

| 风格墙（深浅双全 · 一键试穿，现已 50 套） | 真实可交互组件库（现已 157 个） |
| :---: | :---: |
| ![风格墙（现已 50 套）](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/styles-46.jpg) | ![可交互组件库（现已 157 个）](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/components-122.jpg) |

| 一键试穿整套主题 + 多屏连线 | 一键导出 6 屏全套作品展示图 |
| :---: | :---: |
| ![一键试穿整套主题](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/market/try-style.jpg) | ![一键导出全套展示图](https://raw.githubusercontent.com/OrderG-X/dsh-design-studio/main/assets/showcase.jpg) |

> 图中示例设计由 AI 生成；市场合集截自早期版本，最新数量以标题为准。

---

## ⚡ 安装与三步上手

### 安装（无需重启 DSH）

1. 打开 DSH 左侧 **「插件」→「添加插件」**，填包名 `dsh-design-studio` 安装（或在 DSH 插件市场直接搜 `dsh-design-studio` 一键安装）。
2. **装好后点「立即启用」**（插件默认关闭，启用后即刻生效）。
3. 新建会话，模式切换为 **「设计模式」** 即可开始。

- **环境要求**：DSH 桌面版 / 网页版，macOS 与 Windows 通用；「设计检查」需要本机已安装 Chrome 或 Edge。
- **更新与镜像**：连不上 npm 时 DSH 会自动切换国内镜像。DSH 0.2.2+ 在「插件」页直接点「更新到 …」；急需抢先安装新版可填发布包地址 `https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz`（tarball 方式不支持后续自动点更新）。

### 三步上手

1. **定起点**：在设计模式直接说「帮我设计一个社区健身房会员 App」，或打开设计台「首页 → 新建」/「素材库」挑好模板、风格或组件点 **「加入对话」**。
2. **三选一做全套**：模型先问清两三个关键点，再并行画出三个不同风格方向；看中哪版点 **「✓ 用这版」**，自动铺开整套多屏设计。
3. **所见即所得修改**：点底栏 **「编辑元素」** 点选局部，或用 **「标注」** 画圈写字，直接改字 / 调样式 / 换主题，全部支持 `⌘Z / ⇧⌘Z` 撤销重做。

---

## ✨ v2.5 最新更新

- **全链路 Token 大瘦身（升级即生效，不改默认开关）**：13 个内置工具定义压缩 **49.0%**（11,816 → 6,029 字符，标准模式与设计模式每轮均受益）；`SKILL.md` 拆为两层按需加载，主文件压缩 **65.1%**（19,170 → 6,697 字符，细则拆入 `references/craft.md`、`workflow-extra.md`、`homeassistant.md`）；`look_design` 默认仅截当前选中/聚焦屏、长边降至 1024px、单次最多 4 张（问题局部图最多 2 张）；`read_design_changes` 超过 4KB 返回路径摘要且二进制仅返元数据，杜绝撑爆长上下文。
- **拖侧栏分隔条自动缩放修复**：彻底修复舞台节点切换导致 `ResizeObserver` 失联、滚轮/拖动平移误锁死「跟随宽度」状态，以及小屏设备在宽侧栏被压死 100% 的三处 Bug（嵌入式小屏自动放大至 180%，手机/小程序/邮件至 135%，大画幅与 4 屏以上维持 100% 零闪屏）。
- **打开现有项目改 UI + React 19 源码定位**：侧栏「+」与「更多」菜单新增 **「打开现有项目」**（桌面选目录与网页手输路径均自动识别），自动区分前端热重载、微信原生小程序（截图重建再写回）、Flutter 与嵌入式工程；`picker.js` 补齐 React 19 `_debugStack` / `_debugOwner` 业务源码文件定位（自动过滤编译行号与打包 chunk，兼容 React 18 `_debugSource`）。
- **Flutter 转代码交接 + Home Assistant 仪表盘模板**：转代码面板与 `handoff_design` 原生支持 **Flutter（Dart）**（识别 `pubspec.yaml`、`ThemeData`/`ColorScheme` 映射、离网 `--no-web-resources-cdn` Flutter Web 与模拟器截图验收）；公共设计市场同步上架 **6 套 Home Assistant 标杆模板**（全屋中控屏、能源储能、手机随身控、86 盒方屏、户型图总控、NAS 与软路由监控，模板库新增 6 套、增至 112）并配套 `references/homeassistant.md`。

> 完整 59 个历史版本记录见 [CHANGELOG.md](CHANGELOG.md) 或 [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases)。

---

## 🧩 核心能力一览

| 模块 | 主要能力 |
| :--- | :--- |
| **画布与多方向设计** | 三页工作台（首页 / 素材库 / 我的）；实时多光标边写边看；三方向对比挑版与单屏「再出两版」；支持拖入或打开已有本地 HTML / 现有项目 / 开发服务器热重载预览 |
| **素材与视觉资产** | **112 套**模板（含 6 套嵌入式 HMI + 6 套 Home Assistant 面板）、**50 套**可试穿风格墙、**157 个**真实交互组件（App/小程序/网页/图表/背景/微交互/嵌入式 HMI）、**1,506 个**单色图标（110 离线内置 + Tabler/Phosphor 扩展）、**5 套**设计规范、**64 张** AI 占位示意图（上线前提醒替换）、**18 款**免费可商用中英字体；设计规范支持 0 Token 可视化新建编辑与社区一键投稿 |
| **精修、原型与体检** | 点选元素 / 框选 / 手绘标注（以小标签插入输入框，支持 React 18/19、Vue、Svelte 源码定位）；改字、改样式、页面设置全支持撤销重做与单项恢复；可点击跳转原型、多状态切换、`mock.json` 模拟数据与真组件复用；自动设计检查（溢出、对比度、按钮尺寸、刘海与微信胶囊安全区） |
| **导出、分享与代码交付** | 导出高清展示图、PDF、可点击 PPT（最多 1000 屏）、离线可交互 HTML 演示、2 小时临时在线链接、手机扫码真机预览；一键转 **React / Vue / Next.js / Flutter / HTML / uni-app / 原生微信小程序 / 嵌入式 LVGL & QML** 代码，并自动编译截图逐屏比对 |

> 完整工具参数、快捷键、外部外壳与安全隔离机制见 [完整功能文档](https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/功能详解.md)，本地开发与测试见 [开发说明](https://github.com/OrderG-X/dsh-design-studio/blob/main/docs/开发.md)，第三方开源组件署名见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## ❓ 常见问题（FAQ）

<details>
<summary><b>1. 设计工作台支持哪些设计类型和代码框架？</b></summary>

支持 **14 种设计载体**（另支持自定义外壳 `framed`）：网页（Web）、手机 App、微信小程序、桌面软件（macOS / Windows）、平板、海报、幻灯片（PPT）、邮件、简历（A4）、单据与证书、数据大屏（1920×1080）、路线图与导图（思维导图 / 申报书技术路线图 / 架构图）、DSH 插件界面外壳、嵌入式小屏。代码交付支持 **React、Vue、Next.js、Flutter、纯 HTML、uni-app、原生微信小程序、LVGL (C) 和 Qt Quick / QML**。
</details>

<details>
<summary><b>2. 离线或国内网络环境能正常使用吗？</b></summary>

可以。插件自带一份离线素材库种子包，安装和目录拉取会自动回退国内 npm 镜像；若需完全断网使用，可在 DSH 插件设置里打开「素材库不联网」。
</details>

<details>
<summary><b>3. 怎么反馈问题或投稿自己的模板/风格？</b></summary>

遇到问题或想要新功能，欢迎 [提交 Issue](https://github.com/OrderG-X/dsh-design-studio/issues/new/choose)（附上 DSH 版本和插件版本定位最快）。想分享自己的作品，可在设计台「我的 → 设计」卡片右上角菜单点「投稿到市场」，或前往 [dsh-design-gallery](https://github.com/OrderG-X/dsh-design-gallery) 查看规范。
</details>

---

## License

MIT © [OrderG-X](https://github.com/OrderG-X)
