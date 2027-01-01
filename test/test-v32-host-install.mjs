import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { installTarget, runDoctor, uninstallTarget } from '../lib/standalone/install.js'
import { resolveStudioPaths } from '../lib/paths.js'

const NAME = 'design-studio'
const MARKER = '.design-studio-managed.json'
const json = async file => JSON.parse(await fs.readFile(file, 'utf8'))
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}
const writeJson = (file, value) => write(file, JSON.stringify(value, null, 2) + '\n')
// Windows 经 cmd.exe 起 grok.cmd，整条命令在 args[4] 里
const isInstall = args => args[1] === 'install' || !!args[4]?.includes('"install"')
const missing = file => assert.rejects(fs.lstat(file), { code: 'ENOENT' })

async function fixture(t, { terminal = false, desktop = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'design-studio-v32-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const home = path.join(root, 'home')
  const cwd = path.join(root, 'workspace')
  const source = path.join(root, 'package')
  const cursor = path.join(home, '.cursor')
  const agy = path.join(home, '.gemini', 'config')
  const grok = path.join(root, 'grok-home', 'installed-plugins')
  const registry = path.join(grok, 'registry.json')
  const link = path.join(grok, 'local-plugin')
  const fakeBin = path.join(root, 'path')
  const xdg = path.join(root, 'xdg')
  const env = { HOME: home, GROK_HOME: path.dirname(grok), XDG_CONFIG_HOME: xdg, PATH: fakeBin }
  const paths = resolveStudioPaths({ mode: 'standalone', home, env, rootDir: path.join(home, 'studio-data') })
  const stage = path.join(paths.rootDir, 'grok-plugin')
  const binPath = path.join(source, 'bin', 'design-studio.js')
  const nodePath = path.join(root, 'node')
  const skillSource = path.join(source, 'skills', 'ui-design')
  const manifest = { name: NAME, version: '3.2.0', mcpServers: { [NAME]: { command: 'node', args: ['${PLUGIN_ROOT}/bin/design-studio.js', 'mcp'] } } }
  const manifests = ['plugin.json', '.cursor-plugin/plugin.json', 'mcp_config.json', '.grok-plugin/marketplace.json']
  await Promise.all([home, cwd, fakeBin].map(dir => fs.mkdir(dir)))
  if (desktop) await fs.mkdir(cursor)
  if (terminal) {
    const executable = path.join(fakeBin, process.platform === 'win32' ? 'grok.cmd' : 'grok')
    await fs.writeFile(executable, '', { mode: 0o755 })
  }
  await write(binPath, '// v1\n')
  await write(path.join(skillSource, 'SKILL.md'), 'Skill v1\n')
  await write(path.join(source, 'plugin-skills', 'ui-design', 'SKILL.md'), '---\nname: ui-design\n---\nRead `../../skills/ui-design/SKILL.md`.\n')
  await write(path.join(source, 'assets', 'art', 'included.webp'), 'included')
  await write(path.join(source, 'assets', 'art', 'excluded.txt'), 'excluded')
  await write(path.join(source, 'test', 'excluded.js'), 'excluded')
  await write(path.join(source, 'docs', 'excluded.md'), 'excluded')
  await write(path.join(source, '.git', 'config'), 'excluded')
  await writeJson(path.join(source, 'package.json'), { files: ['bin', 'skills', 'plugin-skills', 'assets/art/*.webp', ...manifests] })
  for (const file of manifests) await writeJson(path.join(source, file), manifest)
  const calls = []
  const deps = {
    binPath, nodePath, skillSource, readRuntime: async () => undefined, detectBrowser: () => ({ bin: '' }),
    async exec(command, args, options) {
      if (args[0] === '--version') return { stdout: 'test' }
      assert.match(command, /(?:^grok$|cmd\.exe$)/)
      if (options.windowsVerbatimArguments) {
        assert.deepEqual(args.slice(0, 4), ['/d', '/v:off', '/s', '/c'])
        args = [...args[4].slice(1, -1).matchAll(/"([^"]+)"/g)].slice(1).map(match => match[1])
      }
      assert.equal(options.env.GROK_HOME, env.GROK_HOME)
      calls.push(args)
      if (args[1] === 'install') {
        assert.deepEqual(args, ['plugin', 'install', stage, '--trust'])
        await fs.mkdir(grok, { recursive: true })
        await fs.cp(stage, link, { recursive: true, errorOnExist: true, force: false })
        await writeJson(registry, { version: 1, repos: {
          local: { kind: { type: 'Local', source_path: stage }, path: link, plugins: { [NAME]: { version: '3.2.0' } } },
        } })
      } else {
        assert.deepEqual(args, ['plugin', 'uninstall', NAME, '--confirm'])
        await fs.rm(link, { recursive: true })
        await writeJson(registry, { version: 1, repos: {} })
      }
      return { stdout: 'success' }
    },
  }
  const options = { home, cwd, env, paths, deps }
  return {
    root, home, cwd, source, cursor, agy, grok, registry, link, stage, xdg, binPath, nodePath, skillSource, options, calls,
    registration: { command: nodePath, args: [binPath, 'mcp'] },
    cursorPlugin: path.join(cursor, 'plugins', 'local', NAME), agyPlugin: path.join(agy, 'plugins', NAME),
  }
}

async function seedLegacySkill(dir) {
  const text = 'Previously installed skill\n'
  await write(path.join(dir, 'SKILL.md'), text)
  await writeJson(path.join(dir, MARKER), {
    owner: NAME, files: [['SKILL.md', createHash('sha256').update(text).digest('hex')]],
  })
}

for (const [target, destKey, configParts, manifest] of [
  ['cursor', 'cursorPlugin', ['cursor', 'mcp.json'], '.cursor-plugin/plugin.json'],
  ['antigravity', 'agyPlugin', ['agy', 'mcp_config.json'], 'mcp_config.json'],
]) {
  test(`${target} installs and upgrades its plugin, migrates its old registration, and removes only the plugin`, async t => {
    const f = await fixture(t, { desktop: true })
    const dest = f[destKey]
    const [root, name] = configParts
    const config = path.join(f[root], name)
    const legacySkill = path.join(f.agy, 'skills', 'ui-design')
    const other = { command: 'other' }
    await writeJson(config, { mcpServers: { other, [NAME]: f.registration } })
    if (target === 'antigravity') await seedLegacySkill(legacySkill)
    await installTarget(target, f.options)
    assert.deepEqual(await json(config), { mcpServers: { other } })
    await missing(legacySkill)
    const manifestFile = path.join(dest, manifest)
    assert.equal((await json(manifestFile)).mcpServers[NAME].command, f.nodePath)
    assert.equal((await json(path.join(f.source, manifest))).mcpServers[NAME].command, 'node')
    assert.equal((await json(path.join(dest, MARKER))).owner, NAME)
    const inode = (await fs.stat(dest)).ino
    await installTarget(target, f.options)
    assert.equal((await fs.stat(dest)).ino, inode)
    await fs.writeFile(f.binPath, '// v2, same version\n')
    await installTarget(target, f.options)
    assert.equal(await fs.readFile(path.join(dest, 'bin', 'design-studio.js'), 'utf8'), '// v2, same version\n')
    await fs.access(path.join(dest, 'assets', 'art', 'included.webp'))
    for (const file of ['test', 'docs', '.git', 'assets/art/excluded.txt']) await missing(path.join(dest, file))
    const sibling = path.join(path.dirname(dest), 'my-plugin', 'plugin.json')
    await write(sibling, 'mine')
    await uninstallTarget(target, f.options)
    await uninstallTarget(target, f.options)
    await missing(dest)
    assert.equal(await fs.readFile(sibling, 'utf8'), 'mine')
    assert.deepEqual(await json(config), { mcpServers: { other } })
    assert.deepEqual(f.calls, [])
  })
}

test('the Antigravity copy has one skill with frontmatter, and every path in it resolves', async t => {
  const f = await fixture(t)
  const { binPath, skillSource, ...deps } = f.options.deps
  await installTarget('antigravity', { ...f.options, deps })
  assert.deepEqual(await fs.readdir(path.join(f.agyPlugin, 'skills')), ['ui-design'])
  await missing(path.join(f.agyPlugin, 'plugin-skills'))
  assert.equal((await json(path.join(f.agyPlugin, 'plugin.json'))).skills, './skills/')
  const dir = path.join(f.agyPlugin, 'skills', 'ui-design')
  const text = await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8')
  assert.match(text, /^---\nname: ui-design\n/)
  const links = [...text.matchAll(/(?:GUIDE\.md|tokens\.css|references\/[\w.-]*|(?:\.\.\/)+[\w./-]+)/g)].map(match => match[0])
  assert.ok(links.includes('GUIDE.md') && links.includes('references/standalone-host.md') && links.includes('../../bin/design-studio.js'))
  for (const link of links) await fs.access(path.join(dir, link))
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'GUIDE.md'), 'utf8'), /^---/)
})

