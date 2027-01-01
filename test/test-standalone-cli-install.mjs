import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { runCli } from '../lib/standalone/cli.js'
import { installTarget, runDoctor, uninstallTarget } from '../lib/standalone/install.js'
import { runMcpStdio } from '../lib/standalone/mcp.js'
import { STANDALONE_TOOLS } from '../lib/standalone/policy.js'
import { resolveStudioPaths } from '../lib/paths.js'

const canvas = 'http://127.0.0.1:5190/session/s1'
const image = { data: Buffer.from('image payload').toString('base64'), mimeType: 'image/png' }
const paths = { rootDir: '/private/studio-test' }
const version = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8')).version
const session = { sessionId: 's1', workspaceRoot: '/project', consoleOrigin: 'http://127.0.0.1:5190', url: canvas }
const toolList = [...STANDALONE_TOOLS, 'submit_design'].map(name => ({ name, description: name, inputSchema: { type: 'object' } }))
const collector = () => ({ chunks: [], write(chunk) { this.chunks.push(String(chunk)) }, get text() { return this.chunks.join('') } })

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'design-studio-cli-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

function mcpHarness(t, connect) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = collector()
  const lines = createInterface({ input: stdout })
  const replies = lines[Symbol.asyncIterator]()
  const messages = []
  lines.on('line', line => messages.push(JSON.parse(line)))
  const server = runMcpStdio({ workspace: '/project', sessionId: 's1', label: 'Project', paths, connect, stdin, stdout, stderr })
  t.after(() => { server.stop(); stdin.destroy(); stdout.end(); lines.close() })
  const send = (method, id, params) => stdin.write(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n')
  const next = async () => JSON.parse((await replies.next()).value)
  return { stdin, server, messages, stderr, send, next }
}

test('MCP starts lazily, filters tools, returns images and forwards cancel without shutting down the daemon', { timeout: 5_000 }, async t => {
  const calls = []
  let onAbort
  let onToolCall
  let onClose
  const aborted = new Promise(resolve => { onAbort = resolve })
  const entered = new Promise(resolve => { onToolCall = resolve })
  const closed = new Promise(resolve => { onClose = resolve })
  let connectCount = 0
  const harness = mcpHarness(t, async options => {
    connectCount++
    assert.deepEqual(options, { paths, autoStart: true })
    return {
      async call(method, params, opts) {
        calls.push([method, params, opts])
        if (method === 'session.open') return session
        if (method === 'tool.list') return { tools: toolList }
        assert.ok(opts.signal instanceof AbortSignal)
        if (params.args.wait) {
          onToolCall()
          await once(opts.signal, 'abort')
          onAbort(opts.signal.reason)
        }
        if (params.name === 'preview_page') return { text: 'Preview', structuredContent: { canvasUrl: canvas } }
        return { text: 'Screenshot', images: [image], structuredContent: { count: 1 } }
      },
      close: onClose,
    }
  })
  harness.send('initialize', 1, { protocolVersion: '2025-11-25' })
  const init = await harness.next()
  assert.match(init.result.instructions, /standalone app window/)
  assert.match(init.result.instructions, /wait_for_feedback.*ack_feedback/)
  assert.equal(connectCount, 0)
  harness.send('tools/list', 2)
  harness.send('tools/list', 3)
  for (let index = 0; index < 2; index++) {
    const list = await harness.next()
    assert.deepEqual(list.result.tools.map(tool => tool.name), [...STANDALONE_TOOLS])
  }
  assert.equal(connectCount, 1)
  assert.deepEqual(calls[0], ['session.open', { workspace: path.resolve('/project'), sessionId: 's1', label: 'Project' }, undefined])
  harness.send('tools/call', 4, { name: 'look_design', arguments: { at: 'full' } })
  const result = await harness.next()
  assert.deepEqual(result.result, { content: [{ type: 'text', text: 'Screenshot' }, { type: 'image', ...image }], structuredContent: { count: 1 } })
  assert.deepEqual(calls.at(-1)[1], { sessionId: 's1', name: 'look_design', args: { at: 'full' }, owner: 'mcp' })
  harness.send('tools/call', 5, { name: 'preview_page', arguments: { target: './index.html' } })
  assert.equal((await harness.next()).result.structuredContent.canvasUrl, canvas)
  harness.send('tools/call', 6, { name: 'submit_design' })
  assert.equal((await harness.next()).result.isError, true)
  assert.equal(calls.some(([, params]) => params.name === 'submit_design'), false)
  harness.send('tools/call', 7, { name: 'wait_for_feedback', arguments: { wait: true } })
  await entered
  harness.send('notifications/cancelled', undefined, { requestId: 7, reason: 'user stopped waiting' })
  assert.equal(await aborted, 'user stopped waiting')
  harness.send('ping', 8)
  assert.equal((await harness.next()).id, 8)
  harness.stdin.end()
  await closed
  assert.equal(calls.some(([method]) => method === 'shutdown'), false)
  assert.ok(harness.messages.every(msg => msg.jsonrpc === '2.0'))
  assert.equal(harness.stderr.text, '')
})

test('MCP explains an offline first list request and retries opening the session on the next request', { timeout: 5_000 }, async t => {
  let attempts = 0
  const harness = mcpHarness(t, async () => {
    if (++attempts === 1) throw new Error('socket refused')
    return { call: async method => method === 'session.open' ? session : { tools: toolList }, close() {} }
  })
  harness.send('tools/list', 1)
  assert.match((await harness.next()).error.message, /daemon unavailable.*socket refused.*doctor/i)
  harness.send('tools/list', 2)
  assert.equal((await harness.next()).result.tools.length, STANDALONE_TOOLS.size)
})

test('MCP reconnects to the same session after an IPC disconnect', { timeout: 5_000 }, async t => {
  let attempts = 0
  const harness = mcpHarness(t, async () => {
    const attempt = ++attempts
    return {
      async call(method, params) {
        if (method === 'session.open') {
          assert.equal(params.sessionId, 's1')
          return session
        }
        if (attempt === 1) throw Object.assign(new Error('connection closed'), { code: 'ECONNRESET', ipcTransport: true })
        return { tools: toolList }
      },
      close() {},
    }
  })
  harness.send('tools/list', 1)
  assert.equal((await harness.next()).result.tools.length, STANDALONE_TOOLS.size)
  harness.send('tools/list', 2)
  assert.equal((await harness.next()).result.tools.length, STANDALONE_TOOLS.size)
  assert.equal(attempts, 2)
})

