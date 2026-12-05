import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// picker 是注入页面的脚本。取 IIFE 里的真实函数，跳过需要 DOM 的初始化。
const script = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
const boot = '  if (window.__dshDesignPicker) return'
assert.ok(script.includes(boot))
const sandbox = { URL }
runInNewContext(script.replace(boot, '  globalThis.sourceOf = sourceOf\n  return'), sandbox)

function App() {}
const source = (fiber) => structuredClone(sandbox.sourceOf({ nodeType: 1, '__reactFiber$test': fiber }))
const react = (file, component = 'App') => ({ framework: 'React', component, file })

test('React 18 兼容 _debugSource，保留原始文件名和行号并优先于 stack', () => {
  assert.deepEqual(source({
    _debugSource: { fileName: '/project/src/legacy.jsx', lineNumber: 8, columnNumber: 2 },
    _debugStack: 'Error\n    at App (/src/other.tsx:77:1)',
    return: { type: App },
  }), react('/project/src/legacy.jsx:8'))
  assert.deepEqual(source({
    _debugStack: 'Error\n    at App (/src/other.tsx:77:1)',
    return: { type: App, _debugSource: { fileName: 'src/legacy.jsx', lineNumber: 9 } },
  }), react('src/legacy.jsx:9'))
})

test('React 19 Error：跳过运行时、打包产物和浏览器帧，取首条业务源码文件（不带编译后行号）', () => {
  const debug = new Error('react-stack-top-frame')
  debug.stack = [
    'Error: react-stack-top-frame',
    '    at jsxDEVImpl (http://localhost:5173/optimized.js:4:2)',
    '    at start (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=7:12:3)',
    '    at render (webpack-internal:///./node_modules/react-dom/client.js:20:2)',
    '    at call (webpack:///react-dom_client.js:23:2)',
    '    at run (webpack:///./react/jsx-dev-runtime.js:24:2)',
    '    at chunk (http://localhost:3000/_next/static/chunks/app-page.js:11:4)',
    '    at bundle (http://localhost:3000/static/js/bundle.js:18:4)',
    '    at prod (http://localhost:4173/assets/index-Abc12345.js:1:400)',
    '    at <anonymous>:1:1',
    '    at run (chrome-extension://id/source.js:2:5)',
    '    at App (http://localhost:5173/src/App.tsx?t=123:42:15)',
    '    at Root (http://localhost:5173/src/Root.tsx:5:1)',
  ].join('\n')
  assert.deepEqual(source({ _debugStack: debug, return: { type: App } }), react('/src/App.tsx'))
})

test('React 19 stack 字符串兼容 webpack、file URL、Firefox 嵌套函数、Vite 文件路径和本地路径', () => {
  for (const [frame, file] of [
    ['at App (webpack://workspace/./src/App.tsx:9:6)', './src/App.tsx'],
    ['at App (webpack-internal:///(app-pages-browser)/./src/App.tsx?version=1:8:2)', './src/App.tsx'],
    ['App@file:///Users/me/My%20App/src/App.tsx:12:4', '/Users/me/My App/src/App.tsx'],
    ['App/<@http://localhost:5173/src/App.tsx:12:4', '/src/App.tsx'],
    ['at App (file:///C:/My%20App/src/App.tsx:16:4)', 'C:/My App/src/App.tsx'],
    ['at async http://localhost:5173/@fs//Users/me/src/App.tsx:13:8', '/Users/me/src/App.tsx'],
    ['at ./src/App.tsx:17:4', './src/App.tsx'],
    ['at App (C:\\proj\\src\\App.tsx:18:5)', 'C:\\proj\\src\\App.tsx'],
    ['at App (src\\App.tsx:19:4)', 'src\\App.tsx'],
    ['at App (http://localhost:5173/src/unbundle.js:11:2)', '/src/unbundle.js'],
    ['at App (http://localhost:5173/src/static/js/Form.tsx:15:2)', '/src/static/js/Form.tsx'],
  ]) assert.deepEqual(source({ type: App, _debugStack: frame }), react(file), frame)
})

test('React 19：沿 _debugOwner 找源码，优先于 DOM 上层 Fiber 的 stack', () => {
  const owner = { _debugStack: 'at App (/src/App.tsx:31:7)' }
  assert.deepEqual(source({
    _debugStack: 'at jsxDEV (/node_modules/react/jsx-dev-runtime.js:10:2)',
    _debugOwner: { _debugStack: '', _debugOwner: owner },
    return: { type: App, _debugStack: 'at Root (/src/Root.tsx:3:8)' },
  }), react('/src/App.tsx'))
  assert.deepEqual(source({ return: { type: App, _debugOwner: owner } }), react('/src/App.tsx'))
})

test('React 19：空、畸形、打包产物、不可读和循环的 stack / Fiber 仍返回组件或空值', () => {
  for (const debug of [null, '', {}, { stack: 42 }, { get stack() { throw new Error('unavailable') } },
    'at render (node:internal/repl:2:3)\nat App (http://localhost:5173/src/%z.tsx:7:5)\nat App (/src/App.tsx:0:9)\nat App (/src/App.tsx:line:9)\nat App (/_next/static/chunks/main.js:5:1)\nat App (/assets/main-Xy987654.js:2:1)']) {
    const fiber = { type: App, _debugStack: debug }
    fiber._debugOwner = fiber
    assert.deepEqual(source(fiber), react(''))
  }
  assert.equal(source({ _debugStack: 'not a frame' }), null)
  assert.deepEqual(source({
    type: App,
    _debugStack: { get stack() { throw new Error('unavailable') } },
    _debugOwner: { _debugStack: 'at App (/src/App.tsx:21:1)' },
  }), react('/src/App.tsx'))
  assert.deepEqual(source({
    type: App,
    get _debugOwner() { throw new Error('owner blocked') },
  }), react(''))
})