test('Grok installs both variants, skips repeated installs, and replaces an outdated terminal copy', async t => {
  const f = await fixture(t, { terminal: true, desktop: true })
  await installTarget('grok', f.options)
  const installed = path.join(f.link, 'plugin.json')
  assert.equal((await json(installed)).mcpServers[NAME].command, f.nodePath)
  assert.equal((await json(path.join(f.cursorPlugin, '.cursor-plugin', 'plugin.json'))).mcpServers[NAME].command, f.nodePath)
  assert.equal((await json(path.join(f.source, 'plugin.json'))).mcpServers[NAME].command, 'node')
  const inode = (await fs.stat(f.stage)).ino
  await installTarget('grok', f.options)
  assert.equal((await fs.stat(f.stage)).ino, inode)
  await fs.writeFile(f.binPath, '// upgraded\n')
  await installTarget('grok', f.options)
  assert.match(await fs.readFile(path.join(f.link, 'bin', 'design-studio.js'), 'utf8'), /upgraded/)
  assert.deepEqual(f.calls.map(args => args[1]), ['install', 'uninstall', 'install'])
  await uninstallTarget('grok', f.options)
  await uninstallTarget('grok', f.options)
  for (const dest of [f.link, f.stage, f.cursorPlugin]) await missing(dest)
  assert.deepEqual(f.calls.map(args => args[1]), ['install', 'uninstall', 'install', 'uninstall'])
})