test('MCP reopens the bound session once when a request never reached the daemon', { timeout: 5_000 }, async t => {
  for (const fault of [
    { code: 'ENOENT', syscall: 'connect' }, { code: 'EPIPE', syscall: 'write' },
    { code: 'ECONNRESET', syscall: 'write' }, { code: 'ECONNRESET', sent: false },
    { replaced: true }, { code: 'ENOENT', syscall: 'connect', opening: true },
  ]) {
    let attempts = 0, delivered = 0
    const harness = mcpHarness(t, async options => {
      assert.equal(options.autoStart, true)
      const attempt = ++attempts
      return {
        isCurrent: () => !fault.replaced || attempt > 1,
        async call(method, params) {
          assert.equal(params.sessionId, session.sessionId)
          if (attempt === 1 && !fault.replaced && (fault.opening ? method === 'session.open' : method === 'tool.call')) {
            throw Object.assign(Error('socket gone'), { ipcTransport: true, ...fault })
          }
          if (method === 'session.open') return session
          delivered++
          return { text: 'started', structuredContent: { id: 'task' } }
        },
        close() {},
      }
    })
    harness.send('tools/call', 1, { name: 'begin_design_task', arguments: {} })
    assert.equal((await harness.next()).result.structuredContent.id, 'task')
    assert.equal(attempts, 2)
    assert.equal(delivered, 1)
  }
})

test('MCP limits retries and never replays a possibly delivered tool after disconnect', { timeout: 5_000 }, async t => {
  for (const [fault, expected] of [
    [{ code: 'EPIPE', syscall: 'write' }, 2],
    [{ code: 'EPIPE', syscall: 'write', sent: true }, 1],
    [{ code: 'ECONNRESET', syscall: 'read' }, 1],
    [{ code: 'ECONNRESET' }, 1],
  ]) {
    let calls = 0
    const harness = mcpHarness(t, async () => ({
      async call(method) {
        if (method === 'session.open') return session
        calls++
        throw Object.assign(Error('socket gone'), { ipcTransport: true, ...fault })
      },
      close() {},
    }))
    harness.send('tools/call', 1, { name: 'begin_design_task' })
    assert.equal((await harness.next()).result.isError, true)
    assert.equal(calls, expected)
  }
})

test('MCP keeps its IPC binding after a project ENOENT or an upstream reset', { timeout: 5_000 }, async t => {
  let opens = 0
  const harness = mcpHarness(t, async () => ({
    async call(method, params) {
      if (method === 'session.open') { opens++; return session }
      if (method === 'tool.call') throw Object.assign(Error('project error'), { code: params.args.code })
      return { tools: toolList }
    },
    close() {},
  }))
  for (const code of ['ENOENT', 'ECONNRESET']) {
    harness.send('tools/call', code, { name: 'look_design', arguments: { code } })
    assert.equal((await harness.next()).result.isError, true)
  }
  harness.send('tools/list', 3)
  assert.equal((await harness.next()).result.tools.length, STANDALONE_TOOLS.size)
  assert.equal(opens, 1)
})

test('a failed multiplexed IPC write does not replay other in-flight mutations', { timeout: 5000 }, async t => {
  const pending = []
  let attempts = 0
  const harness = mcpHarness(t, async () => {
    attempts++
    return {
      async call(method) {
        if (method === 'session.open') return session
        return new Promise((_, reject) => {
          pending.push(reject)
          if (pending.length === 2) {
            const lost = Object.assign(Error('socket gone'), { code: 'EPIPE', syscall: 'write', ipcTransport: true })
            for (const fail of pending) fail(lost)
          }
        })
      },
      close() {},
    }
  })
  for (const id of [1, 2]) harness.send('tools/call', id, { name: 'begin_design_task' })
  for (let i = 0; i < 2; i++) assert.equal((await harness.next()).result.isError, true)
  assert.equal(attempts, 1)
})

function cliHarness({ sessions = [session], toolResult, ...injected } = {}) {
  const calls = []
  const browser = []
  const connects = []
  const stdout = collector()
  const stderr = collector()
  let closed = 0
  const deps = {
    cwd: '/project', env: { HOME: '/private/cli-home' }, paths, stdout, stderr,
    async openBrowser(url) { browser.push(url) },
    async connect(options) {
      connects.push(options)
      return {
        async call(method, params, opts) {
          calls.push([method, params, opts])
          if (method === 'session.list') return { sessions }
          if (method === 'session.open') return { ...session, sessionId: params.sessionId ?? 's1' }
          if (method === 'shutdown') return { ok: true }
          return toolResult ?? { text: `Result from ${params.name}`, images: [] }
        },
        close() { closed++ },
      }
    },
    ...injected,
  }
  return { run: argv => runCli(argv, deps), calls, connects, stdout, stderr, browser, get closed() { return closed } }
}

test('CLI prints the workspace canvas and opens it unless --no-open is passed', async () => {
  const first = cliHarness()
  const expectedWorkspace = path.resolve('/project', '../example')
  assert.equal(await first.run(['ui', '--workspace', '../example', '--no-open', '--json']), 0)
  assert.deepEqual(first.calls.map(([method, params]) => [method, params]), [
    ['session.list', { workspace: expectedWorkspace }], ['session.open', { workspace: expectedWorkspace, sessionId: 's1' }],
  ])
  assert.equal(JSON.parse(first.stdout.text).url, canvas)
  assert.deepEqual(first.browser, [])
  const second = cliHarness()
  assert.equal(await second.run(['open', 'http://localhost:5173']), 0)
  assert.deepEqual(second.calls.at(-1)[1].args, { target: 'http://localhost:5173' })
  assert.match(second.stdout.text, /Result from preview_page[\s\S]*5190\/session\/s1/)
  assert.deepEqual(second.browser, [canvas])
  assert.equal(second.closed, 1)
})

test('CLI dispatches each tool with parsed arguments and keeps tool selection within the allowlist', async () => {
  const cases = [
    [['open', './design', '--no-open'], 'preview_page', { target: './design' }],
    [['check', '--screens', 'a,b', '--dark', '--sizes', '390x844', '1280x800'], 'check_design', { screens: ['a', 'b'], dark: true, sizes: ['390x844', '1280x800'] }],
    [['context'], 'studio_context', {}],
    [['changes', '--from', '4', '--limit', '8', '--target-key', 'home'], 'read_design_changes', { from: 4, limit: 8, targetKey: 'home' }],
    [['feedback'], 'wait_for_feedback', { immediate: true }],
    [['feedback', '--wait', '--timeout', '1500', '--limit', '3'], 'wait_for_feedback', { timeoutMs: 1500, limit: 3 }, { timeoutMs: 6500 }],
    [['ack', 'a1', 'a2', '--lease', 'L', '--receipt', 'R', '--pending'], 'ack_feedback', { ids: ['a1', 'a2'], leaseId: 'L', changeReceipt: 'R', allowPending: true }],
    [['ack', '--lease', 'L'], 'ack_feedback', { leaseId: 'L' }],
    [['begin', '--label', 'Rework the sidebar'], 'begin_design_task', { label: 'Rework the sidebar' }],
    [['finish', '--task', 't1', '--status', 'aborted'], 'finish_design_task', { taskId: 't1', status: 'aborted' }],
    [['finish', '--task=t2'], 'finish_design_task', { taskId: 't2', status: 'done' }],
    [['call', 'check_design', '--json', '{"dark":true}'], 'check_design', { dark: true }],
    [['--json', 'call', 'studio_context'], 'studio_context', {}],
  ]
  for (const [argv, name, args, opts] of cases) {
    const cli = cliHarness()
    assert.equal(await cli.run(argv), 0, cli.stderr.text)
    assert.deepEqual(cli.calls.at(-1), ['tool.call', { sessionId: 's1', owner: 'cli', name, args }, opts])
    assert.equal(cli.closed, 1)
  }
  for (const argv of [['call', 'submit_design'], ['call', 'constructor'], ['call', 'studio_context', '--json=[]'],
    ['finish'], ['finish', '--task', 't1', '--status', 'bad'], ['changes', '--limit', '1.25'], ['context', '--unknown']]) {
    const cli = cliHarness()
    assert.equal(await cli.run(argv), 1)
    assert.equal(cli.connects.length, 0)
    assert.match(cli.stderr.text, /design-studio:/)
  }
})

