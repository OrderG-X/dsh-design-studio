import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

// Scan the full source (including templates, embedded HTML/CSS and JSON).
// Each exception consumes one specific occurrence. A duplicate must fail too.
const exceptions = [
  ['client.js', "String(text || '').replaceAll(' · ', t('csep'))", '读旧版本及对话摘要时替换旧分隔符'],
  ['edits.js', "String(e.label || '').replaceAll(' · ', zh ? '，' : ', ')", '从旧操作记录生成当前语言的通知'],
  ['gallery/policy.js', String.raw`\\uff65\\u00b7\\u30fb`, '校验投稿联系方式时识别中间点'],
  ['gallery/policy.js', String.raw`PHONE_CORE.source.replaceAll('\\u00b7', '\\u00b7*_')`, '对 Markdown 投稿执行同一联系方式检查'],
  ['client.js', "const oldDiagramName = '路线图·导图'", '旧设计类型别名及旧对话标题'],
  ['core.js', "'路线图·导图': 'diagram'", '旧设计类型别名'],
  ['kinds.js', "'路线图·导图': 'diagram'", '旧设计类型别名'],
  ['client.js', 'const SEP = /\\s*[·｜|—]', '设计页标题解析'],
  ['client.js', 'const m = /\\s*[·｜|—]', '给导出页原始标题插入状态'],
  ['client.js', 'const p = x.split(/\\s*[·｜|—]', '从标题剥离品牌名'],
  ['client.js', 'const BRAND_SEP = /\\s*[·｜|—]', '设计页标题解析'],
  ['client.js', "String(main.title || '').split(/\\s*[·｜|—]", '从设计标题取品牌名'],
  ['client.js', 'title.trim()} · ${r.share.manualRef', '投稿 issue 标题约定'],
  ['htmlpack.js', '${s.label} · ${C.title}', '导出的 HTML 文件标题约定'],
  ['styles.js', 'headings ${x.head} · ${x.w}', '给模型的英文样式说明'],
  ['styles.js', '标题 ${x.head} · ${x.w}', '给模型的中文样式说明'],
  ['system.js', "`${k} ${v}`).join(' · ')", '给模型的字号规则'],
  ['system.js', "sm ${sys.radius.sm}px · md ${sys.radius.md}px · lg ${sys.radius.lg}px · xl ${sys.radius.xl}px", '给模型的圆角规则'],
  ['system.js', "' · 按钮用全圆'", '给模型的按钮规则'],
  ['system.js', "`${k} ${hexOf(c[k])}`).join(' · ')", '给模型的配色说明'],
  ['system.js', '[|\\-–—·:：_]\\s+|\\s*[|｜–—·：]', '拆网站标题提取品牌名'],
  ['gallery/pack.js', '首页 · 晨光咖啡', '标题解析示例'],
  ['gallery/pack.js', '[·•|｜]', '拆投稿页标题'],
  ['gallery/market-routes.js', '[\\p{L}\\p{N} ·\\-_&()（）]', '投稿标题允许的字符'],
  ['gallery/policy.js', '屏名 · 产品名」（中间是 ·）', '中文投稿规范'],
  ['gallery/policy.js', 'Screen · Product', '英文投稿规范'],
  ['gallery/policy.js', '/\\S\\s*·\\s*\\S/', '校验投稿标题'],
  ['gallery/submit.js', "issue.title.endsWith(' · ' + ref)", '识别已有投稿 issue'],
  ['gallery/submit.js', '.slice(0, 60)} · ${ref}', '生成投稿 issue 标题'],
  ['gallery/html.js', "middot: '·', centerdot: '·'", 'HTML 实体解码表'],
  ['picker.js', '\\ud7af·.,:;', '中日韩字符检测'],
  ['handoff.js', "'·默认'", '供模型及开发者阅读的交接文档，标记默认状态'],
  ['handoff.js', "段没截）` : ''].filter(Boolean).join(' · ')", '交接文档的截图清单'],
]

test('lib 中每个中点都有明确的兼容或格式用途', () => {
  const root = fileURLToPath(new URL('../lib/', import.meta.url))
  const problems = []
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const name = relative(root, path).replaceAll('\\', '/')
    let source = readFileSync(path, 'utf8')
    if (name === 'client.js') source = source.replace(/\n    const RU = \{[\s\S]*?\n    \}\n\n    function makeT/, '\n    function makeT')
    for (const [file, fragment, reason] of exceptions) {
      if (file !== name) continue
      if (!source.includes(fragment)) problems.push(`${file}: 未找到「${reason}」的例外`)
      source = source.replace(fragment, () => ' ')
    }
    for (const [i, line] of source.split('\n').entries()) {
      if (/·|\\u00b7|\\u\{0*b7\}|\\xb7|&(?:middot|centerdot|#183|#x0*b7);/i.test(line)) problems.push(`${name}:${i + 1} ${line.trim().slice(0, 120)}`)
    }
  }
  assert.deepEqual(problems, [])
})