test('Grok detects either variant independently and an absent target makes zero writes', async t => {
  for (const mode of ['neither', 'terminal', 'desktop']) {
    const f = await fixture(t, { terminal: mode === 'terminal', desktop: mode === 'desktop' })
    if (mode === 'neither') {
      await assert.rejects(installTarget('grok', f.options), /no Grok Build|not find Grok Build/i)
      assert.deepEqual(await fs.readdir(f.home), [])
      await missing(f.grok)
      assert.deepEqual(await fs.readdir(f.cwd), [])
      assert.deepEqual(f.calls, [])
      continue
    }
    const { next } = await installTarget('grok', f.options)
    // Only what is on this computer: whoever installed it passes this on.
    assert.deepEqual([/desktop/.test(next), /TUI/.test(next)], [mode === 'desktop', mode === 'terminal'])
    if (mode === 'terminal') {
      await fs.access(f.stage)
      await missing(f.cursor)
    } else {
      await fs.access(f.cursorPlugin)
      await missing(f.stage)
      assert.deepEqual(f.calls, [])
    }
  }
})

test('legacy edits, locally edited plugins, and plugins from another installer are kept and reported', async t => {
  const f = await fixture(t, { desktop: true, terminal: true })
  const cursorMcp = path.join(f.cursor, 'mcp.json')
  const agyMcp = path.join(f.agy, 'mcp_config.json')
  const agySkill = path.join(f.agy, 'skills', 'ui-design')
  const editedEntry = { mcpServers: { [NAME]: { ...f.registration, env: { KEEP: 'me' } } } }
  await writeJson(cursorMcp, editedEntry)
  await writeJson(agyMcp, { mcpServers: { [NAME]: { ...f.registration, command: 'custom-node' } } })
  await seedLegacySkill(agySkill)
  await fs.appendFile(path.join(agySkill, 'SKILL.md'), 'My changes')
  assert.match((await installTarget('cursor', f.options)).text, /kept.*MCP/i)
  const agyResult = await installTarget('antigravity', f.options)
  assert.match(agyResult.text, /kept.*MCP/i)
  assert.match(agyResult.text, /kept.*skill/i)
  await fs.appendFile(path.join(f.cursorPlugin, 'bin', 'design-studio.js'), '// My changes')
  await assert.rejects(installTarget('cursor', f.options), /changes/)
  assert.match((await uninstallTarget('cursor', f.options)).text, /kept.*plugin/i)
  assert.match(await fs.readFile(path.join(f.cursorPlugin, 'bin', 'design-studio.js'), 'utf8'), /My changes/)
  assert.deepEqual(await json(cursorMcp), editedEntry)
  assert.equal((await json(agyMcp)).mcpServers[NAME].command, 'custom-node')
  assert.match(await fs.readFile(path.join(agySkill, 'SKILL.md'), 'utf8'), /My changes/)
  const custom = path.join(f.grok, 'external')
  await write(path.join(custom, 'plugin.json'), 'my Grok plugin')
  await writeJson(f.registry, { version: 1, repos: { external: { path: custom, plugins: { [NAME]: {} } } } })
  assert.match((await uninstallTarget('grok', f.options)).text, /kept.*Grok Build terminal plugin/i)
  await assert.rejects(installTarget('grok', f.options), /Grok Build terminal plugin/)
  assert.equal(await fs.readFile(path.join(custom, 'plugin.json'), 'utf8'), 'my Grok plugin')
  assert.deepEqual(f.calls, [])
})

