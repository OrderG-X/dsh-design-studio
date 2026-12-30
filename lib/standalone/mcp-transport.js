/**
 * MCP stdio 传输层：零第三方依赖的 JSON-RPC 2.0 服务端。
 *
 * 线协议约定（严格）：
 *   - stdout 只写「单行 JSON + \n」的 JSON-RPC 消息，绝不写日志、调试信息或空行；
 *   - 所有诊断信息只写 stderr；
 *   - 按 UTF-8 字节行缓冲读 stdin，正确处理分片、粘包、\r\n 与空行，
 *     单行上限 MCP_MAX_LINE_BYTES，超限丢弃该行并报错，不会把内存吃满。
 *
 * 支持的方法：initialize、notifications/initialized、notifications/cancelled、
 * ping、tools/list、tools/call；传了 listResources / readResource 才有 resources/list、
 * resources/templates/list、resources/read。其余带 id 的方法返回 -32601，
 * 包括 server/discover：Codex Desktop 收到它才会改走每个对话私有的 2025-06-18 连接。
 *
 * 取消语义：tools/call、resources/read 每个在途请求一个 AbortController，按请求 id 记录在 inFlight；
 * notifications/cancelled 触发 abort，之后该请求即使完成也不再写响应。
 *
 * 生命周期：stdin 的 end/close 或 stop() 会中止全部在途请求、移除监听器，
 * onClose 最多触发一次。
 */

import { Buffer } from 'node:buffer'

/** 支持的 MCP 协议版本，索引 0 为最新版本（未知版本回退到它）。 */
export const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

/** 单行请求的安全上限（16 MB）。超限丢弃，不缓存。 */
export const MCP_MAX_LINE_BYTES = 16 * 1024 * 1024

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const INTERNAL_ERROR = -32603

/** tools/list 里原样透传的可选字段（MCP Apps 的入口和可见性都写在 _meta 里）。 */
const TOOL_FIELDS = ['title', 'description', 'icons', 'annotations', '_meta']

const LF = 0x0a
const CR = 0x0d

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 请求 id 可能是字符串、数字或 null，按类型区分，避免 1 与 '1' 撞车。 */
const idKey = (id) => `${typeof id}\u0000${String(id)}`

/** data URL（data:image/png;base64,....）剥掉前缀，顺带取出 mime。 */
function splitDataUrl(value) {
  const match = /^data:([^;,]*);base64,/i.exec(value)
  if (match) return { data: value.slice(match[0].length), mimeType: match[1] || undefined }
  return { data: value }
}

/** 已是标准 MCP content 块：校验后透传。 */
function normalizeContentBlock(block) {
  if (!isPlainObject(block) || typeof block.type !== 'string') {
    throw new TypeError('invalid content block: type must be a string')
  }
  if (block.type === 'text') {
    if (typeof block.text !== 'string') throw new TypeError('invalid text content block')
    return { ...block }
  }
  if (block.type === 'image') {
    if (typeof block.data !== 'string') throw new TypeError('invalid image content block')
    return { ...block, mimeType: typeof block.mimeType === 'string' && block.mimeType ? block.mimeType : 'image/jpeg' }
  }
  return { ...block }
}

/** 图片入参：Buffer / base64 字符串 / { data, mimeType } 统一成 image 块。 */
function normalizeImage(image) {
  let data
  let mimeType = 'image/jpeg'
  if (Buffer.isBuffer(image)) {
    data = image.toString('base64')
  } else if (typeof image === 'string') {
    const parsed = splitDataUrl(image)
    data = parsed.data
    if (parsed.mimeType) mimeType = parsed.mimeType
  } else if (isPlainObject(image)) {
    if (Buffer.isBuffer(image.data)) data = image.data.toString('base64')
    else if (typeof image.data === 'string') {
      const parsed = splitDataUrl(image.data)
      data = parsed.data
      if (parsed.mimeType) mimeType = parsed.mimeType
    } else throw new TypeError('invalid image: data must be a Buffer or base64 string')
    if (typeof image.mimeType === 'string' && image.mimeType) mimeType = image.mimeType
  } else {
    throw new TypeError('invalid image: expected Buffer, base64 string or { data, mimeType }')
  }
  return { type: 'image', data, mimeType }
}

