# 参与贡献 · Contributing

[提交问题或建议 · Issues](https://github.com/OrderG-X/dsh-design-studio/issues/new/choose) · [开发指南](docs/开发.md) · [Development](docs/development.md)

## 中文

- **反馈问题**时请附 DSH 和插件版本、操作系统、复现步骤、预期与实际表现。先在日志和截图中遮住密钥、私人路径与对话内容。
- **投稿模板、风格卡或设计规范**请走[设计市场](https://github.com/OrderG-X/dsh-design-gallery)。本仓库维护插件、内置组件和文档。
- **本地开发**使用 Node.js 24（与 CI 一致）。插件没有运行时依赖，无需安装依赖或构建。在 DSH「添加插件」中填写仓库绝对路径可本地调试。改动客户端后重启 DSH。
- **提交 PR** 时聚焦一个问题。修复缺陷请补回归用例，界面改动请附前后截图。说明实际跑过的检查和跳过的项目。

## English

- **Report a bug** with DSH and plugin versions, operating system, reproduction steps, expected behavior and what happened. Redact secrets, private paths and chat content from screenshots and logs.
- **Submit templates, style cards and design systems** to the [gallery](https://github.com/OrderG-X/dsh-design-gallery). This repository covers the plugin, built-in components and documentation.
- **Develop locally** with Node.js 24 to match CI. The plugin has zero runtime dependencies and no build step. Enter the absolute checkout path in DSH’s **Add plugin** dialog. Restart DSH after client changes.
- **Keep each PR focused** on one change. Include a regression test for fixes and before/after screenshots for UI changes. List the checks you ran and anything skipped.

## 本地检查 · Local checks

```sh
node --test test/test-docs-sync.mjs
npm test
npm pack --dry-run
```

文档改动请同步两份 README、中英文功能与开发指南及 `llms.txt` 的相关内容。仅改文档时 CI 可能跳过，请在本地跑同步检查。浏览器用例需要 Chrome 或 Edge。README 专用图片放在 `docs/assets/`，打包前核对文件清单。

Keep relevant sections of both READMEs, both feature and development guides and `llms.txt` in sync. Run the docs check locally even when CI skips a docs-only change. Browser tests use Chrome or Edge. Keep README-only artwork in `docs/assets/` and check the package file list.
