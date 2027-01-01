import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const windows = process.platform === 'win32'
const pipePrefix = '\\\\.\\pipe\\design-studio-'
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 32)
const endpoint = name => windows && !name.startsWith(pipePrefix) ? pipePrefix + hash(name) : name
const rpcError = (code, message) => Object.assign(new Error(message), { code })
/** Answered instead of running anything, so the call can go to the daemon which takes over. */
export const DAEMON_RESTARTING = 'DAEMON_RESTARTING'

// Darwin's sockaddr_un path is only 104 bytes. Keep the fallback socket inside
// a private directory, even if DESIGN_STUDIO_HOME is on a very long path.
export function ipcPathFor(runtimeDir) {
  let dir = path.resolve(runtimeDir)
  try { dir = fs.realpathSync.native(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
  if (windows) return pipePrefix + hash(dir)
  const file = path.join(dir, 'studio.sock')
  return Buffer.byteLength(file) <= 100 ? file : path.join('/tmp', 'design-studio-' + hash(dir), 'studio.sock')
}

async function prepare(file) {
  if (windows) return
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const parent = fs.lstatSync(dir)
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o022)) {
    throw new Error('Unsafe IPC socket directory')
  }
  const before = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!before) return
  if (!before.isSocket() || before.uid !== process.getuid()) throw new Error('Unsafe IPC socket path')
  const stale = await new Promise((resolve, reject) => {
    const probe = net.connect(file)
    probe.once('connect', () => { probe.destroy(); resolve(false) })
    probe.once('error', e => ['ECONNREFUSED', 'ENOENT'].includes(e.code) ? resolve(true) : reject(e))
    probe.setTimeout(1000, () => probe.destroy(rpcError('ETIMEDOUT', 'IPC probe timed out')))
  })
  if (!stale) throw rpcError('EADDRINUSE', 'IPC server already running')
  const current = fs.lstatSync(file, { throwIfNoEntry: false })
  if (current?.dev === before.dev && current.ino === before.ino) fs.unlinkSync(file)
}

// Split bytes before decoding, so a UTF-8 code point may straddle two chunks.
function readLines(socket, max, onLine) {
  let chunks = [], size = 0
  socket.on('data', bytes => {
    for (let start = 0; !socket.destroyed && start < bytes.length;) {
      const lf = bytes.indexOf(10, start)
      const piece = bytes.subarray(start, lf < 0 ? bytes.length : lf)
      size += piece.length
      if (size > max) return socket.destroy(rpcError('EMSGSIZE', 'IPC message too large'))
      chunks.push(piece)
      if (lf < 0) break
      const line = Buffer.concat(chunks, size).toString('utf8').trim()
      chunks = []
      size = 0
      if (line) onLine(line)
      start = lf + 1
    }
  })
}