test('CLI look saves images and emits a path, MIME type and byte count without base64', async t => {
  const dir = await tempDir(t)
  const cli = cliHarness({ toolResult: { text: 'Screenshot', images: [image] } })
  assert.equal(await cli.run(['look', '--screens', 'a,b', '--full', '--dark', '--output-dir', dir, '--json']), 0)
  assert.deepEqual(cli.calls.at(-1)[1].args, { screens: ['a', 'b'], at: 'full', dark: true })
  const output = JSON.parse(cli.stdout.text)
  assert.deepEqual(output.images, [{ path: path.join(dir, 'shot-1.png'), mimeType: 'image/png', bytes: 13 }])
  assert.equal(await fs.readFile(output.images[0].path, 'utf8'), 'image payload')
  assert.ok(!cli.stdout.text.includes(image.data))
  const defaultDir = cliHarness({ toolResult: { text: 'Screenshot', images: [image] } })
  assert.equal(await defaultDir.run(['look', '--json']), 0)
  const defaultFile = JSON.parse(defaultDir.stdout.text).images[0].path
  t.after(() => fs.rm(path.dirname(defaultFile), { recursive: true, force: true }))
  assert.equal(await fs.readFile(defaultFile, 'utf8'), 'image payload')
})

test('CLI look appends to the same output directory even for concurrent runs', async t => {
  const dir = await tempDir(t)
  await fs.writeFile(path.join(dir, 'shot-1.png'), 'original')
  const runs = Array.from({ length: 2 }, () => cliHarness({ toolResult: { text: 'shots', images: [image, image] } }))
  const files = await Promise.all(runs.map(async cli => {
    assert.equal(await cli.run(['look', '--output-dir', dir, '--json']), 0, cli.stderr.text)
    return JSON.parse(cli.stdout.text).images.map(i => i.path)
  }))
  assert.equal(new Set(files.flat()).size, 4)
  for (const [first, second] of files) assert.ok(first < second)
  for (const file of files.flat()) assert.equal(await fs.readFile(file, 'utf8'), 'image payload')
  assert.equal(await fs.readFile(path.join(dir, 'shot-1.png'), 'utf8'), 'original')
})

test('CLI does not guess between sessions and stop does not start a daemon', async () => {
  const sessions = [session, { ...session, sessionId: 's2', label: 'Another canvas' }]
  for (const args of [['sessions', '--json'], ['context', '--json']]) {
    const cli = cliHarness({ sessions })
    assert.equal(await cli.run(args), 1)
    const result = JSON.parse(cli.stdout.text)
    assert.deepEqual(result.sessions, sessions)
    assert.match(result.hint, /--session <id>/)
    assert.equal(cli.calls.length, 1)
  }
  const selected = cliHarness({ sessions })
  assert.equal(await selected.run(['--session', 's2', 'context']), 0)
  assert.equal(selected.calls.at(-1)[1].sessionId, 's2')
  const unknown = cliHarness({ sessions })
  assert.equal(await unknown.run(['context', '--session', 'typo']), 1)
  assert.equal(unknown.calls.length, 1)
  const stop = cliHarness()
  assert.equal(await stop.run(['stop']), 0)
  assert.deepEqual(stop.calls, [['shutdown', {}, undefined]])
  assert.deepEqual(stop.connects, [{ paths, autoStart: false }])
  assert.equal(stop.closed, 1)
})

test('CLI entry handles help, version and stdio without opening a daemon', async () => {
  const exec = promisify(execFile)
  const bin = fileURLToPath(new URL('../bin/design-studio.js', import.meta.url))
  const { stdout, stderr } = await exec(process.execPath, [bin, '--version'])
  assert.equal(stdout.trim(), version)
  assert.equal(stderr, '')
  const exit = cliHarness()
  assert.equal(await exit.run(['--help']), 0)
  assert.match(exit.stdout.text, /install <claude\|codex\|grok\|cursor\|opencode\|vscode\|windsurf\|antigravity\|generic>/)
  assert.match(exit.stdout.text, /uninstall <claude\|codex\|grok\|cursor\|opencode\|vscode\|windsurf\|antigravity>/)
  assert.equal(exit.connects.length, 0)
  const stdin = new PassThrough()
  const cli = cliHarness({ stdin })
  assert.equal(await cli.run(['mcp']), 0)
  stdin.end('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n')
  await once(stdin, 'end')
  assert.deepEqual(JSON.parse(cli.stdout.text).result.serverInfo, { name: 'design-studio', version })
  assert.equal(cli.connects.length, 0)
})

const writeJson = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n')
}
const json = async file => JSON.parse(await fs.readFile(file, 'utf8'))

async function installHarness(t) {
  const dir = await tempDir(t)
  const home = path.join(dir, 'home')
  const cwd = path.join(dir, 'workspace')
  const env = { HOME: home, CODEX_HOME: path.join(home, '.codex') }
  await Promise.all([fs.mkdir(home), fs.mkdir(cwd)])
  const calls = []
  const registration = { command: path.join(dir, 'local node'), args: [path.join(dir, 'installed bin', 'design-studio.js'), 'mcp'] }
  const claudeFile = path.join(home, '.claude.json')
  const codexFile = path.join(env.CODEX_HOME, 'config.toml')
  const tomlBlock = `[mcp_servers.design-studio]\ncommand = ${JSON.stringify(registration.command)}\nargs = ${JSON.stringify(registration.args)}\n`
  const read = async file => fs.readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  async function exec(command, args, { cwd: at, env: commandEnv }) {
    calls.push([command, args])
    if (args[0] === '--version') return { stdout: `${command} mock v1` }
    assert.equal(args[0], 'mcp')
    if (command === 'claude') {
      const file = args[args.indexOf('--scope') + 1] === 'project' ? path.join(at, '.mcp.json') : claudeFile
      const value = JSON.parse(await read(file) || '{}')
      value.mcpServers ??= {}
      if (args[1] === 'add') {
        assert.equal(args[args.indexOf('--transport') + 1], 'stdio')
        assert.deepEqual(args.slice(args.indexOf('--') + 1), [registration.command, ...registration.args])
        value.mcpServers['design-studio'] = { type: 'stdio', ...registration }
      } else delete value.mcpServers['design-studio']
      await writeJson(file, value)
      return { stdout: '' }
    }
    const file = path.join(commandEnv.CODEX_HOME, 'config.toml')
    let content = await read(file)
    if (args[1] === 'get') {
      if (!content.includes(tomlBlock)) throw Object.assign(new Error('missing'), { stderr: "Error: No MCP server named 'design-studio' found." })
      return { stdout: JSON.stringify({ transport: { type: 'stdio', ...registration } }) }
    }
    if (args[1] === 'add') {
      assert.deepEqual(args.slice(args.indexOf('--') + 1), [registration.command, ...registration.args])
      content += tomlBlock
    } else content = content.replace(tomlBlock, '')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content)
    return { stdout: '' }
  }
  return { dir, home, cwd, env, calls, registration, claudeFile, codexFile,
    options: { cwd, env, home, deps: { exec, tmpDir: dir, nodePath: registration.command, binPath: registration.args[0] } } }
}

