import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// 点选元素找 Vue 源码：Vue 2（__vue__）和 Vue 3（__vnode / __vueParentComponent），以及组件库的零件
const script = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
const boot = '  if (window.__dshDesignPicker) return'
const sandbox = { URL }
runInNewContext(script.replace(boot, '  globalThis.sourceOf = sourceOf\n  return'), sandbox)
const source = (el) => { const r = sandbox.sourceOf(el); return r && { ...r } }
const node = (parentElement, extra = {}) => ({ nodeType: 1, parentElement, ...extra })

const vm2 = ($options, context, $parent = context) => ({ $options, $parent, $vnode: context ? { context } : null, _vnode: null })
const Dash = { name: 'DashboardAdmin', __file: 'src/views/dashboard/admin/index.vue' }
const ElCol = { name: 'ElCol', _componentTag: 'el-col' }
const ElButton = { name: 'ElButton', _componentTag: 'el-button', __file: 'packages/button/src/button.vue' }

test('Vue 2：组件根元素、模板里的普通元素都指到写它的 .vue', () => {
  const dash = vm2(Dash, null)
  const root = node(null, { __vue__: dash })
  const kpi = node(root)
  dash._vnode = { elm: root, context: dash, children: [{ elm: kpi, context: dash }] }
  assert.deepEqual(source(root), { framework: 'Vue', component: 'DashboardAdmin', file: Dash.__file })
  assert.deepEqual(source(kpi), { framework: 'Vue', component: 'DashboardAdmin', file: Dash.__file })
})

test('Vue 2：写在别的组件插槽里的元素，算写它的那个组件，不算插槽所在的', () => {
  const dash = vm2(Dash, null)
  const card = vm2({ name: 'MyCard', __file: 'src/components/MyCard.vue' }, dash)
  const cardRoot = node(node(null, { __vue__: dash }), { __vue__: card })
  const inSlot = node(cardRoot)
  const inCard = node(cardRoot)
  card._vnode = { elm: cardRoot, context: card, children: [{ elm: inCard, context: card }, { elm: inSlot, context: dash }] }
  assert.equal(source(inSlot).file, Dash.__file)
  assert.equal(source(inCard).file, 'src/components/MyCard.vue')
})

test('Vue 2：点到 Element UI 的零件，组件名给零件的，文件给用它的业务文件', () => {
  const dash = vm2(Dash, null)
  const col = vm2(ElCol, dash)
  const btn = vm2(ElButton, dash, col)
  const btnRoot = node(node(null, { __vue__: col }), { __vue__: btn })
  const span = node(btnRoot)
  btn._vnode = { elm: btnRoot, context: btn, children: [{ elm: span, context: btn }] }
  assert.deepEqual(source(span), { framework: 'Vue', component: 'ElButton', file: Dash.__file })
  // 自己的 monorepo 里也有 packages/：不是 El 开头的照样算业务文件
  const own = vm2({ name: 'OrderPage', __file: 'packages/admin/src/OrderPage.vue' }, null)
  assert.equal(source(node(null, { __vue__: own })).file, 'packages/admin/src/OrderPage.vue')
})

test('Vue 3：Element Plus 的零件往上找业务文件；插槽内容认 __vnode.ctx；只有库文件时也给一个', () => {
  const page = { type: { __name: 'OrderList', __file: '/app/src/views/OrderList.vue' }, parent: null }
  const btn = { type: { name: 'ElButton', __file: 'button.vue' }, parent: null, vnode: { ctx: page } }
  assert.deepEqual(source(node(null, { __vueParentComponent: btn })), { framework: 'Vue', component: 'ElButton', file: '/app/src/views/OrderList.vue' })
  const card = { type: { __name: 'MyCard', __file: '/app/src/MyCard.vue' }, parent: page }
  assert.equal(source(node(null, { __vueParentComponent: card, __vnode: { ctx: page } })).file, '/app/src/views/OrderList.vue')
  assert.equal(source(node(null, { __vueParentComponent: { type: { __file: 'App.vue' }, parent: null } })).file, 'App.vue')
  assert.equal(source(node(null, { __vueParentComponent: { type: {}, parent: null } })).file, '')
})

test('生产构建和别的页面：没有 Vue 痕迹就是空', () => {
  assert.equal(sandbox.sourceOf(node(node(null))), null)
})
