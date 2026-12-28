<div align="center">

<img src="icon.svg" width="58" alt="">

# DSH Design Studio

**开源 AI 设计工作台 · 支持 DSH 与 Codex / Claude Code / Cursor 等全主流 Agent**<br>一句话看三个方向，选中一版做全套。在画布上改细节、改现有旧项目，转成代码后逐屏比对。

<p>
<a href="https://orderg-x.github.io/"><img alt="Website" src="https://img.shields.io/badge/Website-orderg--x.github.io-4D6BFE?style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/OrderG-X/dsh-design-studio?label=DSH%20stable&amp;color=4D6BFE&amp;style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0-beta.1"><img alt="Standalone 3.0 Beta" src="https://img.shields.io/badge/3.0%20Beta-v3.0.0--beta.1-EC5B1E?style=flat-square"></a>
<a href="https://www.npmjs.com/package/dsh-design-studio"><img alt="npm" src="https://img.shields.io/npm/v/dsh-design-studio?color=414956&amp;style=flat-square"></a>
<a href="https://github.com/OrderG-X/dsh-design-studio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/OrderG-X/dsh-design-studio?label=stars&amp;color=414956&amp;style=flat-square"></a>
<a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-414956?style=flat-square"></a>
</p>

**简体中文** · [English](README.en.md)<br>
[独立版 3.0 Beta](#standalone) · [快速上手](#start) · [动效](#featured) · [交付](#handoff) · [更新](#updates) · [答疑](#faq) · [文档](#docs)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workflow-zh-light.svg">
  <img width="100%" src="docs/assets/workflow-zh-light.svg" alt="描述需求 → 三选一 → 点选、画笔标注或零 Token 调参 → 自动体检、转代码并逐像素比对">
</picture>

<table><tr>
<td align="center" width="210"><strong>130</strong><br><sub>模板</sub></td>
<td align="center" width="210"><strong>54</strong><br><sub>风格卡</sub></td>
<td align="center" width="210"><strong>14</strong><br><sub>设计规范</sub></td>
<td align="center" width="210"><strong>168</strong><br><sub>交互组件</sub></td>
</tr></table>

</div>

> [!TIP]
> **不用 DSH 也能用了 · 独立版 3.0 Beta（`v3.0.0-beta.1`）已发布** — 支持 **Codex / Claude Code / Cursor / OpenCode / VS Code / Windsurf / Antigravity / 通用 MCP**，一条命令接入：`npx -y dsh-design-studio@next install codex`（[查看全部宿主命令 ↓](#standalone) · [Pre-release](https://github.com/OrderG-X/dsh-design-studio/releases/tag/v3.0.0-beta.1)）。DSH 稳定版 `2.12.3`（`@latest`）照常保留。

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/hero-sm.jpg">
  <img width="100%" src="assets/demo.gif" alt="健身房会员 App 从三个首页方向到一套可编辑的多屏设计">
</picture>

演示录自 DSH，使用脚本回放 AI 生成的设计稿。

<details>
<summary><b>查看画布、六屏导出与市场实拍</b></summary>

| 设备框里的三版首页 | 导出的整套展示图 |
| :---: | :---: |
| ![设计台三方向画布](assets/hero-sm.jpg) | ![六屏展示图](assets/showcase.jpg) |
| ![模板库](assets/market/templates-100.jpg) | ![数据大屏、简历、单据证书](assets/market/new-kinds.jpg) |
| ![风格墙](assets/market/styles-46.jpg) | ![交互组件](assets/market/components-122.jpg) |

![整套主题试穿与屏间连线](assets/market/try-style.jpg)

市场截图来自早期版本，当前数量见页首。

</details>

<a id="start"></a>

## 快速上手

<a id="standalone"></a>

### 方式一：独立版 3.0 Beta（无需 DSH，全主流 Agent）

支持 macOS / Windows（需 Node.js 20+），数据独立存于 `~/.design-studio/`，不影响原有 DSH 稳定版：

```bash
# 把 codex 换成你的工具名：claude / codex / cursor / opencode / vscode / windsurf / antigravity / generic
npx -y dsh-design-studio@next install codex

# 可选：先预览改动 / 仅装进当前仓库 / 干净卸载
npx -y dsh-design-studio@next install codex --dry-run
npx -y dsh-design-studio@next install codex --scope project
npx -y dsh-design-studio@next uninstall codex
```

装好后在对话里让 Agent 打开画布（或运行 `design-studio ui`），把本机画布开在右侧预览栏或浏览器即可点选、画笔标注与回流反馈。详见 [独立宿主指南](skills/ui-design/references/standalone-host.md)。

### 方式二：DSH 插件（v2.12.3 稳定版）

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
| [v3.0.0-beta.1](CHANGELOG.md#v300-beta1) | 独立版 3.0 Beta（npm `@next`）：新增本地守护进程、离线浏览器画布、MCP/CLI 与七大宿主一键安装（Claude Code / Codex / Cursor / OpenCode / VS Code / Windsurf / Antigravity），原 DSH `2.12.3` 不受影响（[#64](https://github.com/OrderG-X/dsh-design-studio/issues/64)）。 |
| [v2.12.3](CHANGELOG.md#v2123) | 增加 DSH 0.4.x 支持声明，按宿主能力适配设计模式并保留 0.3 行为。已验证 0.4.0-alpha.1 和两个 0.3 RC。 |
| [v2.12.2](CHANGELOG.md#v2122) | 不同画幅的设计屏独立显示和体检，另一屏或目录适配设备不再覆盖本屏尺寸；保留显式响应式测试与旧稿回退。 |
| [v2.12.0](CHANGELOG.md#v2120) | 手上的旧项目也能直接改好看：首页给「改这个项目」，要登录的页面登录一次就能截图和检查，「改前」拖着对比，弹窗可以先点开再看，会改数据的按钮和请求不碰。 |
| [v2.11.0](CHANGELOG.md#v2110) | 新增 199 件博物馆真素材（实物、织物、名画，CC0），`find_photos` 传 `kind` 就能拿来当主视觉；离线自带的模板换成近期重做的，风格卡带全 54 张，风格样板全部重拍。 |
| [v2.10.2](CHANGELOG.md#v2102) | 设计台拖成浮窗后，停在首页、素材库时右下角也能拖动改大小（[#55](https://github.com/OrderG-X/dsh-design-studio/issues/55)，感谢 [@MikeTang-1997](https://github.com/MikeTang-1997)）。 |
| [v2.10.1](CHANGELOG.md#v2101) | DSH 放在带路径的反向代理后面时（比如 NAS），素材库、「我的」和画布不再报 HTTP 404（[#53](https://github.com/OrderG-X/dsh-design-studio/issues/53)，感谢 [@zhong5829](https://github.com/zhong5829)）。 |
| [v2.10.0](CHANGELOG.md#v2100) | 空首页重做为叠纸插画加一个「新建」主按钮，浅色外壳换成冷灰蓝；修复加入对话后马上再点新建时按钮一直是灰的，以及窄面板里「退出」、名字和标签被挤没。 |
| [v2.9.1](CHANGELOG.md#v291) | 新增完整俄语界面（1,951 条文案 + 8 份配置、俄语标签与版本标题识别，[#52](https://github.com/OrderG-X/dsh-design-studio/pull/52)，感谢 [@maxadrom](https://github.com/maxadrom)），非中文语言下未翻译素材与点选器统一回退英文。 |
| [v2.9.0](CHANGELOG.md#v290) | 适配强模型默认一发入魂与去暖米默认，新增 `find_components` 离线调用内置 168 组件 + 组件设计复用指南，解绑自动瞎配风格并换上旗舰门面样张。 |
| [v2.8.13](CHANGELOG.md#v2813) | 第三方客户端的 CSP（`frame-src`）拦住本机 `127.0.0.1` 预览时立刻提示原因并提供「在浏览器里打开」入口（[#50](https://github.com/OrderG-X/dsh-design-studio/issues/50)），首帧超时卡同步补上浏览器打开兜底。 |
| [v2.8.12](CHANGELOG.md#v2812) | 本机预览首帧迟迟未响应时，不再一直显示骨架屏；等待超时后可手动重试。 |
| [v2.8.11](CHANGELOG.md#v2811) | 兼容 DSH 0.3.x（从 0.3.0-rc.1 起），保留原有 0.1、0.2 支持。 |
| [v2.8.10](CHANGELOG.md#v2810) | 修复 DSH 桌面版组件缩略图与详情大图被 403 挡成空白（[#48](https://github.com/OrderG-X/dsh-design-studio/pull/48)，感谢 [@moao96](https://github.com/moao96)），并补齐响应头 `CSP sandbox` 双端防回归校验。 |
| [v2.8.9](CHANGELOG.md#v289) | 本机悬停动态卡片 **60 ms** 后开始加载实时预览。同批素材共用一次下载和解包，三屏预览跳过完整布局测量。 |
| [v2.8.8](CHANGELOG.md#v288) | 兼容 **DSH 0.3.0-rc.1**。作品索引读不出时保留原件，导入登记失败可回滚。 |
| [v2.8.7](CHANGELOG.md#v287) | 普通新会话默认关闭 13 个设计工具和技能。可在插件页打开 **新会话默认启用设计台**，设计模式照常开启。 |
| [v2.8.6](CHANGELOG.md#v286) | 保护历史快照，精确定位改字，导出历史 ZIP 时核对屏数。远程预览保留截图，避免白屏。 |

从 [v2.8.0](CHANGELOG.md#v280) 起，支持无头浏览器配置和侧栏抓图回退。高刷屏连续绘制上限为 60 fps，`lint-design` 静态检查外链、占位内容等问题。

[完整 86 个历史版本](CHANGELOG.md) · [GitHub Releases](https://github.com/OrderG-X/dsh-design-studio/releases)

<a id="faq"></a>

## 常见问题

<details>
<summary><b>能从已有项目开始吗？</b></summary>

把本地 HTML 拖进侧栏，或选 **＋ → 打开现有项目**。网页已在本地运行时，填开发服务器地址即可。点选元素后可交给模型改源码，本地设计还支持撤销和版本对比。

</details>

<details>
<summary><b>怎样安装更新？</b></summary>

支持 macOS 和 Windows 上的 DSH 桌面版与网页版。DSH 0.2.2 起可在插件页点更新。也可安装 [最新发布包](https://github.com/OrderG-X/dsh-design-studio/releases/latest/download/dsh-design-studio.tgz)，通过压缩包安装的版本需手动更新。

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