test('install/uninstall dry runs for all hosts and generic config make no filesystem or command changes', async t => {
  const { options, cwd, home, calls, registration } = await installHarness(t)
  for (const target of ['claude', 'codex', 'cursor', 'opencode', 'vscode', 'windsurf', 'antigravity', 'generic']) {
    const opts = { ...options, dryRun: true, ...(target === 'cursor' && { scope: 'project' }) }
    const result = await installTarget(target, opts)
    if (target === 'generic') {
      assert.deepEqual(result.config.mcpServers['design-studio'], registration)
      assert.deepEqual(result.openCodeConfig.mcp.servers['design-studio'].command, [registration.command, ...registration.args])
      assert.match(result.text, /CLI quick start/)
    } else {
      assert.match(result.text, /Dry run/)
      assert.match((await uninstallTarget(target, opts)).text, /Dry run/)
      if (['opencode', 'vscode', 'windsurf'].includes(target)) {
        assert.equal(result.command, undefined)
        assert.match(result.plan[0], /^Merge design-studio in /)
      }
    }
  }
  assert.deepEqual(await fs.readdir(home), [])
  assert.deepEqual(await fs.readdir(cwd), [])
  assert.deepEqual(calls, [])
  await assert.rejects(() => uninstallTarget('generic', options), /Unsupported/)
  const cli = cliHarness({ cwd, env: options.env, installDeps: options.deps })
  assert.equal(await cli.run(['install', 'claude', '--dry-run', '--scope', 'project', '--with-hook', '--json']), 0)
  assert.equal(JSON.parse(cli.stdout.text).scope, 'project')
  const remove = cliHarness({ cwd, env: options.env, installDeps: options.deps })
  assert.equal(await remove.run(['uninstall', 'claude', '--dry-run']), 0)
  assert.match(remove.stdout.text, /mcp.*remove/)
})

test('Claude install is idempotent, preserves existing settings, installs an Agent Skill and removes its hook', async t => {
  const { options, home, claudeFile, registration, calls } = await installHarness(t)
  const settingsFile = path.join(home, '.claude', 'settings.json')
  const skill = path.join(home, '.claude', 'skills', 'ui-design')
  const userHook = { hooks: [{ type: 'command', command: 'existing-check' }] }
  const initialSettings = { permissions: { allow: ['Read'] }, hooks: { UserPromptSubmit: [userHook], SessionStart: [userHook] } }
  const initialMcp = { theme: 'dark', mcpServers: { other: { type: 'stdio', command: 'other' } } }
  await writeJson(settingsFile, initialSettings)
  await writeJson(claudeFile, initialMcp)
  for (let index = 0; index < 2; index++) await installTarget('claude', { ...options, withHook: true })
  assert.equal(calls.filter(([, args]) => args[1] === 'add').length, 1)
  const installed = await json(settingsFile)
  assert.deepEqual(installed.hooks.UserPromptSubmit[0], userHook)
  assert.deepEqual(installed.hooks.SessionStart, [userHook])
  const reminder = installed.hooks.UserPromptSubmit[1].hooks[0]
  assert.equal(reminder.command, registration.command)
  assert.equal(reminder.args[1], 'feedback-reminder')
  const hook = cliHarness({ feedbackStatus: async () => [{ pending: 1 }] })
  assert.equal(await hook.run(reminder.args.slice(1)), 0)
  assert.match(hook.stdout.text, /unread canvas feedback/)
  assert.deepEqual(hook.connects, [{ paths, autoStart: false }])
  assert.match(await fs.readFile(path.join(skill, 'SKILL.md'), 'utf8'), /^---\nname: ui-design\n[\s\S]*references\/standalone-host.md/)
  assert.ok((await fs.stat(path.join(skill, 'references', 'standalone-host.md'))).isFile())
  await uninstallTarget('claude', options)
  await uninstallTarget('claude', options)
  assert.deepEqual(await json(settingsFile), initialSettings)
  assert.deepEqual(await json(claudeFile), initialMcp)
  await assert.rejects(() => fs.lstat(skill), { code: 'ENOENT' })
})

test('Claude project scope and Codex user/project use their own configuration and remove only managed entries', async t => {
  const { options, cwd, home, claudeFile, codexFile } = await installHarness(t)
  await installTarget('claude', { ...options, scope: 'project', withHook: true })
  assert.ok((await json(path.join(cwd, '.mcp.json'))).mcpServers['design-studio'])
  await assert.rejects(() => fs.stat(claudeFile), { code: 'ENOENT' })
  await uninstallTarget('claude', { ...options, scope: 'project' })
  await assert.rejects(() => fs.stat(path.join(cwd, '.claude', 'settings.json')), { code: 'ENOENT' })
  const userText = '# user\n[mcp_servers.other]\ncommand = "tool"\n'
  const projectText = '# project\n[mcp_servers.another]\ncommand = "other-tool"\n'
  const projectConfig = path.join(cwd, '.codex', 'config.toml')
  await fs.mkdir(path.dirname(codexFile), { recursive: true })
  await fs.mkdir(path.dirname(projectConfig), { recursive: true })
  await fs.writeFile(codexFile, userText)
  await fs.writeFile(projectConfig, projectText)
  for (const scope of ['user', 'project']) {
    await installTarget('codex', { ...options, scope })
    await installTarget('codex', { ...options, scope })
    const config = scope === 'user' ? codexFile : projectConfig
    const skill = scope === 'user' ? path.join(home, '.codex', 'skills') : path.join(cwd, '.agents', 'skills')
    assert.equal((await fs.readFile(config, 'utf8')).match(/mcp_servers\.design-studio/g).length, 1)
    await fs.access(path.join(skill, 'ui-design', 'SKILL.md'))
    await uninstallTarget('codex', { ...options, scope })
    assert.equal(await fs.readFile(config, 'utf8'), scope === 'user' ? userText : projectText)
    await assert.rejects(() => fs.stat(path.join(skill, 'ui-design')), { code: 'ENOENT' })
  }
})

