// 改现有项目的「改前」：服务端只回答「从那一刻起源码动过没有」——node test/test-before.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectTouched, touchedSince } from '../lib/before.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-before-'))
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }))
const old = new Date(Date.now() - 3600e3)
const put = (rel, at = old) => {
  const f = path.join(root, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, 'x')
  fs.utimesSync(f, at, at)
}
const since = Date.now() - 60e3
const fresh = new Date()

test('源码没动过', async () => {
  put('src/views/login.vue'); put('src/styles/index.scss'); put('package.json')
  assert.equal(await touchedSince(root, since), false)
})
test('依赖、打包产物、点开头的目录、日志、自动生成的声明文件变了不算', async () => {
  for (const f of ['node_modules/a/index.js', 'dist/app.js', '.git/index.js', 'logs/x.js', 'src/auto-imports.d.ts', 'src/routeTree.gen.ts', 'package-lock.json', 'README.md']) put(f, fresh)
  assert.equal(await touchedSince(root, since), false)
})
test('改了一个页面 / 样式 / 后端模板就算动过', async () => {
  for (const f of ['src/views/deep/er/list.vue', 'src/styles/theme.scss', 'src/main/resources/templates/index.ftl', 'app/views/home.html.erb', 'templates/base.html']) {
    put(f, fresh)
    assert.equal(await touchedSince(root, since), true, f)
    fs.utimesSync(path.join(root, f), old, old)
  }
  assert.equal(await touchedSince(root, since), false)
})
test('为了跑起来改的构建配置不算；管配色的 tailwind 配置算', async () => {
  for (const f of ['vue.config.js', 'vite.config.ts', 'babel.config.cjs']) put(f, fresh)
  assert.equal(await touchedSince(root, since), false)
  put('tailwind.config.js', fresh)
  assert.equal(await touchedSince(root, since), true)
  put('tailwind.config.js')
})
test('软链接的文件看它指向的那份；软链接的目录不跟，也不会绕圈', { skip: process.platform === 'win32' }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-before-out-'))
  const real = path.join(out, 'theme.css')
  fs.writeFileSync(real, 'x'); fs.utimesSync(real, old, old)
  fs.symlinkSync(real, path.join(root, 'src/linked.css'))
  fs.symlinkSync(root, path.join(root, 'src/loop'))
  assert.equal(await touchedSince(root, since), false)
  fs.utimesSync(real, fresh, fresh)
  assert.equal(await touchedSince(root, since), true)
  fs.rmSync(path.join(root, 'src/linked.css')); fs.rmSync(out, { recursive: true, force: true })
})
test('看不完、家目录、根目录、不存在的目录：说不准，不冒充没动过', async () => {
  assert.equal(await touchedSince(root, since, { maxFiles: 2 }), null)
  assert.equal(await touchedSince(os.homedir(), since), null)
  assert.equal(await touchedSince(path.parse(root).root, since), null)
  assert.equal(await touchedSince(path.join(root, '没有'), since), null)
  assert.equal(await touchedSince('', since), null)
})
test('会话的项目：家目录里又挑过文件夹就只看那个；说不准时，模型没干过活才当没动过', async () => {
  const home = os.homedir()
  assert.equal(await projectTouched([home, root], since), false)
  assert.equal(await projectTouched([home], since), null)
  assert.equal(await projectTouched([home], since, { idle: true }), false)
  assert.equal(await projectTouched([], since), null)
  put('src/views/a.vue', fresh)
  assert.equal(await projectTouched([home, root], since, { idle: true }), true)
  assert.equal(await projectTouched([path.join(root, '没有'), root], since), true)
  put('src/views/a.vue')
  // 会话开在放着一堆项目的文件夹里：旁边别的项目动了不算；同一个仓库的上级（共用的包在那儿）照看
  const many = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-many-')), app = path.join(many, 'app-a')
  fs.mkdirSync(path.join(app, 'src'), { recursive: true }); fs.mkdirSync(path.join(many, 'app-b'))
  fs.writeFileSync(path.join(many, 'app-b/x.vue'), '')
  assert.equal(await projectTouched([many, app], since), false)
  assert.equal(await projectTouched([many], since), true)
  if (process.platform === 'darwin' || process.platform === 'win32') assert.equal(await projectTouched([many.toUpperCase(), app], since), false) // 磁盘不分大小写
  fs.writeFileSync(path.join(many, 'package.json'), '{}')
  assert.equal(await projectTouched([many, app], since), true)
  fs.rmSync(many, { recursive: true, force: true })
})