test('an entry whose Node or package moved with a version manager is still migrated', async t => {
  const f = await fixture(t, { desktop: true })
  const old = path.join(f.root, 'old')
  await writeJson(path.join(f.cursor, 'mcp.json'), { mcpServers: { [NAME]: { ...f.registration, command: path.join(old, 'bin', 'node') } } })
  await writeJson(path.join(f.agy, 'mcp_config.json'), { mcpServers: { [NAME]: { command: path.join(old, 'bin', 'node'), args: [path.join(old, 'lib', 'bin', 'design-studio.js'), 'mcp'] } } })
  await installTarget('cursor', f.options)
  await installTarget('antigravity', f.options)
  assert.deepEqual(await json(path.join(f.cursor, 'mcp.json')), { mcpServers: {} })
  assert.deepEqual(await json(path.join(f.agy, 'mcp_config.json')), {})
})

test('a Grok upgrade which registered a broken copy is put back whole', async t => {
  const f = await fixture(t, { terminal: true })
  await installTarget('grok', f.options)
  await fs.writeFile(f.binPath, '// v2')
  let fail = true
  const exec = async (command, args, options) => {
    const answer = await f.options.deps.exec(command, args, options)
    if (isInstall(args) && fail) {
      fail = false
      await fs.rm(path.join(f.link, 'bin'), { recursive: true })
      throw new Error('copy cut short')
    }
    return answer
  }
  await assert.rejects(installTarget('grok', { ...f.options, deps: { ...f.options.deps, exec } }), /copy cut short/)
  for (const dest of [f.stage, f.link]) assert.equal(await fs.readFile(path.join(dest, 'bin', 'design-studio.js'), 'utf8'), '// v1\n')
})