test('Cursor project merge and uninstall preserve other MCP servers', async t => {
  const { options, cwd, calls, registration } = await installHarness(t)
  const base = { userSetting: 42, mcpServers: { other: { command: 'existing', args: ['--option'] } } }
  const config = path.join(cwd, '.cursor', 'mcp.json')
  const opts = { ...options, scope: 'project' }
  await writeJson(config, base)
  await installTarget('cursor', opts)
  await installTarget('cursor', opts)
  assert.deepEqual(await json(config), { ...base, mcpServers: { ...base.mcpServers, 'design-studio': registration } })
  await uninstallTarget('cursor', opts)
  assert.deepEqual(await json(config), base)
  assert.deepEqual(calls, [])
})

test('OpenCode v2 merges and removes its local server in project and user configs', async t => {
  const { options, dir, cwd, home, calls, registration } = await installHarness(t)
  const xdg = path.join(dir, 'xdg')
  const withXdg = { ...options, env: { ...options.env, XDG_CONFIG_HOME: xdg } }
  const cases = [
    [options, path.join(home, '.config', 'opencode', 'opencode.json')],
    [withXdg, path.join(xdg, 'opencode', 'opencode.json')],
    [{ ...withXdg, scope: 'project' }, path.join(cwd, 'opencode.json')],
  ]
  const other = { type: 'remote', url: 'https://example.test/mcp' }
  const base = { theme: 'dark', mcp: { enabled: true, servers: { other } } }
  const server = { type: 'local', command: [registration.command, ...registration.args] }
  for (const [opts, config] of cases) {
    await writeJson(config, base)
    await installTarget('opencode', opts)
    await installTarget('opencode', opts)
    assert.deepEqual(await json(config), { ...base, mcp: { ...base.mcp, servers: { other, 'design-studio': server } } })
    await uninstallTarget('opencode', opts)
    await uninstallTarget('opencode', opts)
    assert.deepEqual(await json(config), base)
  }
  assert.deepEqual(calls, [])
})

test('OpenCode accepts a moved Node binary, preserves options and cleans empty MCP objects', async t => {
  const { options, cwd, home, registration } = await installHarness(t)
  const opts = { ...options, scope: 'project' }
  const config = path.join(cwd, 'opencode.json')
  const command = [path.join(home, 'old', 'node'), ...registration.args]
  const old = { type: 'local', command, enabled: false, environment: { CUSTOM: 'yes' } }
  const original = { theme: 'dark', mcp: { enabled: true, servers: { 'design-studio': old } } }
  await writeJson(config, original)
  await installTarget('opencode', opts)
  assert.deepEqual((await json(config)).mcp.servers['design-studio'], {
    ...old, command: [registration.command, ...registration.args],
  })
  await writeJson(config, original)
  await uninstallTarget('opencode', opts)
  assert.deepEqual(await json(config), { theme: 'dark', mcp: { enabled: true } })
  await writeJson(config, { theme: 'dark' })
  await installTarget('opencode', opts)
  await uninstallTarget('opencode', opts)
  assert.deepEqual(await json(config), { theme: 'dark' })
})

test('OpenCode refuses conflicting registrations and malformed MCP objects without rewriting them', async t => {
  const { options, cwd, registration } = await installHarness(t)
  const opts = { ...options, scope: 'project' }
  const config = path.join(cwd, 'opencode.json')
  const command = [registration.command, ...registration.args]
  const conflicts = [
    { type: 'remote', command },
    { type: 'local', command: [registration.command, 'another.js', 'mcp'] },
    { type: 'local', command: [...command, '--extra'] },
    { type: 'local', command: [registration.command, registration.args[0], 'doctor'] },
    { type: 'local', command: registration.command },
  ]
  const cases = conflicts.map(entry => [{ mcp: { servers: { 'design-studio': entry } } }, /different design-studio/])
  cases.push([{ mcp: [] }, /object at mcp /], [{ mcp: { servers: false } }, /object at mcp\.servers /])
  for (const [value, error] of cases) {
    await writeJson(config, value)
    const original = await fs.readFile(config, 'utf8')
    await assert.rejects(installTarget('opencode', opts), error)
    await assert.rejects(uninstallTarget('opencode', opts), error)
    assert.equal(await fs.readFile(config, 'utf8'), original)
  }
})

test('VS Code resolves user config on macOS, Windows and Linux and preserves other entries', async t => {
  const { options, dir, home, calls, registration } = await installHarness(t)
  const appData = path.join(dir, 'windows settings')
  const xdg = path.join(dir, 'xdg')
  const cases = [
    ['darwin', { APPDATA: appData, XDG_CONFIG_HOME: xdg }, path.join(home, 'Library', 'Application Support')],
    ['win32', { APPDATA: appData }, appData],
    ['win32', { APPDATA: '' }, path.join(home, 'AppData', 'Roaming')],
    ['linux', { XDG_CONFIG_HOME: xdg }, xdg],
    ['linux', { XDG_CONFIG_HOME: '' }, path.join(home, '.config')],
  ]
  const other = { type: 'http', url: 'https://example.test/mcp' }
  const base = { inputs: [{ id: 'key', type: 'promptString', description: 'API key' }], servers: { other } }
  for (const [platform, env, dir] of cases) {
    const config = path.join(dir, 'Code', 'User', 'mcp.json')
    const opts = { ...options, env: { ...options.env, ...env }, deps: { ...options.deps, platform } }
    await writeJson(config, base)
    await installTarget('vscode', opts)
    await installTarget('vscode', opts)
    assert.deepEqual(await json(config), { ...base, servers: { other, 'design-studio': { type: 'stdio', ...registration } } })
    await uninstallTarget('vscode', opts)
    assert.deepEqual(await json(config), base)
  }
  assert.deepEqual(calls, [])
})

test('VS Code CLI manages workspace config and refuses another workspace registration', async t => {
  const { options, cwd, home, calls, registration } = await installHarness(t)
  const scope = ['--scope', 'project']
  const opts = { ...options, scope: 'project' }
  const config = path.join(cwd, '.vscode', 'mcp.json')
  const cli = cliHarness({ cwd, env: options.env, installDeps: options.deps })
  assert.equal(await cli.run(['install', 'vscode', ...scope, '--dry-run', '--json']), 0)
  assert.deepEqual(JSON.parse(cli.stdout.text).plan, [`Merge design-studio in ${config}`])
  await assert.rejects(fs.access(config), { code: 'ENOENT' })
  assert.equal(await cli.run(['install', 'vscode', ...scope]), 0)
  assert.deepEqual(await json(config), { servers: { 'design-studio': { type: 'stdio', ...registration } } })
  assert.deepEqual(await fs.readdir(home), [])
  const old = { type: 'stdio', ...registration, command: path.join(home, 'old', 'node'), env: { CUSTOM: 'yes' } }
  await writeJson(config, { servers: { 'design-studio': old } })
  assert.equal(await cli.run(['install', 'vscode', ...scope]), 0)
  assert.deepEqual((await json(config)).servers['design-studio'], { ...old, command: registration.command })
  const conflict = { servers: { 'design-studio': { type: 'http', url: 'https://example.test/mcp' } } }
  await writeJson(config, conflict)
  await assert.rejects(installTarget('vscode', opts), /different design-studio/)
  await assert.rejects(uninstallTarget('vscode', opts), /different design-studio/)
  assert.deepEqual(await json(config), conflict)
  await writeJson(config, { servers: { 'design-studio': old } })
  assert.equal(await cli.run(['uninstall', 'vscode', ...scope]), 0)
  assert.deepEqual(await json(config), {})
  assert.deepEqual(calls, [])
})

