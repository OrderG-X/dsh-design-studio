/**
 * v3.1 原生插件打包门禁：
 *   node --test test/test-v31-plugin-packaging.mjs
 *
 * 发版时要同步的版本号：package.json、plugin.json、.codex-plugin/plugin.json、.claude-plugin/plugin.json、.cursor-plugin/plugin.json。
 * 几份 marketplace.json 不写版本，宿主从插件清单读取。漏改任何一处，这里会先红。
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = rel => path.join(ROOT, rel)
const read = rel => fs.readFileSync(at(rel), 'utf8')
const json = rel => JSON.parse(read(rel))
const MANIFESTS = ['.agents/plugins/marketplace.json', '.codex-plugin/plugin.json', '.codex-plugin/mcp.json',
  '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.cursor-plugin/plugin.json', '.grok-plugin/marketplace.json',
  'mcp_config.json', 'plugin.json']
const SKILL = 'plugin-skills/ui-design/SKILL.md'
const AGENT_PLUGINS_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'

function frontmatter(text) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1]
  if (block === undefined) return undefined
  return Object.fromEntries(block.split(/\r?\n/).map(line => {
    const pair = /^([\w-]+): (\S.*)$/.exec(line)
    assert.ok(pair, `frontmatter line is not a plain key and value: ${line}`)
    // 未加引号的 YAML 值里出现「冒号加空格」或「空格加井号」会被截断或报错
    assert.ok(/^["']/.test(pair[2]) || !/: | #/.test(pair[2]), `quote this frontmatter value: ${pair[1]}`)
    return [pair[1], pair[2]]
  }))
}

test('every plugin manifest carries the package version and points at files that exist', () => {
  const { version } = json('package.json')
  assert.equal(version, '3.2.0')
  for (const file of ['plugin.json', '.codex-plugin/plugin.json', '.claude-plugin/plugin.json', '.cursor-plugin/plugin.json']) {
    const manifest = json(file)
    assert.equal(manifest.name, 'design-studio', file)
    assert.equal(manifest.version, version, file)
    assert.equal(manifest.license, 'MIT', file)
    assert.ok(manifest.description && manifest.author.name && manifest.repository, file)
  }
  const codex = json('.codex-plugin/plugin.json')
  assert.equal(codex.mcpServers, './.codex-plugin/mcp.json')
  assert.equal(codex.skills, './plugin-skills/')
  const { interface: view } = codex
  assert.deepEqual(view.capabilities, ['Interactive', 'Read', 'Write'])
  assert.match(view.brandColor, /^#[0-9A-F]{6}$/i)
  assert.ok(read('icon.svg').includes(view.brandColor), 'brandColor should match the icon')
  // Codex 最多取三条提示，每条不超过 128 个字符
  assert.ok(view.defaultPrompt.length >= 1 && view.defaultPrompt.length <= 3)
  for (const prompt of view.defaultPrompt) assert.ok(prompt.trim() && [...prompt].length <= 128, prompt)
  for (const text of [view.shortDescription, view.longDescription]) assert.match(text, /[a-z].*[\u4e00-\u9fff]/i)
  for (const file of [codex.mcpServers, codex.skills, view.composerIcon, view.logo]) {
    assert.ok(file.startsWith('./') && fs.existsSync(at(file)), file)
  }
})

test('Codex starts the bundled server from the plugin folder', () => {
  assert.deepEqual(json('.codex-plugin/mcp.json'), { mcpServers: { 'design-studio': {
    command: 'node', args: ['./bin/design-studio.js', 'mcp', '--host', 'codex'], cwd: '.',
  } } })
  assert.ok(fs.existsSync(at('bin/design-studio.js')))
  const market = json('.agents/plugins/marketplace.json')
  assert.equal(market.name, 'design-studio')
  assert.equal(market.plugins.length, 1)
  assert.equal(market.plugins[0].name, 'design-studio')
  assert.deepEqual(market.plugins[0].source, { source: 'local', path: './' })
})

test('Claude Code gets one MCP server and only the plugin skill', () => {
  const plugin = json('.claude-plugin/plugin.json')
  assert.equal(plugin.skills, './plugin-skills/')
  assert.deepEqual(plugin.mcpServers, { 'design-studio': {
    command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/design-studio.js', 'mcp', '--host', 'claude'],
  } })
  const market = json('.claude-plugin/marketplace.json')
  assert.ok(market.owner.name)
  const [entry, ...others] = market.plugins
  assert.deepEqual(others, [])
  assert.equal(entry.name, plugin.name)
  assert.equal(entry.source, './')
  // 清单里的 skills 只会追加，默认的 skills/ 仍会被扫到。市场条目点名子目录后才不会多出一份 DSH 版技能
  assert.deepEqual(entry.skills, ['./plugin-skills/ui-design'])
})

test('Grok Build and Antigravity get the MCP server along with the skill', () => {
  // 3.1.0 的根清单没写 mcpServers：Grok Build 终端版照样显示装好了，却一个工具都没有
  const server = (root, host) => ({ 'design-studio': { command: 'node', args: [`\${${root}}/bin/design-studio.js`, 'mcp', '--host', host] } })
  const root = json('plugin.json')
  assert.equal(root.skills, './plugin-skills/')
  assert.deepEqual(root.mcpServers, server('CLAUDE_PLUGIN_ROOT', 'generic'))
  // 桌面版先读 .cursor-plugin，再读 .claude-plugin。它不展开 PLUGIN_ROOT
  const desktop = json('.cursor-plugin/plugin.json')
  assert.equal(desktop.skills, './plugin-skills/')
  assert.deepEqual(desktop.mcpServers, server('CURSOR_PLUGIN_ROOT', 'cursor'))
  // Antigravity 不认清单里的 mcpServers，只读根目录的 mcp_config.json，变量名也不同
  assert.deepEqual(json('mcp_config.json'), { mcpServers: server('PLUGIN_ROOT', 'antigravity') })
  const market = json('.grok-plugin/marketplace.json')
  assert.deepEqual(market.plugins.map(plugin => [plugin.name, plugin.source]), [['design-studio', { type: 'local', path: './' }]])
  for (const file of [root.logo, desktop.logo]) assert.ok(fs.existsSync(at(file)), file)
})

test('the root manifest does not hide the Codex plugin', () => {
  assert.equal(json('plugin.json').extensions['com.openai'].requires_local_executor, true)
  // 根清单一旦声明 Agent Plugins 的 $schema，Codex 0.180 就改用固定的 ./mcp.json 和 ./skills，
  // 不再读 .codex-plugin 里的 mcpServers 与 skills。要声明它，必须先备齐这两处。
  if (json('plugin.json').$schema !== undefined) {
    assert.equal(json('plugin.json').$schema, AGENT_PLUGINS_SCHEMA)
    assert.ok(fs.existsSync(at('mcp.json')), 'declaring $schema needs a root mcp.json, or Codex loads no tools')
    const skills = fs.readdirSync(at('skills')).map(name => `skills/${name}/SKILL.md`).filter(file => fs.existsSync(at(file)))
    assert.ok(skills.length && skills.every(file => frontmatter(read(file))?.name), 'declaring $schema needs frontmatter in skills/, or Codex loads no skill')
  }
  // Claude Code 会把根目录的 .mcp.json 当成项目配置
  assert.equal(fs.existsSync(at('.mcp.json')), false)
})

test('the plugin skill has valid frontmatter, resolvable references and the native panel workflow', () => {
  const text = read(SKILL)
  const meta = frontmatter(text)
  assert.deepEqual(Object.keys(meta), ['name', 'description'])
  assert.equal(meta.name, 'ui-design')
  assert.equal(meta.name, path.basename(path.dirname(SKILL)))
  assert.ok(meta.description.length >= 80 && meta.description.length <= 1024, `description length ${meta.description.length}`)
  assert.match(meta.description, /[\u4e00-\u9fff]/)
  const links = [...text.matchAll(/`((?:\.\.\/)+[\w./-]+)`/g)].map(match => match[1])
  assert.ok(links.includes('../../skills/ui-design/SKILL.md'))
  assert.ok(links.includes('../../skills/ui-design/references/standalone-host.md'))
  for (const link of links) assert.ok(fs.existsSync(path.resolve(at(path.dirname(SKILL)), link)), link)
  assert.ok(text.indexOf('`open_studio`') < text.indexOf('`preview_page`'))
  for (const tool of ['begin_design_task', 'check_design', 'look_design', 'wait_for_feedback', 'ack_feedback', 'finish_design_task']) {
    assert.ok(text.includes(tool), tool)
  }
  assert.match(text, /Never paste a `localhost` or `127\.0\.0\.1` link/)
  assert.doesNotMatch(text + read('skills/ui-design/references/standalone-host.md'), /https?:\/\/(?:localhost|127\.0\.0\.1)/)
})

test('DSH keeps its own skill, exports and peer dependencies', () => {
  // DSH 直接读这份技能，不能带宿主专用的 frontmatter
  assert.equal(frontmatter(read('skills/ui-design/SKILL.md')), undefined)
  const pkg = json('package.json')
  assert.equal(Object.keys(pkg.exports).length, 28)
  assert.equal(pkg.exports['./skill'], './lib/skill.js')
  assert.deepEqual(pkg.dsh, {
    bundle: { patch: './cordis.patch.yml' },
    client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-ui-sidebar-right'] },
  })
  assert.deepEqual(Object.keys(pkg.peerDependencies), ['@deepseek-ai/dsh-tools'])
  assert.equal(pkg.dependencies, undefined)
})

test('user-facing plugin text avoids middle dots and em dashes', () => {
  for (const file of [...MANIFESTS, SKILL, 'skills/ui-design/references/standalone-host.md']) {
    assert.doesNotMatch(read(file), /[·—]|\\u00b7/i, file)
  }
})

test('npm pack includes every plugin file', async t => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'design-studio-pack-'))
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }))
  const { stdout } = await promisify(execFile)('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--cache', cache], {
    cwd: ROOT, maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32',
  })
  const files = new Set(JSON.parse(stdout)[0].files.map(file => file.path))
  for (const file of [...MANIFESTS, SKILL, 'lib/standalone/app-window.js', 'bin/design-studio.js', 'icon.svg',
    'skills/ui-design/SKILL.md', 'skills/ui-design/references/standalone-host.md']) assert.ok(files.has(file), `missing from the package: ${file}`)
  assert.equal(files.has('.mcp.json'), false)
})