/**
 * 把 callTool 的返回值规范成 MCP tools/call 的 result。
 *   - 已带 content 数组：校验并透传（isError / structuredContent / _meta 一并保留）
 *   - { text, images, isError }：拼出 text 块 + image 块
 *   - 字符串：当成单条 text
 */
function normalizeCallResult(raw) {
  if (isPlainObject(raw) && Array.isArray(raw.content)) {
    const result = { content: raw.content.map(normalizeContentBlock) }
    if (raw.isError === true) result.isError = true
    if (raw.structuredContent !== undefined) result.structuredContent = raw.structuredContent
    if (isPlainObject(raw._meta)) result._meta = raw._meta
    return result
  }

  const content = []
  let isError = false
  let structuredContent
  if (typeof raw === 'string') {
    content.push({ type: 'text', text: raw })
  } else if (isPlainObject(raw)) {
    if (typeof raw.text === 'string') content.push({ type: 'text', text: raw.text })
    if (raw.images !== undefined && raw.images !== null) {
      if (!Array.isArray(raw.images)) throw new TypeError('invalid tool result: images must be an array')
      for (const image of raw.images) content.push(normalizeImage(image))
    }
    if (raw.isError === true) isError = true
    if (raw.structuredContent !== undefined) structuredContent = raw.structuredContent
  } else if (raw !== undefined && raw !== null) {
    throw new TypeError('invalid tool result')
  }
  if (!content.length) content.push({ type: 'text', text: '' })

  const result = { content }
  if (isError) result.isError = true
  if (structuredContent !== undefined) result.structuredContent = structuredContent
  if (isPlainObject(raw) && isPlainObject(raw._meta)) result._meta = raw._meta
  return result
}

/**
 * 创建 MCP stdio 服务端。
 *
 * initialize 时先调 onInitialize(clientParams)，再取 instructions 和 extraCapabilities，
 * 这两个可以是函数（同样收 clientParams），按宿主能力给不同内容。
 * extraCapabilities 盖在默认能力上，某一项给 undefined 就是不声明它。
 * callTool / readResource 的上下文是 { signal, requestId, meta }，meta 是请求原样的 params._meta。
 * @returns {{ start: () => object, stop: () => object, activeCount: () => number }}
 */