const skillHosts = [
  ['windsurf', 'user', ['.codeium', 'windsurf']],
  ['antigravity', 'project', ['.agents']],
]

for (const [target, scope, segments] of skillHosts) {
  test(`${target} ${scope} installs and removes a managed skill and local MCP server`, async t => {
    const { options, cwd, home, calls, registration } = await installHarness(t)
    const opts = { ...options, scope }
    const dir = path.join(scope === 'project' ? cwd : home, ...segments)
    const config = path.join(dir, 'mcp_config.json')
    const skill = path.join(dir, 'skills', 'ui-design')
    const other = { command: 'existing', args: ['--option'] }
    const base = { theme: 'dark', mcpServers: { other } }
    const installed = { ...base, mcpServers: { other, 'design-studio': registration } }
    await writeJson(config, base)
    await installTarget(target, opts)
    await installTarget(target, opts)
    assert.deepEqual(await json(config), installed)
    assert.match(await fs.readFile(path.join(skill, 'SKILL.md'), 'utf8'), /references\/standalone-host\.md/)
    assert.equal((await json(path.join(skill, '.design-studio-managed.json'))).owner, 'design-studio')
    await fs.access(path.join(skill, 'references', 'standalone-host.md'))
    assert.deepEqual(await fs.readdir(scope === 'project' ? home : cwd), [])
    const conflict = { ...base, mcpServers: { other, 'design-studio': { command: 'custom' } } }
    await writeJson(config, conflict)
    await assert.rejects(installTarget(target, opts), /different design-studio/)
    await assert.rejects(uninstallTarget(target, opts), /different design-studio/)
    assert.deepEqual(await json(config), conflict)
    await fs.access(path.join(skill, 'SKILL.md'))
    await writeJson(config, installed)
    await uninstallTarget(target, opts)
    await uninstallTarget(target, opts)
    assert.deepEqual(await json(config), base)
    await assert.rejects(fs.lstat(skill), { code: 'ENOENT' })
    assert.deepEqual(calls, [])
  })
}

test('Codex and Antigravity keep the shared project skill until both are uninstalled', async t => {
  for (const [first, second] of [['codex', 'antigravity'], ['antigravity', 'codex']]) {
    const { options, cwd } = await installHarness(t)
    const opts = { ...options, scope: 'project' }
    const skill = path.join(cwd, '.agents', 'skills', 'ui-design')
    const marker = path.join(skill, '.design-studio-managed.json')
    await installTarget(first, opts)
    if (first === 'codex') {
      // Simulate a Codex project installation created before host tracking.
      const legacy = await json(marker)
      delete legacy.hosts
      await writeJson(marker, legacy)
    }
    await installTarget(second, opts)
    assert.deepEqual((await json(marker)).hosts, ['antigravity', 'codex'])
    await uninstallTarget(first, opts)
    await uninstallTarget(first, opts)
    await fs.access(path.join(skill, 'SKILL.md'))
    assert.deepEqual((await json(marker)).hosts, [second])
    await uninstallTarget(second, opts)
    await assert.rejects(fs.lstat(skill), { code: 'ENOENT' })
  }
})

test('Windsurf rejects project scope for install, uninstall and dry runs', async t => {
  const { options, home, cwd, calls } = await installHarness(t)
  for (const manage of [installTarget, uninstallTarget]) {
    for (const dryRun of [false, true]) {
      await assert.rejects(manage('windsurf', { ...options, scope: 'project', dryRun }), /Windsurf MCP only supports user configuration.*--scope user/)
    }
  }
  assert.deepEqual(await fs.readdir(home), [])
  assert.deepEqual(await fs.readdir(cwd), [])
  assert.deepEqual(calls, [])
})

test('Windsurf protects custom or edited skills and rolls back a failed config write', async t => {
  const { options, dir, home } = await installHarness(t)
  for (const [target, , segments] of skillHosts.filter(([, scope]) => scope === 'user')) {
    const host = path.join(home, ...segments)
    const config = path.join(host, 'mcp_config.json')
    const parent = path.join(host, 'skills')
    const skill = path.join(parent, 'ui-design', 'SKILL.md')
    const source = path.join(dir, `${target}-source`)
    const sourceFile = path.join(source, 'SKILL.md')
    const deps = { ...options.deps, skillSource: source }
    const opts = { ...options, deps }
    await fs.mkdir(path.dirname(skill), { recursive: true })
    await fs.writeFile(skill, 'Local custom skill')
    await assert.rejects(installTarget(target, opts), /custom ui-design/)
    await assert.rejects(uninstallTarget(target, opts), /custom ui-design/)
    assert.equal(await fs.readFile(skill, 'utf8'), 'Local custom skill')
    await assert.rejects(fs.access(config), { code: 'ENOENT' })
    await fs.unlink(skill)
    await fs.rmdir(path.dirname(skill))
    await fs.mkdir(source)
    await fs.writeFile(sourceFile, 'First version')
    await installTarget(target, opts)
    const original = await fs.readFile(skill, 'utf8')
    const originalConfig = await fs.readFile(config, 'utf8')
    await fs.writeFile(sourceFile, 'Second version')
    const io = { ...fs, async rename(from, to) {
      if (to === config) throw new Error('MCP update failed')
      return fs.rename(from, to)
    } }
    await assert.rejects(installTarget(target, { ...opts, deps: { ...deps, fs: io, nodePath: path.join(dir, 'new node') } }), /MCP update failed/)
    assert.equal(await fs.readFile(skill, 'utf8'), original)
    assert.equal(await fs.readFile(config, 'utf8'), originalConfig)
    assert.deepEqual(await fs.readdir(parent), ['ui-design'])
    assert.deepEqual((await fs.readdir(host)).sort(), ['mcp_config.json', 'skills'])
    await installTarget(target, opts)
    assert.match(await fs.readFile(skill, 'utf8'), /Second version/)
    await fs.appendFile(skill, '\nLocal edits\n')
    await assert.rejects(installTarget(target, opts), /contains your changes/)
    await assert.rejects(uninstallTarget(target, opts), /contains your changes/)
    assert.match(await fs.readFile(skill, 'utf8'), /Local edits/)
    assert.equal(await fs.readFile(config, 'utf8'), originalConfig)
  }
})