test('a first Grok install cut short leaves nothing registered and can be repeated', async t => {
  const f = await fixture(t, { terminal: true })
  let fail = true
  const exec = async (command, args, options) => {
    const answer = await f.options.deps.exec(command, args, options)
    if (isInstall(args) && fail) {
      fail = false
      await fs.rm(path.join(f.link, 'bin'), { recursive: true })
      throw new Error('copy cut short')
    }
    return answer
  }
  const options = { ...f.options, deps: { ...f.options.deps, exec } }
  await assert.rejects(installTarget('grok', options), /copy cut short/)
  await missing(f.link)
  await installTarget('grok', options)
  assert.equal(await fs.readFile(path.join(f.link, 'bin', 'design-studio.js'), 'utf8'), '// v1\n')
})

test('OpenCode uninstall recognizes its entry after Node moved, and keeps a custom command', async t => {
  const f = await fixture(t)
  const config = path.join(f.xdg, 'opencode', 'opencode.json')
  await installTarget('opencode', f.options)
  const value = await json(config)
  value.mcp.servers[NAME].command[0] = path.join(f.root, 'old', 'bin', 'node')
  await writeJson(config, value)
  assert.doesNotMatch((await uninstallTarget('opencode', f.options)).text, /kept/i)
  assert.equal((await json(config)).mcp, undefined)
  await installTarget('opencode', f.options)
  const custom = await json(config)
  custom.mcp.servers[NAME].command[0] = 'my-node'
  await writeJson(config, custom)
  assert.match((await uninstallTarget('opencode', f.options)).text, /kept/i)
  assert.equal((await json(config)).mcp.servers[NAME].command[0], 'my-node')
})

test('Grok keeps a managed stage and its registration when the user edits the live plugin', async t => {
  const f = await fixture(t, { terminal: true })
  await installTarget('grok', f.options)
  await fs.appendFile(path.join(f.link, 'bin', 'design-studio.js'), '// mine')
  assert.match((await uninstallTarget('grok', f.options)).text, /kept.*changes/i)
  assert.match(await fs.readFile(path.join(f.link, 'bin', 'design-studio.js'), 'utf8'), /mine/)
  assert.equal(f.calls.length, 1)
})

test('a failed Grok upgrade reinstalls the previous terminal copy and restores the desktop copy', async t => {
  const f = await fixture(t, { terminal: true, desktop: true })
  await installTarget('grok', f.options)
  await fs.writeFile(f.binPath, '// v2')
  let fail = true
  const exec = async (command, args, options) => {
    if (isInstall(args) && fail) {
      fail = false
      throw new Error('Grok installer interrupted')
    }
    return f.options.deps.exec(command, args, options)
  }
  await assert.rejects(installTarget('grok', { ...f.options, deps: { ...f.options.deps, exec } }), /Grok installer interrupted/)
  for (const dest of [f.stage, f.link, f.cursorPlugin]) {
    assert.equal(await fs.readFile(path.join(dest, 'bin', 'design-studio.js'), 'utf8'), '// v1\n')
  }
  assert.deepEqual(f.calls.map(args => args[1]), ['install', 'uninstall', 'install'])
})

test('Grok user scope uses the Windows .cmd launcher with quoted paths', async t => {
  const f = await fixture(t)
  const shellPath = 'C:\\Fake Bin'
  const io = { ...fs, async stat(file) {
    if (file === path.win32.join(shellPath, 'grok.cmd')) return { isFile: () => true }
    return fs.stat(file)
  } }
  const { HOME, GROK_HOME, XDG_CONFIG_HOME } = f.options.env
  const opts = { ...f.options, env: { HOME, GROK_HOME, XDG_CONFIG_HOME, Path: shellPath }, deps: { ...f.options.deps, fs: io, platform: 'win32' } }
  await installTarget('grok', opts)
  await uninstallTarget('grok', opts)
  assert.deepEqual(f.calls.map(args => args[1]), ['install', 'uninstall'])
})