export function createMcpServer({
  name = 'design-studio',
  version = '3.0.0',
  instructions = '',
  extraCapabilities = {},
  onInitialize = () => {},
  listTools,
  callTool,
  listResources,
  readResource,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  onClose = () => {},
} = {}) {
  /** @type {Map<string, { controller: AbortController, id: unknown }>} */
  const inFlight = new Map()
  let started = false
  let stopped = false
  let closedOnce = false
  // 行缓冲：parts 存未遇到换行的片段，partsLen 是它们的总字节数
  let parts = []
  let partsLen = 0
  let skipping = false

  const hasResources = typeof listResources === 'function' || typeof readResource === 'function'
  const forClient = (value, clientParams) => typeof value === 'function' ? value(clientParams) : value

  const log = (message) => {
    try {
      stderr.write(`[mcp] ${message}\n`)
    } catch {
      // stderr 坏了也没地方说
    }
  }

  const send = (payload) => {
    if (stopped) return
    try {
      stdout.write(`${JSON.stringify(payload)}\n`)
    } catch (error) {
      log(`stdout write failed: ${error?.message || error}`)
    }
  }

  const sendResult = (id, result) => send({ jsonrpc: '2.0', id, result })

  const sendError = (id, code, message, data) => {
    const error = { code, message }
    if (data !== undefined) error.data = data
    send({ jsonrpc: '2.0', id, error })
  }

  const fireClose = () => {
    if (closedOnce) return
    closedOnce = true
    try {
      onClose()
    } catch (error) {
      log(`onClose threw: ${error?.message || error}`)
    }
  }

  const detach = () => {
    stdin.removeListener('data', onData)
    stdin.removeListener('end', onEnd)
    stdin.removeListener('close', onEnd)
    stdin.removeListener('error', onStdinError)
  }

  const abortAll = () => {
    for (const { controller } of inFlight.values()) {
      try {
        controller.abort('server_closed')
      } catch {
        // AbortController.abort 正常不会抛
      }
    }
    inFlight.clear()
  }

  const stop = () => {
    if (!stopped) {
      stopped = true
      abortAll()
      detach()
      parts = []
      partsLen = 0
      skipping = false
    }
    fireClose()
    return api
  }

  const onEnd = () => {
    stop()
  }

  const onStdinError = (error) => {
    log(`stdin error: ${error?.message || error}`)
    stop()
  }

  const reportOversize = () => {
    log(`request line exceeds ${MCP_MAX_LINE_BYTES} bytes; dropped`)
    // 与解析错误一致：id 未知，回 null
    sendError(null, PARSE_ERROR, `Request line exceeds ${MCP_MAX_LINE_BYTES} bytes`)
  }

  function onData(chunk) {
    if (stopped) return
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    let cursor = 0
    while (cursor < buffer.length) {
      const newline = buffer.indexOf(LF, cursor)
      if (skipping) {
        if (newline < 0) return
        skipping = false
        cursor = newline + 1
        continue
      }
      if (newline < 0) {
        const rest = buffer.length - cursor
        if (partsLen + rest > MCP_MAX_LINE_BYTES) {
          parts = []
          partsLen = 0
          skipping = true
          reportOversize()
          return
        }
        parts.push(buffer.subarray(cursor))
        partsLen += rest
        return
      }
      const segment = buffer.subarray(cursor, newline)
      if (partsLen + segment.length > MCP_MAX_LINE_BYTES) {
        parts = []
        partsLen = 0
        reportOversize()
        cursor = newline + 1
        continue
      }
      const line = partsLen ? Buffer.concat([...parts, segment], partsLen + segment.length) : segment
      parts = []
      partsLen = 0
      cursor = newline + 1
      handleLine(line)
    }
  }

  function handleLine(lineBuffer) {
    let line = lineBuffer
    if (line.length && line[line.length - 1] === CR) line = line.subarray(0, line.length - 1)
    const text = line.toString('utf8')
    if (!text.trim()) return

    let message
    try {
      message = JSON.parse(text)
    } catch {
      sendError(null, PARSE_ERROR, 'Parse error')
      return
    }
    if (!isPlainObject(message)) {
      sendError(null, INVALID_REQUEST, 'Invalid Request')
      return
    }

    const hasId = Object.prototype.hasOwnProperty.call(message, 'id')
    const id = hasId ? message.id : undefined
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string' || message.method.length === 0) {
      if (hasId) sendError(id, INVALID_REQUEST, 'Invalid Request')
      else log('invalid request without id')
      return
    }
    dispatch(message, hasId, id)
  }

  function dispatch(message, hasId, id) {
    const method = message.method
    const params = message.params

    switch (method) {
      case 'initialize': {
        const clientParams = isPlainObject(params) ? params : {}
        const requested = clientParams.protocolVersion
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0]
        onInitialize(clientParams)
        const result = {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            ...(hasResources && { resources: { listChanged: false } }),
            ...forClient(extraCapabilities, clientParams),
          },
          serverInfo: { name, version },
        }
        const guide = forClient(instructions, clientParams)
        if (guide) result.instructions = guide
        if (hasId) sendResult(id, result)
        return
      }
      case 'notifications/initialized':
        return
      case 'notifications/cancelled':
        handleCancelled(params)
        return
      case 'ping':
        if (hasId) sendResult(id, {})
        return
      case 'tools/list':
        if (hasId) handleToolsList(id)
        return
      case 'tools/call':
        handleToolsCall(message, hasId, id)
        return
      case 'resources/list':
      case 'resources/templates/list':
      case 'resources/read':
        if (!hasResources) unknownMethod(method, hasId, id)
        else if (hasId) handleResources(method, params, id)
        return
      default:
        unknownMethod(method, hasId, id)
    }
  }

  function unknownMethod(method, hasId, id) {
    if (hasId) sendError(id, METHOD_NOT_FOUND, `Method not found: ${method}`)
    else log(`unknown notification: ${method}`)
  }

  function handleCancelled(params) {
    if (!isPlainObject(params)) return
    const requestId = params.requestId
    if (requestId === undefined) return
    const key = idKey(requestId)
    const entry = inFlight.get(key)
    if (!entry) return
    inFlight.delete(key)
    try {
      entry.controller.abort(params.reason)
    } catch {
      // 忽略
    }
  }

  async function handleToolsList(id) {
    let tools
    try {
      tools = typeof listTools === 'function' ? await listTools() : []
    } catch (error) {
      if (!stopped) sendError(id, INTERNAL_ERROR, error?.message || 'listTools failed')
      return
    }
    if (stopped) return
    if (!Array.isArray(tools)) tools = []
    const mapped = tools.map((tool) => {
      const item = { name: tool?.name }
      for (const field of TOOL_FIELDS) {
        if (isPlainObject(tool) && Object.prototype.hasOwnProperty.call(tool, field)) item[field] = tool[field]
      }
      item.inputSchema = isPlainObject(tool?.inputSchema) ? tool.inputSchema : { type: 'object', properties: {} }
      return item
    })
    sendResult(id, { tools: mapped })
  }

  async function handleResources(method, params, id) {
    if (method === 'resources/templates/list') return sendResult(id, { resourceTemplates: [] })
    if (method === 'resources/read' && (!isPlainObject(params) || typeof params.uri !== 'string' || !params.uri)) {
      return sendError(id, INVALID_PARAMS, 'Invalid params: uri must be a non-empty string')
    }
    const controller = new AbortController()
    const key = idKey(id)
    inFlight.set(key, { controller, id })
    const context = { signal: controller.signal, requestId: id, meta: params?._meta }
    let reply
    try {
      if (method === 'resources/list') {
        const resources = typeof listResources === 'function' ? await listResources(context) : []
        reply = () => sendResult(id, { resources: Array.isArray(resources) ? resources : [] })
      } else {
        const result = typeof readResource === 'function' ? await readResource(params.uri, context) : null
        if (!Array.isArray(result?.contents)) throw new TypeError('Invalid resource result')
        reply = () => sendResult(id, result)
      }
    } catch (error) {
      const code = typeof error?.jsonRpcCode === 'number' ? error.jsonRpcCode : INTERNAL_ERROR
      reply = () => sendError(id, code, error?.message || 'Resource request failed', error?.data)
    }
    inFlight.delete(key)
    if (!stopped && !controller.signal.aborted) reply()
  }

  async function handleToolsCall(message, hasId, id) {
    const params = message.params
    if (!isPlainObject(params)) {
      if (hasId) sendError(id, INVALID_PARAMS, 'Invalid params: params must be an object')
      return
    }
    const toolName = params.name
    if (typeof toolName !== 'string' || toolName.trim() === '') {
      if (hasId) sendError(id, INVALID_PARAMS, 'Invalid params: name must be a non-empty string')
      return
    }
    const rawArgs = params.arguments ?? params.args
    if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
      if (hasId) sendError(id, INVALID_PARAMS, 'Invalid params: arguments must be an object')
      return
    }
    if (typeof callTool !== 'function') {
      if (hasId) sendError(id, INTERNAL_ERROR, 'callTool is not configured')
      return
    }

    const args = rawArgs || {}
    const controller = new AbortController()
    const key = hasId ? idKey(id) : null
    if (key !== null) inFlight.set(key, { controller, id })

    let raw
    try {
      raw = await callTool(toolName, args, { signal: controller.signal, requestId: id, meta: params._meta })
    } catch (error) {
      if (key !== null) inFlight.delete(key)
      // 已取消 / 已关闭：静默丢弃，绝不写 stdout
      if (stopped || controller.signal.aborted) return
      if (error && typeof error.jsonRpcCode === 'number') {
        if (hasId) sendError(id, error.jsonRpcCode, error.message || 'Tool call failed', error.data)
        return
      }
      if (hasId) {
        sendResult(id, { isError: true, content: [{ type: 'text', text: error?.message || String(error) }] })
      }
      return
    }

    if (key !== null) inFlight.delete(key)
    if (stopped || controller.signal.aborted) return

    let result
    try {
      result = normalizeCallResult(raw)
    } catch (error) {
      if (!stopped) sendError(id, INTERNAL_ERROR, error?.message || 'Invalid tool result')
      return
    }
    if (hasId) sendResult(id, result)
  }

  const api = {
    start() {
      if (started && !stopped) return api
      started = true
      stopped = false
      stdin.on('data', onData)
      stdin.on('end', onEnd)
      stdin.on('close', onEnd)
      stdin.on('error', onStdinError)
      return api
    },
    stop,
    activeCount() {
      return inFlight.size
    },
  }

  return api
}