test('Antigravity refuses symlinked host or skill directories in either scope', async t => {
  const { options, dir, cwd, home } = await installHarness(t)
  const external = path.join(dir, 'external')
  const externalConfig = path.join(external, 'mcp_config.json')
  const base = { mcpServers: { other: { command: 'existing' } } }
  await writeJson(externalConfig, base)
  for (const [scope, host] of [['user', path.join(home, '.gemini', 'config')], ['project', path.join(cwd, '.agents')]]) {
    const opts = { ...options, scope }
    await fs.mkdir(path.dirname(host), { recursive: true })
    await fs.symlink(external, host, 'junction')
    await assert.rejects(installTarget('antigravity', opts), /real .* configuration directory/)
    await assert.rejects(uninstallTarget('antigravity', opts), /real .* configuration directory/)
    assert.deepEqual(await json(externalConfig), base)
    assert.deepEqual(await fs.readdir(external), ['mcp_config.json'])
    await fs.unlink(host)
    await fs.mkdir(host)
    const config = path.join(host, 'mcp_config.json')
    await writeJson(config, base)
    await fs.symlink(external, path.join(host, 'skills'), 'junction')
    await assert.rejects(installTarget('antigravity', opts), /real .* configuration directory/)
    await assert.rejects(uninstallTarget('antigravity', opts), /real .* configuration directory/)
    assert.deepEqual(await json(config), base)
    assert.deepEqual(await fs.readdir(external), ['mcp_config.json'])
  }
})

test('OpenCode and VS Code refuse symlinked configuration roots supplied by the environment', async t => {
  const { options, dir } = await installHarness(t)
  const external = path.join(dir, 'external')
  const link = path.join(dir, 'linked config')
  await fs.mkdir(external)
  await fs.symlink(external, link, 'junction')
  const cases = [['opencode', 'linux', 'XDG_CONFIG_HOME'], ['vscode', 'win32', 'APPDATA']]
  for (const [target, platform, key] of cases) {
    const opts = { ...options, env: { ...options.env, [key]: link }, deps: { ...options.deps, platform } }
    await assert.rejects(installTarget(target, opts), /real user configuration directory/)
    await assert.rejects(uninstallTarget(target, opts), /real user configuration directory/)
  }
  assert.deepEqual(await fs.readdir(external), [])
})

test('upgrading Node refreshes or removes the same managed script, preserving JSON transport options', async t => {
  const { options, home, cwd, claudeFile, registration } = await installHarness(t)
  const old = { ...registration, command: path.join(home, 'old', 'bin', 'node'), type: 'stdio', env: { CUSTOM: 'yes' } }
  for (const [target, config, scope] of [['claude', claudeFile, 'user'], ['cursor', path.join(cwd, '.cursor', 'mcp.json'), 'project']]) {
    const opts = { ...options, scope }
    const initial = { theme: 'dark', mcpServers: { other: { command: 'other' }, 'design-studio': old } }
    await writeJson(config, initial)
    await installTarget(target, opts)
    assert.deepEqual((await json(config)).mcpServers['design-studio'], { ...old, command: registration.command })
    await writeJson(config, initial)
    await uninstallTarget(target, opts)
    assert.deepEqual(await json(config), { theme: 'dark', mcpServers: { other: { command: 'other' } } })
    for (const args of [['other.js', 'mcp'], [...registration.args, '--session', 'custom']]) {
      await writeJson(config, { mcpServers: { 'design-studio': { ...old, args } } })
      await assert.rejects(installTarget(target, opts), /different design-studio/)
      await assert.rejects(uninstallTarget(target, opts), /different design-studio/)
    }
  }
})

test('Codex updates a changed Node path once and uninstalls across a Node upgrade', async t => {
  const { options, home, registration } = await installHarness(t)
  const old = { ...registration, command: path.join(home, 'old', 'bin', 'node') }
  let installed = old
  const edits = []
  const exec = async (command, args) => {
    assert.equal(command, 'codex')
    if (args[1] === 'get') return { stdout: JSON.stringify({ transport: installed }) }
    edits.push(args[1])
    if (args[1] === 'add') {
      const [node, ...rest] = args.slice(args.indexOf('--') + 1)
      installed = { command: node, args: rest }
    } else installed = null
    return { stdout: '' }
  }
  const opts = { ...options, deps: { ...options.deps, exec } }
  await installTarget('codex', opts)
  assert.deepEqual(installed, registration)
  await installTarget('codex', opts)
  installed = old
  await uninstallTarget('codex', opts)
  assert.equal(installed, null)
  assert.deepEqual(edits, ['add', 'remove'])
})

test('a Node upgrade refreshes an existing Claude reminder without adding a hook elsewhere', async t => {
  const { options, home, registration } = await installHarness(t)
  await installTarget('claude', { ...options, withHook: true })
  const upgraded = { ...options, deps: { ...options.deps, nodePath: path.join(home, 'node-next', 'node') } }
  await installTarget('claude', upgraded)
  const file = path.join(home, '.claude', 'settings.json')
  const reminder = (await json(file)).hooks.UserPromptSubmit[0].hooks[0]
  assert.equal(reminder.command, upgraded.deps.nodePath)
  assert.equal(reminder.args[0], registration.args[0])
  await uninstallTarget('claude', options)
  await assert.rejects(fs.stat(file), { code: 'ENOENT' })
  await installTarget('claude', options)
  await installTarget('claude', upgraded)
  await assert.rejects(fs.stat(file), { code: 'ENOENT' })
})

test('Windows finds Claude and Codex .cmd shims on Path and safely quotes each argument', async t => {
  const { options, registration } = await installHarness(t)
  const dir = 'C:\\Tools & SDK\\node bin'
  const env = { ...options.env, Path: 'relative;"' + dir + '"' }
  const calls = []
  const installed = new Set(['claude.cmd', 'codex.cmd'])
  const io = { ...fs, async stat(file) {
    if (path.win32.dirname(file) === dir) return { isFile: () => installed.has(path.win32.basename(file)) }
    return fs.stat(file)
  } }
  const deps = { ...options.deps, platform: 'win32', fs: io, async exec(command, args, opts) {
    calls.push({ command, args, opts })
    if (args.at(-1).includes('"get"')) throw Object.assign(Error('missing'), { stderr: 'No MCP server named design-studio' })
    return { stdout: '1.0' }
  } }
  for (const target of ['claude', 'codex']) {
    await installTarget(target, { ...options, env, deps })
    const { command, args, opts } = calls.at(-1)
    assert.equal(path.win32.basename(command), 'cmd.exe')
    assert.deepEqual(args.slice(0, 4), ['/d', '/v:off', '/s', '/c'])
    assert.equal(opts.windowsVerbatimArguments, true)
    assert.ok(args[4].startsWith('""' + path.win32.join(dir, target + '.cmd') + '" "mcp" "add" '))
    assert.ok(args[4].endsWith('"--" "' + registration.command + '" "' + registration.args[0] + '" "mcp""'))
  }
  assert.equal(calls.length, 3)
  await assert.rejects(installTarget('claude', { ...options, env, deps: { ...deps, binPath: 'bad%NAME%.js' } }), /safely pass/)
  assert.equal(calls.length, 3)
  installed.add('claude.exe')
  await installTarget('claude', { ...options, env, deps })
  assert.equal(calls.at(-1).command, path.win32.join(dir, 'claude.exe'))
  assert.equal(calls.at(-1).opts.windowsVerbatimArguments, undefined)
})