test('a failed copy leaves the previous native plugin in place', async t => {
  const f = await fixture(t, { desktop: true })
  await installTarget('cursor', f.options)
  await fs.writeFile(f.binPath, '// v2')
  const io = { ...fs, async cp(from, to, opts) {
    await fs.cp(from, to, opts)
    throw new Error('copy interrupted')
  } }
  await assert.rejects(installTarget('cursor', { ...f.options, deps: { ...f.options.deps, fs: io } }), /copy interrupted/)
  assert.equal(await fs.readFile(path.join(f.cursorPlugin, 'bin', 'design-studio.js'), 'utf8'), '// v1\n')
  assert.deepEqual(await fs.readdir(path.dirname(f.cursorPlugin)), [NAME])
})

test('native plugin installation and removal never follow a symlink at the destination', async t => {
  const f = await fixture(t, { desktop: true })
  const external = path.join(f.root, 'external')
  await write(path.join(external, 'keep.txt'), 'untouched')
  await fs.mkdir(path.dirname(f.cursorPlugin), { recursive: true })
  await fs.symlink(external, f.cursorPlugin, 'junction')
  await assert.rejects(installTarget('cursor', f.options), /plugin from another installer/)
  assert.match((await uninstallTarget('cursor', f.options)).text, /kept.*plugin/i)
  assert.equal((await fs.lstat(f.cursorPlugin)).isSymbolicLink(), true)
  assert.deepEqual(await fs.readdir(external), ['keep.txt'])
})

test('a failed legacy MCP edit restores the previous plugin and managed skill', async t => {
  const f = await fixture(t)
  await installTarget('antigravity', f.options)
  const config = path.join(f.agy, 'mcp_config.json')
  const skill = path.join(f.agy, 'skills', 'ui-design')
  const old = { mcpServers: { [NAME]: f.registration } }
  await writeJson(config, old)
  await seedLegacySkill(skill)
  await fs.writeFile(f.binPath, '// v2')
  const io = { ...fs, async rename(from, to) {
    if (to === config) throw new Error('MCP edit interrupted')
    return fs.rename(from, to)
  } }
  await assert.rejects(installTarget('antigravity', { ...f.options, deps: { ...f.options.deps, fs: io } }), /MCP edit interrupted/)
  assert.equal(await fs.readFile(path.join(f.agyPlugin, 'bin', 'design-studio.js'), 'utf8'), '// v1\n')
  assert.deepEqual(await json(config), old)
  assert.equal(await fs.readFile(path.join(skill, 'SKILL.md'), 'utf8'), 'Previously installed skill\n')
})

test('OpenCode user scope adds, upgrades, and removes a managed skill independently of project scope', async t => {
  const f = await fixture(t)
  const config = path.join(f.xdg, 'opencode', 'opencode.json')
  const skill = path.join(f.xdg, 'opencode', 'skills', 'ui-design')
  const skillFile = path.join(skill, 'SKILL.md')
  await installTarget('opencode', f.options)
  assert.equal((await json(config)).mcp.servers[NAME].command[0], f.nodePath)
  assert.match(await fs.readFile(skillFile, 'utf8'), /Skill v1/)
  const inode = (await fs.stat(skill)).ino
  await installTarget('opencode', f.options)
  assert.equal((await fs.stat(skill)).ino, inode)
  await fs.writeFile(path.join(f.skillSource, 'SKILL.md'), 'Skill v2')
  await installTarget('opencode', f.options)
  assert.match(await fs.readFile(skillFile, 'utf8'), /Skill v2/)
  const project = { ...f.options, scope: 'project' }
  await installTarget('opencode', project)
  await missing(path.join(f.cwd, 'skills'))
  await fs.appendFile(skillFile, '\nMy changes')
  assert.match((await uninstallTarget('opencode', f.options)).text, /kept.*skill/i)
  assert.match(await fs.readFile(skillFile, 'utf8'), /My changes/)
  assert.deepEqual(await json(config), {})
  await seedLegacySkill(skill)
  const edited = { mcp: { servers: { [NAME]: { type: 'local', command: [f.nodePath, f.binPath, 'mcp'], enabled: false } } } }
  await writeJson(config, edited)
  assert.match((await uninstallTarget('opencode', f.options)).text, /kept.*MCP/i)
  assert.deepEqual(await json(config), edited)
  await missing(skill)
})

