<div align="center">

<img src="icon.svg" width="58" alt="">

# DSH Design Studio

**开源 AI 设计工作台 · 支持 DSH 与 Codex / Claude Code / Grok Build / Antigravity 等全主流 Agent**<br>一句话看三个方向，选中一版做全套。在画布上改细节、改现有旧项目，转成代码后逐屏比对。

<p>
<a href="https://orderg-x.github.io/"><img alt="Website" src="https://img.shields.io/badge/Website-orderg--x.github.io-4D6BFE?style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/OrderG-X/dsh-design-studio?label=release&amp;color=4D6BFE&amp;style=flat-square"></a>
<a href="https://www.npmjs.com/package/dsh-design-studio"><img alt="npm" src="https://img.shields.io/npm/v/dsh-design-studio?color=414956&amp;style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/OrderG-X/dsh-design-studio?label=stars&amp;color=414956&amp;style=flat-square"></a>
<a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-414956?style=flat-square"></a>
</p>

**简体中文** · [English](README.en.md)<br>
[独立版 3.0](#standalone) · [快速上手](#start) · [动效](#featured) · [交付](#handoff) · [更新](#updates) · [答疑](#faq) · [文档](#docs)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workflow-zh-light.svg">
  <img width="100%" src="docs/assets/workflow-zh-light.svg" alt="描述需求 → 三选一 → 点选、画笔标注或零 Token 调参 → 自动体检、转代码并逐像素比对">
</picture>

<table><tr>
<td align="center" width="210"><strong>130</strong><br><sub>模板</sub></td>
<td align="center" width="210"><strong>54</strong><br><sub>风格卡</sub></td>
<td align="center" width="210"><strong>168</strong><br><sub>交互组件</sub></td>
<td align="center" width="210"><strong>199</strong><br><sub>博物馆真素材</sub></td>
</tr></table>

</div>

> [!TIP]
> **3.2 原生接入更多热门工具** — 画布直接开在 **Codex**、**Antigravity** 和 **Grok Build 桌面版（原 Cursor）** 的右侧面板里，在画布上提的要求会回到当前对话。**Claude Code**、**Grok Build 终端版** 这类命令行工具，画布开在没有地址栏的独立窗口（`npx -y dsh-design-studio install codex`，[查看全部工具 ↓](#standalone)）。DSH 0.1–0.4 插件照常兼容，如需老版 2.x 可随时从 [v2.12.3 归档](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.3) 下载。

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/hero-sm.jpg">
  <img width="100%" src="assets/demo.gif" alt="健身房会员 App 从三个首页方向到一套可编辑的多屏设计">
</picture>

<details>
<summary><b>查看画布、六屏导出与市场实拍</b></summary>

| 设备框里的三版首页 | 导出的整套展示图 |
| :---: | :---: |
| ![设计台三方向画布](assets/hero-sm.jpg) | ![六屏展示图](assets/showcase.jpg) |
| ![模板库](assets/market/templates-100.jpg) | ![数据大屏、简历、单据证书](assets/market/new-kinds.jpg) |
| ![风格墙](assets/market/styles-46.jpg) | ![交互组件](assets/market/components-122.jpg) |

![整套主题试穿与屏间连线](assets/market/try-style.jpg)

</details>

<a id="start"></a>

## 快速上手

<a id="standalone"></a>

### 方式一：独立版（无需 DSH，Codex / Claude Code / Grok Build 等全主流 Agent）

支持 macOS / Windows / Linux（x64 与 ARM64；需 Node.js 20+）。在 Node.js 24 上已通过六种原生操作系统/架构组合的实际 npm 安装、CLI、浏览器截图与 MCP 合成客户端反馈验收；Linux 的截图/体检需正常安装的 Chrome 或 Chromium（ARM64 已使用官方稳定版 Chrome 验证，无需放宽沙箱）。数据独立存于 `~/.design-studio/`：

```bash
# 把 codex 换成你的工具名：codex / claude / grok / antigravity / vscode / opencode / windsurf / generic
npx -y dsh-design-studio install codex

# 可选：先预览改动 / 仅装进当前仓库 / 干净卸载
npx -y dsh-design-studio install codex --dry-run
npx -y dsh-design-studio install codex --scope project
npx -y dsh-design-studio uninstall codex
```

| 工具 | 安装参数 | 接入方式 | 画布在哪里 |
| :--- | :--- | :--- | :--- |
| Codex | `codex` | 原生插件 | 右侧面板 |
| Antigravity | `antigravity` | 原生插件 | 侧边面板，命令行版用独立窗口 |
| Grok Build 桌面版（原 Cursor） | `grok` 或 `cursor` | 原生插件 | Agent 窗口自己的画布面板，没有地址栏 |
| Grok Build 终端版 | `grok` | 原生插件 | 独立窗口 |
| Claude Code | `claude` | MCP 与技能，也可从插件市场装 | 独立窗口 |
| VS Code | `vscode` | MCP，也可从 Git 仓库装插件 | 对话里 |
| OpenCode | `opencode` | MCP 与技能 | 独立窗口 |
| Windsurf 与其他工具 | `windsurf` / `generic` | MCP | 独立窗口 |

Grok Build 桌面版的面板里就是完整画布，页面是真的：点选、改字、调样式、画笔标注、便签、演示、检查、整套主题、版本恢复、导出、转成代码都在。AI 改完设计或面板要取新内容时会重开一下，停在原来的地方。接入开发服务器（`localhost`）的项目时，面板里是页面当时的静态样子，能点选、标注、提要求，不能在里面操作；要真的操作，用独立窗口。从素材库或设计包装进来的别人的设计也一样，面板里不运行它自带的脚本。项目自己的页面会运行脚本，而 Grok Build 的面板没有沙盒把页面和画布隔开，这些脚本碰得到画布：来路不明的项目别在面板里打开，用独立窗口看。缩略图、检查和开发服务器的页面要用到本机的 Chrome 或 Edge。

Grok Build 终端版也可以从仓库直接装：

```bash
grok plugin install OrderG-X/dsh-design-studio --trust
```

这样装的插件用 `PATH` 里的 `node`。如果提示找不到 Node，先运行 `grok plugin uninstall design-studio --confirm`，再运行 `design-studio install grok`，它会写入绝对路径。

独立窗口没有地址栏，运行 `design-studio ui` 打开。详见 [独立宿主指南](skills/ui-design/references/standalone-host.md)。

### 方式二：DSH 插件

1. 在 DSH（支持 0.1–0.4）打开 **插件 → 添加插件**，输入 `dsh-design-studio`，安装后点 **立即启用**。
2. 新建会话选 **设计模式**，把下面这句话发给模型。普通会话也可以点输入框左下角的 **设计台**。
3. 在画布上对比三个方向，点 **用这版** 生成其余页面。选中元素或按 `P` 画圈，把修改要求加入对话再发送。

> 给社区健身房做一款会员 App。先给我三版首页，让会员一眼看见今天的课和下次预约。

**手动调参消耗 0 Token。** 在本地设计里调「元素样式」，点「保存」写回文件。「加入对话」只生成草稿，由你发送。

<a id="featured"></a>

## 官方精选 · 纯 CSS 交互

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/OrderG-X/dsh-design-gallery/main/.github/assets/featured-still.webp">
  <img width="100%" src="https://raw.githubusercontent.com/OrderG-X/dsh-design-gallery/main/.github/assets/featured.webp" alt="绒语集、纸片集、密纹黑胶与步单的真实模板录制">
</picture>

在 **素材库 → 模板** 搜索作品名。四套模板各有四屏，交互无需脚本。绒语集另用动态 WebP 呈现小熊猫的表情。

| 模板源码 | 试试这些动作 |
| :--- | :--- |
| [绒语集 · MochiLang](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__mochi-lingo) | 打卡时小熊猫探头眨眼，完成微课后眯眼笑。 |
| [纸片集 · Cardfolio](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__cardfolio) | 16 张名片在卡包、3D 螺旋等五种布局间切换。 |
| [密纹黑胶 · Miwen Vinyl](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__miwen-vinyl) | 换唱片时唱臂抬起，下一张转起来再落针。 |
| [步单 · PaceSlip](https://github.com/OrderG-X/dsh-design-gallery/tree/main/templates/orderg-x__paceslip) | 小票分十步吐出，签名后沿锯齿撕下。 |

素材库还提供 **1,506 个图标**（110 个离线内置）、**18 款字体**、**199 件博物馆真素材**（抠底实物、织物花砖、名画版画，CC0，可直接上线）和 **64 张 AI 占位图**。不会画图的模型也能挑一件当主视觉。设计规范可新建、编辑、复制、删除，也能从现有项目提取。

<a id="handoff"></a>

## 14 种载体与自定义外壳 · 9 个代码目标

**界面** · 网页、App、微信小程序、平板、桌面软件、DSH 插件、嵌入式屏幕。<br>**内容与数据** · 海报、幻灯片、邮件、简历、单据证书、数据大屏、路线图与导图。另可用 `framed` 套用自定义外壳。

在 **转成代码** 里选目标、目录和页面。模型按 `HANDOFF.md` 逐屏实现，用 `compare_design` 标出设计稿和实现之间的像素差异。

| 平台 | 代码目标 | 如何验收 |
| :--- | :--- | :--- |
| Web | React · Vue · Next.js · HTML | 本地页面或开发服务器截图 |
| 跨平台 | Flutter | Flutter Web 预览 |
| 小程序 | uni-app · 微信原生 | uni-app 比对 H5，原生用微信开发者工具查看 |
| 嵌入式 | LVGL (C) · Qt Quick / QML | 本机渲染或提供模拟器、板端截图 |

**直接交付设计稿** · 导出 PNG、PDF、可点击 PPT、离线 HTML 或 ZIP，也可以扫码在手机上试用原型。

<a id="updates"></a>

## 近期更新

| 版本 | 变化 |
| :--- | :--- |
| [v3.2.0](CHANGELOG.md#v320) | 原生接入 Grok Build（桌面版原 Cursor，另有终端版）与 Antigravity：画布开在工具的右侧面板，改动要求直接回到当前对话。 |
| [v3.1.0](CHANGELOG.md#v310) | 原生插件与通用 MCP Apps（`ui://`）面板：Codex 右侧原生无地址栏标签页 + 双向直发、静态多屏沙箱与开发服务器实时镜像、纯终端无地址栏独立窗口，DSH 0.1–0.4 零回归。 |
| [v3.0.0](CHANGELOG.md#v300) | 3.0 正式发布：支持脱离 DSH 独立运行并一键接入 Codex / Claude Code / Cursor / OpenCode / VS Code / Windsurf / Antigravity 与通用 MCP，新增页面/修复便签与富文本编辑，同时完整兼容 DSH 0.1–0.4（[#64](https://github.com/OrderG-X/dsh-design-studio/issues/64)）。 |
| [v2.12.3](CHANGELOG.md#v2123) | 支持 DSH 0.4.x（同时保留 0.1–0.3），按宿主能力适配设计模式。 |
| [v2.12.2](CHANGELOG.md#v2122) | 混合画幅设计屏各自保留真实尺寸，不再互相覆盖（[#58](https://github.com/OrderG-X/dsh-design-studio/issues/58)）。 |
| [v2.12.0](CHANGELOG.md#v2120) | 手上的旧项目也能直接改好看：支持前后端渲染与多应用仓库、右侧一次登录复用、「改前」滑块对比，弹窗先点开再查且拦截改数据操作。 |
| [v2.11.0](CHANGELOG.md#v2110) | 新增 199 件克利夫兰艺术博物馆 CC0 真素材（实物、织物、名画），12 套离线模板重做，全部 54 张风格卡随包离线自带。 |
| [v2.9.1](CHANGELOG.md#v291) | 新增完整中 / 英 / 俄三语界面（[#52](https://github.com/OrderG-X/dsh-design-studio/pull/52)），以及 `find_components` 离线检索全部 168 个组件源码（v2.9.0）。 |

[完整 90 个历史版本](CHANGELOG.md) · [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases)

<a id="faq"></a>

## 常见问题

<details>
<summary><b>能从已有项目开始吗？</b></summary>

把本地 HTML 拖进侧栏，或选 **＋ → 打开现有项目**。网页已在本地运行时，填开发服务器地址即可。点选元素后可交给模型改源码，本地设计还支持撤销和版本对比。

</details>

<details>
<summary><b>怎样安装更新？</b></summary>

- **独立版（全主流 Agent）**：支持 macOS / Windows / Linux 的 x64 与 ARM64（Node.js 20+），运行 `npx -y dsh-design-studio install <宿主名>` 即可安装或更新，数据独立存于 `~/.design-studio/`；运行 `uninstall <宿主名>` 即可干净卸载。
- **DSH 插件**：支持 macOS 和 Windows 上的 DSH 0.1–0.4 桌面版与网页版，DSH 0.2.2 起可在插件页直接点更新，或下载 [最新发布包](https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz)。如需回退老版 2.x，可使用 `dsh-design-studio@2.12.3` 或 [v2.12.3 归档包](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v2.12.3)。

</details>

<details>
<summary><b>没有 Chrome 或 Edge，能看图和检查吗？</b></summary>

在 **更多 → 无头浏览器** 设置并测试浏览器路径。没有可用浏览器时，`look_design` 可抓取已在侧栏渲染的预览。自动测量溢出、对比度和点击区域仍需浏览器。

</details>

<details>
<summary><b>断网后还能用哪些素材？</b></summary>

插件自带 12 套模板、全部 54 张风格卡和 168 个组件。启用 **素材库不联网** 后仍可用本地缓存。此开关只控制素材访问。

</details>

<a id="docs"></a>

## 文档与社区

[官网](https://orderg-x.github.io/) · [设计市场](https://github.com/OrderG-X/dsh-design-gallery) · [完整功能](docs/功能详解.md) · [开发指南](docs/开发.md) · [参与贡献](CONTRIBUTING.md) · [llms.txt](llms.txt)

[投稿设计](https://github.com/OrderG-X/dsh-design-gallery#submit) · [反馈问题](https://github.com/OrderG-X/dsh-design-studio/issues/new/choose) · [MIT](LICENSE) © [OrderG-X](https://github.com/OrderG-X) · [第三方声明](THIRD_PARTY_NOTICES.md)