export function createIpcServer({ socketPath, handlers, secret, log = () => {} }) {
  if (secret !== undefined && (typeof secret !== 'string' || !secret)) throw new TypeError('Invalid IPC secret')
  const expected = secret === undefined ? null : Buffer.from(secret)
  const file = endpoint(socketPath)
  const connections = new Set()
  const server = net.createServer(socket => {
    connections.add(socket)
    const connectionId = randomUUID()
    const calls = new Map()
    const cleanups = new Set()
    let disconnected = false
    const onDisconnect = fn => {
      if (disconnected) fn()
      else cleanups.add(fn)
      return () => cleanups.delete(fn)
    }
    const disconnect = () => {
      if (disconnected) return
      disconnected = true
      for (const controller of calls.values()) controller.abort()
      calls.clear()
      for (const cleanup of cleanups) {
        try { cleanup() } catch (e) { log(e) }
      }
      cleanups.clear()
    }
    socket.on('error', error => { if (error.code !== 'ECONNRESET') log(error) })
    socket.once('end', disconnect)
    socket.once('close', () => { connections.delete(socket); disconnect() })
    function reply(message) {
      if (socket.writable) socket.write(JSON.stringify(message) + '\n')
    }
    const fail = (id, code, message) => reply({ id, error: { code, message } })
    readLines(socket, 16 * 1024 * 1024, async line => {
      let request
      try { request = JSON.parse(line) } catch { return expected ? socket.destroy() : fail(null, -32700, 'Invalid JSON') }
      if (expected) {
        const supplied = request?.secret
        if (typeof supplied !== 'string' || Buffer.byteLength(supplied) !== expected.length ||
            !timingSafeEqual(expected, Buffer.from(supplied))) return socket.destroy()
      }
      const { id, method, params = {}, cancel } = request ?? {}
      if (typeof id !== 'string' && !Number.isSafeInteger(id)) return fail(null, -32600, 'Invalid id')
      if (cancel === true) return calls.get(id)?.abort()
      if (calls.has(id)) return fail(id, -32600, 'Duplicate request id')
      const handler = typeof method === 'string' && Object.hasOwn(handlers, method) && handlers[method]
      if (typeof handler !== 'function') return fail(id, -32601, 'Unknown IPC method')
      if (!params || typeof params !== 'object' || Array.isArray(params)) return fail(id, -32602, 'Invalid params')
      const controller = new AbortController()
      calls.set(id, controller)
      try {
        const result = await handler(params, { signal: controller.signal, connectionId, onDisconnect })
        reply({ id, result: result ?? null })
      } catch (e) {
        fail(id, e.code || -32603, e.message || 'IPC error')
      } finally {
        calls.delete(id)
      }
    })
  })

  let listening, closing
  async function start() {
    await prepare(file)
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ path: file, exclusive: true }, () => {
        server.off('error', reject)
        server.on('error', log)
        resolve()
      })
    })
    if (!windows) {
      try { fs.chmodSync(file, 0o600) } catch (e) { server.close(); throw e }
    }
    return api
  }
  const listen = () => listening ??= start()
  const close = () => closing ??= (async () => {
    await listening?.catch(() => {})
    if (!server.listening) return
    // Node unlinks the Unix socket it owns as part of server.close().
    const done = new Promise(resolve => server.close(resolve))
    for (const socket of connections) socket.end().destroySoon()
    await done
  })()
  const api = { listen, close, socketPath: file }
  return api
}

export function createIpcClient({ socketPath, secret, timeoutMs = 10_000 }) {
  let socket, seq = 0, closed = false
  const pending = new Map()

  function connect() {
    const connection = net.connect(endpoint(socketPath))
    const disconnect = error => {
      if (connection !== socket) return
      socket = null
      // Only socket failures invalidate a binding. RPC handlers may report
      // the same OS error codes while operating on a project file.
      error.ipcTransport = true
      for (const call of pending.values()) call.finish(error)
    }
    connection.on('error', disconnect)
    connection.once('close', () => disconnect(rpcError('ECONNRESET', 'IPC connection closed')))
    readLines(connection, 128 * 1024 * 1024, line => {
      let msg
      try { msg = JSON.parse(line) }
      catch { return connection.destroy(rpcError('EPROTO', 'Invalid IPC response')) }
      const call = pending.get(msg?.id)
      if (!call || connection !== socket) return
      if (msg.error) call.finish(rpcError(msg.error.code, msg.error.message || String(msg.error)))
      else call.finish(null, msg.result)
    })
    return connection
  }

  function call(method, params = {}, { signal, timeoutMs: timeout = timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      if (closed) throw rpcError('ECONNRESET', 'IPC client closed')
      signal?.throwIfAborted()
      const id = ++seq
      const data = JSON.stringify({ id, method, params, secret }) + '\n'
      const connection = socket ??= connect()
      let timer
      function finish(error, result) {
        if (!pending.delete(id)) return
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        if (error) reject(error)
        else resolve(result)
      }
      function cancel(error) {
        if (connection.writable) connection.write(JSON.stringify({ id, cancel: true, secret }) + '\n')
        finish(error)
      }
      const abort = () => cancel(signal.reason || rpcError('ABORT_ERR', 'IPC request cancelled'))
      pending.set(id, { finish })
      signal?.addEventListener('abort', abort, { once: true })
      if (Number.isFinite(timeout) && timeout > 0) {
        timer = setTimeout(() => cancel(rpcError('ETIMEDOUT', 'IPC request timed out')), timeout)
      }
      connection.write(data)
    })
  }

  function close() {
    closed = true
    for (const call of pending.values()) call.finish(rpcError('ECONNRESET', 'IPC client closed'))
    socket?.destroy()
  }

  return { call, close }
}