test('new host dry runs show their native actions without writes or host commands', async t => {
  const f = await fixture(t, { terminal: true, desktop: true })
  const options = { ...f.options, dryRun: true }
  const writes = ['cp', 'mkdir', 'mkdtemp', 'writeFile', 'rename', 'rm', 'unlink', 'chmod', 'symlink']
  options.deps = { ...options.deps, fs: { ...fs, ...Object.fromEntries(writes.map(method => [method, async () => assert.fail(method)])) } }
  assert.match((await installTarget('grok', options)).text, /grok.*plugin.*install.*--trust[\s\S]*cursor[\s\S]*MCP/i)
  assert.match((await uninstallTarget('grok', options)).text, /grok.*plugin.*uninstall.*--confirm/i)
  assert.match((await installTarget('cursor', options)).text, /plugins.*design-studio.*[\s\S]*MCP/i)
  assert.match((await installTarget('antigravity', options)).text, /plugins.*design-studio.*[\s\S]*MCP[\s\S]*skill/i)
  assert.match((await installTarget('opencode', options)).text, /opencode.*[\s\S]*skill/i)
  await assert.rejects(installTarget('grok', { ...options, withHook: true }), /Claude only/)
  await assert.rejects(installTarget('grok', { ...options, scope: 'project' }), /scope user/)
  assert.deepEqual(await fs.readdir(f.home), ['.cursor'])
  assert.deepEqual(await fs.readdir(f.cursor), [])
  assert.deepEqual(await fs.readdir(f.cwd), [])
  assert.deepEqual(f.calls, [])
})

test('doctor lists native hosts and reports duplicate MCP registrations in each host', async t => {
  const f = await fixture(t, { terminal: true, desktop: true })
  await installTarget('grok', f.options)
  await installTarget('antigravity', f.options)
  await installTarget('opencode', f.options)
  const inspect = async () => (await runDoctor(f.options)).checks.find(check => check.name === 'Host registrations')
  const ready = await inspect()
  assert.equal(ready.ok, true)
  assert.match(ready.detail, /Grok Build terminal/)
  assert.match(ready.detail, /Grok Build desktop/)
  assert.match(ready.detail, /Antigravity plugin/)
  assert.match(ready.detail, /OpenCode MCP/)
  // Grok 终端版见到同名插件就跳过 Claude 那份，两边都装是正常用法
  await writeJson(path.join(f.home, '.claude.json'), { mcpServers: { [NAME]: { command: 'node' } } })
  assert.equal((await inspect()).ok, true)
  await writeJson(path.join(f.cursor, 'mcp.json'), { mcpServers: { [NAME]: { command: 'custom' } } })
  await writeJson(path.join(f.agy, 'mcp_config.json'), { mcpServers: { [NAME]: { command: 'custom' } } })
  await write(path.join(path.dirname(f.grok), 'config.toml'), '[mcp_servers.design-studio]\ncommand = "custom"\n')
  const duplicate = await inspect()
  assert.equal(duplicate.ok, false)
  for (const host of ['Grok Build terminal', 'Grok Build desktop', 'Antigravity']) {
    assert.match(duplicate.detail, new RegExp(host + ' has both the plugin and.*MCP'))
  }
})
