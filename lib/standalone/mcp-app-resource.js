/**
 * MCP Apps 画布资源：ui://design-studio/canvas。
 *
 * 宿主每次 resources/read 都拿到一份内嵌了新画布句柄的单文件 HTML：React、外壳（web/host.js、web/host.css）和
 * 设计台（client.js）全在里面，宿主的沙盒不用再取任何东西就能跑。和浏览器窗口是同一份外壳，只是 host.js 换了传输：
 * 看到 #ds-boot 里 mode 是 mcp-app，就把设计台接口全部换成 studio_read / studio_write 工具调用。
 *
 * Codex Desktop 对 CSP 的处理（0.180.0 查实）：端口不能写通配，所以这里给出确切端口；
 * frameDomains 会丢掉 http 来源，网关里的网页不能直接当 iframe 地址，要取回来放进 srcdoc。
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'

const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8')
const { version } = JSON.parse(read('../../package.json'))

export const APP_MIME = 'text/html;profile=mcp-app'
export const BOOT_SLOT = '<!--ds-boot-->'

/**
 * 脚本原文放进 <script> 里：</script> 会提前收尾，<!-- 加 <script 会让解析器吞掉后面的内容。
 * 这几个写法只出现在字符串、模板和注释里，把 < 换成 \x3c，跑出来的值一字不差。
 */
export const inlineScript = code => code.replace(/<(?=\/script|script|!--)/gi, '\\x3c')
/** 样式同理，只要躲开 </style */
export const inlineStyle = css => css.replace(/<(?=\/style)/gi, '\\3c ')

/** 拼出外壳。React 在前；host.js 先把接 client.js 的地方摆好，client.js 才能排在最后 */
export function buildShell({ react, reactDom, css, host, client }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<title>Design Studio</title>
<style>${inlineStyle(css)}</style>
</head>
<body>
<div id="ds-root"></div>
<noscript>Design Studio needs JavaScript.</noscript>
${BOOT_SLOT}
${[react, reactDom, host, client].map(code => `<script>${inlineScript(code)}</script>`).join('\n')}
</body>
</html>
`
}

const SHELL = buildShell({
  react: read('web/vendor/react.production.min.js'),
  reactDom: read('web/vendor/react-dom.production.min.js'),
  css: read('web/host.css'),
  host: read('web/host.js'),
  client: read('../client.js'),
})

// 版本或外壳变了就换地址，宿主不会接着用缓存里的旧画布
export const CANVAS_URI = `ui://design-studio/canvas?v=${version}-${createHash('sha256').update(SHELL).digest('hex').slice(0, 8)}`

// Antigravity 每次打开画布都重读内容，不需要靠换地址甩掉缓存。它反过来只认工具列表里现在写的那个地址：
// 带版本号的话，升级后还开着的、用旧列表打开的画布，请求会全被它拒掉
export const STABLE_CANVAS_URI = 'ui://design-studio/canvas'

/** 宿主可能还记着旧版本的 ?v=，照样给当前外壳。 */
export const isCanvasUri = uri => typeof uri === 'string' && /^ui:\/\/design-studio\/canvas(?:\?[^#]*)?$/.test(uri)

export const canvasResource = (uri = CANVAS_URI) => ({
  uri, name: 'design-studio-canvas', title: 'Design Studio', mimeType: APP_MIME,
})

/**
 * resources/read 的结果。assetOrigin 是只读素材网关的地址，也是沙箱唯一能连的本机地址。
 * 读资源时还不知道是哪个对话，sessionId、workspaceRoot、capabilities 通常空着，画布连上后自己用句柄去问。
 */
export function readCanvasResource({ uri = CANVAS_URI, canvasHandle, assetOrigin, sessionId = '', workspaceRoot = '', capabilities = {}, shell = SHELL }) {
  if (typeof canvasHandle !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(canvasHandle)) throw new TypeError('Invalid canvas handle')
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(assetOrigin)) throw new TypeError('Invalid asset origin')
  const at = shell.indexOf(BOOT_SLOT)
  if (at < 0) throw new Error('Canvas shell has no boot slot')
  const boot = JSON.stringify({ mode: 'mcp-app', version, canvasHandle, assetOrigin, sessionId, workspaceRoot, capabilities }).replace(/</g, '\\u003c')
  return { contents: [{
    uri,
    mimeType: APP_MIME,
    text: `${shell.slice(0, at)}<script type="application/json" id="ds-boot">${boot}</script>${shell.slice(at + BOOT_SLOT.length)}`,
    _meta: {
      ui: { csp: { connectDomains: [assetOrigin], resourceDomains: [assetOrigin] }, prefersBorder: false },
      'openai/ui': {
        availableDisplayModes: ['inline', 'fullscreen'],
        preferredDisplayMode: 'fullscreen',
        permissions: { loopbackNetwork: {} },
      },
    },
  }] }
}
