import { readFileSync } from 'node:fs'
import { resolveStudioPaths } from '../paths.js'
import { createMcpServer } from './mcp-transport.js'
import { isAllowedTool } from './policy.js'

export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
const disconnects = new Set(['EPIPE', 'ECONNRESET', 'ENOENT', 'ECONNREFUSED'])

const instructions = [
  'For a new design or a real project, start with begin_design_task and open the page with preview_page.',
  'Open the returned canvas URL in the host’s right-side browser or preview (Codex App, T3 Code, Cursor, VS Code) when available. In a terminal, open it in the local browser.',
  'Use studio_context to orient yourself and read_design_changes to review manual canvas edits before touching the files.',
  'Verify the result with check_design and look_design, then call finish_design_task with the taskId returned by begin_design_task.',
  'In continuous design mode, receive selections, brush marks and notes with wait_for_feedback, and confirm them with ack_feedback.',
].join(' ')

export function runMcpStdio({
  workspace = process.cwd(), sessionId = '', label = '',
  paths = resolveStudioPaths({ mode: 'standalone' }),
  connect = async options => (await import('./daemon.js')).connectDaemon(options),
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr,
} = {}) {
  let binding
  let client
  let closed = false
  let boundSessionId = sessionId

  function closeClient() {
    const current = client
    client = undefined
    if (!current) return
    Promise.resolve().then(() => current.close()).catch(error => {
      stderr.write(`[design-studio] Could not close daemon connection: ${error.message}\n`)
    })
  }

  async function openSession() {
    try {
      const connection = await connect({ paths, autoStart: true })
      client = connection
      if (closed) throw new Error('MCP stdio closed')
      const session = await connection.call('session.open', {
        workspace, ...(boundSessionId && { sessionId: boundSessionId }), ...(label && { label }),
      })
      if (closed) throw new Error('MCP stdio closed')
      if (boundSessionId && session.sessionId !== boundSessionId) throw new Error(`Unknown session ${boundSessionId}`)
      boundSessionId = session.sessionId
      return { connection, pending: 0 }
    } catch (error) {
      closeClient()
      binding = undefined
      throw new Error(`Design Studio daemon unavailable for ${workspace}: ${error.message}. Run design-studio doctor.`, { cause: error })
    }
  }

  async function request(method, params, signal) {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      let current
      try {
        current = await (binding ??= Promise.resolve().then(openSession))
        current.pending++
        signal?.throwIfAborted()
        const { connection } = current
        // A replacement daemon can already own the same socket path. Check
        // the instance before sending a tool call with the old credentials.
        if (connection.isCurrent?.() === false) {
          throw Object.assign(Error('Daemon instance changed'), { ipcTransport: true, code: 'ECONNRESET', sent: false })
        }
        return await (method === 'tool.list' ? connection.call(method, {}) :
          connection.call(method, { sessionId: boundSessionId, ...params, owner: 'mcp' }, { signal }))
      } catch (failure) {
        if (failure == null) throw failure
        const error = current ? failure : failure.cause ?? failure
        const transport = error.ipcTransport === true
        const bound = current && client === current.connection
        if (bound && transport) {
          closeClient()
          binding = undefined
        }
        // A socket failure rejects every pending RPC. A failed write is
        // attributable to this call only if it was the sole request. Never
        // replay a mutation after a read failure or an ambiguous close.
        const write = error.syscall === 'write' || (!error.syscall && error.code === 'EPIPE')
        const unsent = error.sent === false || error.syscall === 'connect' ||
          (!error.syscall && ['ENOENT', 'ECONNREFUSED'].includes(error.code)) ||
          (write && (!current || (bound && current.pending === 1)))
        if (!attempt && !closed && !signal?.aborted && transport && disconnects.has(error.code) &&
            ((current && method === 'tool.list') || (error.sent !== true && unsent))) continue
        if (current && method === 'tool.list') {
          throw new Error(`Could not list Design Studio tools: ${error.message}. Run design-studio doctor.`, { cause: error })
        }
        throw failure
      } finally {
        if (current) current.pending--
      }
    }
  }

  return createMcpServer({
    version: VERSION, instructions, stdin, stdout, stderr,
    async listTools() {
      const { tools } = await request('tool.list')
      return tools.filter(tool => isAllowedTool(tool.name))
    },
    async callTool(name, args, { signal }) {
      if (!isAllowedTool(name)) throw new Error(`Tool is unavailable in standalone mode: ${name}`)
      return request('tool.call', { name, args }, signal)
    },
    onClose() {
      closed = true
      closeClient()
    },
  }).start()
}