test('installer protects custom skills, edited managed files and conflicting MCP registrations', async t => {
  const { options, cwd, home, calls } = await installHarness(t)
  const skill = path.join(home, '.claude', 'skills', 'ui-design', 'SKILL.md')
  await fs.mkdir(path.dirname(skill), { recursive: true })
  await fs.writeFile(skill, 'My own skill')
  await assert.rejects(() => installTarget('claude', options), /custom ui-design/)
  await assert.rejects(() => uninstallTarget('claude', options), /custom ui-design/)
  assert.equal(await fs.readFile(skill, 'utf8'), 'My own skill')
  assert.deepEqual(calls, [])
  const cursor = path.join(cwd, '.cursor', 'mcp.json')
  await writeJson(cursor, { mcpServers: { 'design-studio': { command: 'custom-installation' } } })
  await assert.rejects(() => installTarget('cursor', { ...options, scope: 'project' }), /different design-studio/)
  await assert.rejects(() => uninstallTarget('cursor', { ...options, scope: 'project' }), /different design-studio/)
  await installTarget('codex', options)
  const edit = path.join(home, '.codex', 'skills', 'ui-design', 'SKILL.md')
  await fs.appendFile(edit, '\nMy local edits\n')
  await assert.rejects(() => uninstallTarget('codex', options), /contains your changes/)
  assert.match(await fs.readFile(edit, 'utf8'), /My local edits/)
})

test('reinstall upgrades only an unchanged managed skill and restores it on registration failure', async t => {
  const { dir, options, home, claudeFile } = await installHarness(t)
  const src = path.join(dir, 'source')
  const parent = path.join(home, '.claude', 'skills')
  const skill = path.join(parent, 'ui-design')
  const installed = path.join(skill, 'SKILL.md')
  const opts = { ...options, deps: { ...options.deps, skillSource: src } }
  await fs.mkdir(src)
  await fs.writeFile(path.join(src, 'SKILL.md'), 'original')
  await fs.writeFile(path.join(src, 'old.md'), 'removed in v2')
  await installTarget('claude', opts)
  const v1 = await fs.readFile(installed, 'utf8')
  await fs.writeFile(path.join(src, 'SKILL.md'), 'replacement')
  await fs.unlink(path.join(src, 'old.md'))
  await fs.writeFile(path.join(src, 'new.md'), 'new reference')
  await fs.unlink(claudeFile)
  await assert.rejects(installTarget('claude', { ...opts, deps: { ...opts.deps, async exec() {
    throw Error('registration failed')
  } } }), /registration failed/)
  assert.equal(await fs.readFile(installed, 'utf8'), v1)
  assert.equal(await fs.readFile(path.join(skill, 'old.md'), 'utf8'), 'removed in v2')
  await installTarget('claude', opts)
  assert.match(await fs.readFile(installed, 'utf8'), /replacement/)
  await assert.rejects(fs.stat(path.join(skill, 'old.md')), { code: 'ENOENT' })
  const ref = path.join(skill, 'new.md')
  assert.equal(await fs.readFile(ref, 'utf8'), 'new reference')
  const unchanged = await fs.stat(installed)
  await installTarget('claude', opts)
  assert.equal((await fs.stat(installed)).ino, unchanged.ino)
  await fs.writeFile(ref, 'local edit')
  await fs.writeFile(path.join(src, 'SKILL.md'), 'third version')
  await assert.rejects(installTarget('claude', opts), /contains your changes/)
  assert.equal(await fs.readFile(ref, 'utf8'), 'local edit')
  assert.match(await fs.readFile(installed, 'utf8'), /replacement/)
  assert.deepEqual(await fs.readdir(parent), ['ui-design'])
})

test('project install and uninstall leave symlinked host configuration directories alone', async t => {
  const { options, cwd, home } = await installHarness(t)
  const target = path.join(home, '.cursor')
  const config = path.join(target, 'mcp.json')
  const initial = { mcpServers: { other: { command: 'host' } } }
  await writeJson(config, initial)
  await fs.symlink(target, path.join(cwd, '.cursor'), 'junction')
  const opts = { ...options, scope: 'project' }
  await assert.rejects(() => installTarget('cursor', opts), /real project configuration directory/)
  await assert.rejects(() => uninstallTarget('cursor', opts), /real project configuration directory/)
  assert.deepEqual(await json(config), initial)
})

test('installer rolls back its skill and hook when host registration fails', async t => {
  const { options, home } = await installHarness(t)
  const deps = { ...options.deps, async exec() { throw new Error('MCP registration failed') } }
  await assert.rejects(() => installTarget('claude', { ...options, withHook: true, deps }), /registration failed/)
  await assert.rejects(() => fs.stat(path.join(home, '.claude', 'skills', 'ui-design')), { code: 'ENOENT' })
  await assert.rejects(() => fs.stat(path.join(home, '.claude', 'settings.json')), { code: 'ENOENT' })
})

test('doctor reports ready prerequisites, live daemon and optional missing CLI, with a failure exit for old Node', async t => {
  const { options, dir, env } = await installHarness(t)
  const paths = resolveStudioPaths({ mode: 'standalone', home: dir, env })
  let pinged = false
  let closed = false
  const deps = {
    nodeVersion: '18.20.8', appDirs: [], detectBrowser: () => ({ bin: '/browser/chrome' }),
    exec: async (command, args) => {
      assert.deepEqual(args, ['--version'])
      if (command === 'codex') throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return { stdout: 'claude 1.0' }
    },
    readRuntime: async input => { assert.equal(input, paths); return { pid: 7 } },
    connect: async options => {
      assert.deepEqual(options, { paths, autoStart: false })
      return {
        async call(method, params) {
          assert.equal(method, 'ping')
          assert.deepEqual(params, {})
          pinged = true
          return { ok: true, pid: 7, version: '3.0.0', consoleOrigin: 'http://127.0.0.1:5190' }
        },
        close() { closed = true },
      }
    },
  }
  const ready = await runDoctor({ ...options, paths, deps })
  assert.equal(ready.ok, true)
  assert.equal(pinged && closed, true)
  assert.match(ready.text, /OK Node\.js[\s\S]*chrome[\s\S]*can be created[\s\S]*Online.*PID 7[\s\S]*claude 1\.0[\s\S]*codex is not installed/)
  const cli = cliHarness({ paths, installDeps: { ...deps, nodeVersion: '16.3.0', readRuntime: async () => null } })
  assert.equal(await cli.run(['doctor', '--json']), 1)
  const output = JSON.parse(cli.stdout.text)
  assert.equal(output.ok, false)
  assert.match(output.text, /FAIL Node\.js[\s\S]*Offline/)
  assert.equal(cli.connects.length, 0)
})
