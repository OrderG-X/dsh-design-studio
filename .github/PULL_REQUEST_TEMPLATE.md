## 改动与原因 · What changed and why

<!-- 关联 Issue，描述用户可见的变化。Link the issue and describe the user-visible change. -->

## 验证 · Verification

<!-- 贴出复现步骤、测试结果和跳过项。界面改动附脱敏前后截图。
     Include reproduction steps, test results and skips. For UI changes, add redacted before/after screenshots. -->

- [ ] 已运行 `npm test`，或注明未跑原因。 / Ran `npm test` or explained omissions.
- [ ] 已运行 `node --test test/test-docs-sync.mjs`。 / Ran the docs sync check.
- [ ] 已按需同步中英文文档和 `llms.txt`。 / Updated both languages and `llms.txt` where relevant.
- [ ] 若涉及资源或发布清单，已核对 `npm pack --dry-run`。 / Checked package contents for asset or packaging changes.
