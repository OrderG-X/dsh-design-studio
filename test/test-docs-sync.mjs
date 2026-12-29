/**
 * 文档与代码单一事实源同步门禁：
 *   node --test test/test-docs-sync.mjs
 *
 * 守住最容易随版本漂移的数字、工具清单、版本与注释链接，避免面向 LLM/用户的文档与源码打架。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { listMotion } from '../lib/motion.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('package version, CHANGELOG release count, and motion component count stay synced across docs', () => {
  const pkg = JSON.parse(read('package.json'))
  const ver = pkg.version
  const changelog = read('CHANGELOG.md')
  const llms = read('llms.txt')
  const readme = read('README.md')
  const readmeEn = read('README.en.md')
  const devZh = read('docs/开发.md')
  const devEn = read('docs/development.md')

  const releases = (changelog.match(/^## \[v/gm) || []).length
  assert.ok(releases >= 60, `unexpected release count ${releases}`)
  assert.ok(changelog.includes(`v${ver}`), `CHANGELOG missing v${ver}`)
  assert.ok(changelog.includes(`**${releases}**`), `CHANGELOG header count mismatch (${releases})`)
  assert.ok(llms.includes(`(v${ver})`), `llms.txt missing (v${ver})`)
  assert.ok(llms.includes(`(${releases} releases)`), `llms.txt release count mismatch (${releases})`)
  assert.ok(readme.includes(`完整 ${releases} 个历史版本`), `README.md release count mismatch (${releases})`)
  assert.ok(readmeEn.includes(`Full ${releases}-release history`), `README.en.md release count mismatch (${releases})`)

  const motionCount = listMotion().length
  for (const [name, text] of [['llms.txt', llms], ['README.md', readme], ['README.en.md', readmeEn], ['docs/开发.md', devZh], ['docs/development.md', devEn]]) {
    assert.ok(text.includes(String(motionCount)), `${name} missing current motion count ${motionCount}`)
  }

  const testFiles = fs.readdirSync(path.join(ROOT, 'test')).filter((n) => /^test-.*\.mjs$/.test(n)).length
  assert.ok(devZh.includes(`${testFiles} 个测试文件`), `docs/开发.md test file count mismatch (${testFiles})`)
  assert.ok(devEn.includes(`${testFiles} test files`), `docs/development.md test file count mismatch (${testFiles})`)
  assert.ok(read('docs/功能详解.md').includes(`v${ver}`), `docs/功能详解.md missing v${ver}`)
  assert.ok(read('docs/features.md').includes(`v${ver}`), `docs/features.md missing v${ver}`)
})

test('llms.txt lists every registered agent tool and its parameters', async () => {
  const fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-docs-sync-')))
  const oldHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const toolRow = await import('../lib/tool.js')
    const tools = []
    toolRow.apply({ tools: { register: (t) => tools.push(t) } })
    const llms = read('llms.txt')
    assert.equal(tools.length, 14)
    for (const t of tools) {
      assert.ok(llms.includes('`' + t.name + '`'), `llms.txt missing tool ${t.name}`)
      const line = llms.split('\n').find((l) => l.startsWith('- `' + t.name + '`')) || ''
      for (const param of Object.keys(t.parameters?.properties || {})) {
        assert.ok(line.includes(param), `llms.txt tool ${t.name} missing param ${param}`)
      }
    }
  } finally {
    process.env.HOME = oldHome
    fs.rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('tokens.css reference comment points to an existing reference file and heading', () => {
  const css = read('skills/ui-design/tokens.css')
  for (const m of css.matchAll(/(references\/[\w-]+\.md)「([^」]+)」/g)) {
    const target = path.join(ROOT, 'skills/ui-design', m[1])
    assert.ok(fs.existsSync(target), `broken tokens.css ref ${m[1]}`)
    assert.ok(fs.readFileSync(target, 'utf8').includes(m[2]), `missing heading ${m[2]} in ${m[1]}`)
  }
})
