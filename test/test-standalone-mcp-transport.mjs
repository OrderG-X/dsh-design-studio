/**
 * MCP stdio 传输层：版本协商、分片/粘包/CRLF 行解析、tools/list、tools/call 结果规范化、
 * 取消语义与关闭行为。全程用 PassThrough 内存流，不碰磁盘。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { Buffer } from 'node:buffer'
import { createMcpServer, SUPPORTED_PROTOCOLS } from '../lib/standalone/mcp-transport.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, label, timeout = 2000) {
  const deadline = Date.now() + timeout
  for (;;) {
    if (predicate()) return
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${label}`)
    await sleep(5)
  }
}

/** 内存流 + 行收集器：把 stdout 按 \n 切成行，剩下的半行留在 rawOut 里。 */
function createHarness(t, options = {}) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const state = { lines: [], rawOut: '', rawErr: '', closes: 0 }

  stderr.setEncoding('utf8')
  stderr.on('data', (chunk) => {
    state.rawErr += chunk
  })
  stdout.setEncoding('utf8')
  stdout.on('data', (chunk) => {
    state.rawOut += chunk
    for (;;) {
      const index = state.rawOut.indexOf('\n')
      if (index < 0) break
      state.lines.push(state.rawOut.slice(0, index))
      state.rawOut = state.rawOut.slice(index + 1)
    }
  })

  const server = createMcpServer({
    name: options.name,
    version: options.version,
    instructions: options.instructions,
    listTools: options.listTools,
    callTool: options.callTool,
    stdin,
    stdout,
    stderr,
    onClose: () => {
      state.closes += 1
      if (options.onClose) options.onClose()
    },
  })
  server.start()

  t.after(() => {
    server.stop()
    stdin.destroy()
    stdout.destroy()
    stderr.destroy()
  })

  return {
    server,
    stdin,
    stdout,
    stderr,
    state,
    send: (message) => stdin.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`),
    async linesAtLeast(count, label = `${count} output lines`) {
      await waitFor(() => state.lines.length >= count, label)
      return state.lines.slice()
    },
    parse(index) {
      return JSON.parse(state.lines[index])
    },
    async settle(ms = 60) {
      await sleep(ms)
    },
  }
}

/** 每一行都必须是以 \n 结尾的单行 JSON-RPC 2.0 消息。 */
function assertWireClean(harness) {
  const { state } = harness
  assert.equal(state.rawOut, '', 'stdout 残留了没有换行结尾的半行')
  for (const line of state.lines) {
    assert.ok(line.length > 0, 'stdout 不允许空行')
    assert.ok(!line.includes('\n'), '单行 JSON 里不能有换行')
    const parsed = JSON.parse(line)
    assert.equal(parsed.jsonrpc, '2.0')
  }
}

test('initialize 版本协商：已知版本原样回传，未知新版本回退到最新', async (t) => {
  const h = createHarness(t, { instructions: 'be nice' })

  h.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
  h.send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2099-01-01' } })
  h.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  h.send({ jsonrpc: '2.0', id: 3, method: 'ping' })
  await h.linesAtLeast(3)

  const known = h.parse(0)
  assert.equal(known.id, 1)
  assert.equal(known.result.protocolVersion, '2025-06-18')
  assert.deepEqual(known.result.capabilities, { tools: { listChanged: false } })
  assert.deepEqual(known.result.serverInfo, { name: 'design-studio', version: '3.0.0' })
  assert.equal(known.result.instructions, 'be nice')

  const unknown = h.parse(1)
  assert.equal(unknown.id, 2)
  assert.equal(unknown.result.protocolVersion, SUPPORTED_PROTOCOLS[0])

  const pong = h.parse(2)
  assert.equal(pong.id, 3)
  assert.deepEqual(pong.result, {})

  await h.settle(30)
  // notifications/initialized 无 id，不能有任何响应
  assert.equal(h.state.lines.length, 3)
  assertWireClean(h)
})

test('分片传输、粘包、CRLF 与空行都能正确切分', async (t) => {
  const h = createHarness(t)
  const first = JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' })
  const second = JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'ping' })

  // 第一条被切成两段（含一个多字节 UTF-8 字符），结尾用 CRLF；随后空行 + 第二条粘在同一 chunk
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocolVersion: '2025-03-26', note: '中文' } })
  const cut = payload.indexOf('中文') + 1
  h.stdin.write(Buffer.from(payload.slice(0, cut), 'utf8'))
  h.stdin.write(Buffer.from(`${payload.slice(cut)}\r\n`, 'utf8'))
  h.stdin.write(`\r\n${first}\r\n\r\n${second}\n`)

  await h.linesAtLeast(3)
  assert.equal(h.parse(0).result.protocolVersion, '2025-03-26')
  assert.equal(h.parse(1).id, 11)
  assert.equal(h.parse(2).id, 12)
  assertWireClean(h)
})

test('tools/list 保留 name / description / inputSchema', async (t) => {
  const h = createHarness(t, {
    listTools: async () => [
      {
        name: 'get_screen',
        description: '取当前画布',
        inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
        extra: 'should be dropped',
      },
      { name: 'no_schema' },
    ],
  })

  h.send({ jsonrpc: '2.0', id: 21, method: 'tools/list' })
  await h.linesAtLeast(1)

  const { result } = h.parse(0)
  assert.equal(result.tools.length, 2)
  assert.deepEqual(result.tools[0], {
    name: 'get_screen',
    description: '取当前画布',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  })
  assert.deepEqual(result.tools[1].inputSchema, { type: 'object', properties: {} })
  assertWireClean(h)
})

test('tools/call 文本与 Buffer/base64 图片转成标准 content', async (t) => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
  const h = createHarness(t, {
    async callTool(name, args, ctx) {
      assert.equal(name, 'render')
      assert.deepEqual(args, { scale: 2 })
      assert.equal(ctx.requestId, 31)
      assert.equal(typeof ctx.signal.aborted, 'boolean')
      return {
        text: 'done',
        images: [png, { data: Buffer.from('jpg-bytes'), mimeType: 'image/jpeg' }, 'iVBORw0KGgo=', 'data:image/webp;base64,UklGRg=='],
      }
    },
  })

  h.send({ jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'render', arguments: { scale: 2 } } })
  await h.linesAtLeast(1)

  const { result } = h.parse(0)
  assert.equal(result.isError, undefined)
  assert.deepEqual(result.content[0], { type: 'text', text: 'done' })
  assert.deepEqual(result.content[1], { type: 'image', data: png.toString('base64'), mimeType: 'image/jpeg' })
  assert.deepEqual(result.content[2], { type: 'image', data: Buffer.from('jpg-bytes').toString('base64'), mimeType: 'image/jpeg' })
  assert.deepEqual(result.content[3], { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/jpeg' })
  assert.deepEqual(result.content[4], { type: 'image', data: 'UklGRg==', mimeType: 'image/webp' })
  assertWireClean(h)
})

test('callTool 抛错转成 isError result，显式 jsonRpcCode 才走 JSON-RPC error', async (t) => {
  let mode = 'throw'
  const h = createHarness(t, {
    async callTool() {
      if (mode === 'jsonrpc') {
        const error = new Error('nope')
        error.jsonRpcCode = -32001
        throw error
      }
      throw new Error('boom: 画布不存在')
    },
  })

  h.send({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'x' } })
  await h.linesAtLeast(1)
  const failure = h.parse(0)
  assert.deepEqual(failure.result, { isError: true, content: [{ type: 'text', text: 'boom: 画布不存在' }] })
  assert.equal(failure.error, undefined)

  mode = 'jsonrpc'
  h.send({ jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: 'x' } })
  await h.linesAtLeast(2)
  const protocolError = h.parse(1)
  assert.equal(protocolError.error.code, -32001)
  assert.equal(protocolError.error.message, 'nope')
  assert.equal(protocolError.result, undefined)
  assertWireClean(h)
})

test('并发请求取消：signal.aborted 为真且不写响应，另一条正常返回', async (t) => {
  const seen = new Map()
  const h = createHarness(t, {
    callTool(name, args, { signal, requestId }) {
      return new Promise((resolve) => {
        setTimeout(() => {
          seen.set(requestId, { aborted: signal.aborted, reason: signal.reason })
          resolve({ text: `done ${requestId}` })
        }, 80)
      })
    },
  })

  h.send({ jsonrpc: '2.0', id: 'slow-a', method: 'tools/call', params: { name: 'slow' } })
  h.send({ jsonrpc: '2.0', id: 'slow-b', method: 'tools/call', params: { name: 'slow' } })
  await sleep(10)
  assert.equal(h.server.activeCount(), 2)

  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'slow-a', reason: 'user hit stop' } })
  await waitFor(() => seen.has('slow-b'), 'both calls settled', 2000)
  await h.settle(80)

  assert.equal(seen.get('slow-a').aborted, true)
  assert.equal(seen.get('slow-a').reason, 'user hit stop')
  assert.equal(seen.get('slow-b').aborted, false)
  assert.equal(h.server.activeCount(), 0)

  assert.equal(h.state.lines.length, 1, '被取消的请求不能写响应')
  const only = h.parse(0)
  assert.equal(only.id, 'slow-b')
  assert.deepEqual(only.result, { content: [{ type: 'text', text: 'done slow-b' }] })
  assertWireClean(h)
})

test('非法 JSON / 未知方法 / 缺少参数返回正确错误码', async (t) => {
  const h = createHarness(t, { listTools: async () => [], callTool: async () => ({ text: 'ok' }) })

  h.send('{ not json')
  h.send({ jsonrpc: '2.0', id: 51, method: 'resources/list' })
  h.send({ jsonrpc: '2.0', id: 52, method: 'tools/call', params: { arguments: {} } })
  h.send({ id: 53, method: 'ping' })
  h.send({ jsonrpc: '2.0', id: 54, method: 'tools/call', params: { name: '   ' } })
  h.send({ jsonrpc: '2.0', id: 55, method: 'tools/call' })
  h.send({ jsonrpc: '2.0', id: 56, method: 'tools/list' })
  await h.linesAtLeast(6)

  const parseError = h.parse(0)
  assert.equal(parseError.error.code, -32700)
  assert.equal(parseError.id, null)

  assert.equal(h.parse(1).error.code, -32601)
  assert.equal(h.parse(1).id, 51)

  assert.equal(h.parse(2).error.code, -32602)
  assert.equal(h.parse(3).error.code, -32600)
  assert.equal(h.parse(4).error.code, -32602)
  assert.equal(h.parse(5).error.code, -32602)

  // 正常请求仍然工作
  assert.deepEqual(h.parse(6).result, { tools: [] })
  assertWireClean(h)
})

test('stdin 关闭：中止在途请求、onClose 只触发一次、stdout 全是合法 JSON-RPC', async (t) => {
  let aborted
  const closes = []
  const h = createHarness(t, {
    onClose: () => closes.push(Date.now()),
    callTool(name, args, { signal }) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          aborted = signal.aborted
          resolve({ text: 'too late' })
        }, 300)
        signal.addEventListener('abort', () => {
          aborted = signal.aborted
          clearTimeout(timer)
        })
      })
    },
  })

  h.send({ jsonrpc: '2.0', id: 61, method: 'tools/call', params: { name: 'slow' } })
  await waitFor(() => h.server.activeCount() === 1, 'in-flight request registered')
  h.stdin.end()
  await waitFor(() => closes.length === 1, 'onClose fired')

  assert.equal(aborted, true, '关闭时应 abort 在途请求')
  await h.settle(120)
  assert.equal(h.state.closes, 1)
  assert.equal(h.state.lines.length, 0, '关闭后不能补写响应')

  h.server.stop()
  h.stdin.destroy()
  await h.settle(20)
  assert.equal(h.state.closes, 1, 'onClose 最多触发一次')
  assertWireClean(h)
})

test('返回已规范 content 的 callTool 结果直接透传', async (t) => {
  const h = createHarness(t, {
    callTool: async () => ({
      content: [{ type: 'text', text: 'pong' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }],
      isError: true,
      structuredContent: { ok: false },
    }),
  })

  h.send({ jsonrpc: '2.0', id: 71, method: 'tools/call', params: { name: 'x', arguments: {} } })
  await h.linesAtLeast(1)
  assert.deepEqual(h.parse(0).result, {
    content: [{ type: 'text', text: 'pong' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }],
    isError: true,
    structuredContent: { ok: false },
  })
  assertWireClean(h)
})
