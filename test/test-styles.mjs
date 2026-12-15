/**
 * pick_style：按题材挑风格卡、给模型的字带全套、定没定风格由模型判断
 *   node test/test-styles.mjs
 */
import { STYLES, EMBEDDED_STYLES, AUTO_SPREAD, autoStyle, pickStyles, pickStyleText } from '../lib/styles.js'
import { contrast, parseColor } from '../lib/system.js'
import { styleTool } from '../lib/index.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
const BEIGE = ['warm', 'cream', 'japandi', 'ink']
const id = (s, k, n) => (pickStyles(s, k, n) || []).map((x) => x.id).join()

check('按题材挑卡', id('做一个城市民宿预订 App', 'app') === 'fresh' && id('奶茶店点单小程序', 'miniprogram') === 'playful' && id('季度业务复盘幻灯片', 'slides') === 'swiss', [id('做一个城市民宿预订 App', 'app'), id('奶茶店点单小程序', 'miniprogram'), id('季度业务复盘幻灯片', 'slides')].join(' / '))
const text = pickStyleText('做一个城市民宿预订 App', 'app')
const fresh = STYLES.find((x) => x.id === 'fresh')
check('给模型的字带全套：名字、配色、字体、形状、要点、要它定进 tokens.css', text.startsWith(`${fresh.zh}——`) && text.includes(fresh.c.bg) && text.includes(fresh.c.primary) && text.includes(`圆角 ${fresh.radius}px`) && text.includes(fresh.nzh) && text.includes('tokens.css'), text)
check('pick_style 听模型的：调了就给卡，回话提醒用户定了就照用户的', pickStyles('做民宿 App，先出三个不同风格给我挑', 'app', 3)?.length === 3 && pickStyles('帮我推荐一下风格，做奶茶店小程序', 'miniprogram')?.length === 1 && /照用户的来/.test(pickStyleText('民宿 App，配色选蓝白', 'app')) && /照用户的来/.test(pickStyleText('民宿 App，配色选蓝白', 'app', 3)) && /follow them/.test(pickStyleText('a hotel app in a brutalist style', 'app')))
// 真实用户会打的说法：首页只允许一种错——宁可不附卡（模型自己会调 pick_style），不能盖掉用户说的
for (const s of ['暖色自然风的民宿小程序', '做个北欧风的民宿 App', '民宿 App，配色定为蓝白', '做一个民宿 App，配色选蓝白', '风格选黑白极简，做个民宿 App', 'a hotel app in a brutalist style', '先出三个不同风格给我挑，做民宿 App', '帮我推荐个风格，做民宿 App', '风格你定，做民宿 App', '风格你定，主要用蓝色', '配色随便，但要深色', 'a hotel app, any style', '做个深色的记账 App', '整体蓝白的民宿 App', '黑金的酒吧海报', '白色为主的官网', 'a dark finance app']) check(`首页自动：不附卡，交给模型：${s}`, autoStyle(s, 'app') === null)
for (const s of ['做一个城市民宿预订 App', '奶茶店点单小程序', '季度业务复盘幻灯片', 'A habit tracker app for runners']) check(`首页自动：没提风格就按题材附卡：${s}`, autoStyle(s, 'app') !== null)
check('说了感觉先按感觉挑：可爱的习惯打卡 App 挑可爱风，不落到随机的运动风；简约的记账 App 挑极简', autoStyle('帮我做一个可爱的习惯打卡 App', 'app')?.id === 'cute' && autoStyle('A cute habit tracker app', 'app')?.id === 'cute' && autoStyle('简约的记账 App', 'app')?.id === 'minimal' && autoStyle('跑步 App', 'app')?.id === 'sport')
check('题材误配修复：瑜伽不再落到荧光运动风，古典弦乐音乐节不被「音乐节」劫持成赛博', autoStyle('瑜伽老师预约课表小程序', 'miniprogram')?.id === 'fresh' && autoStyle('A yoga teacher schedule app', 'app')?.id === 'fresh' && autoStyle('安静的弦乐四重奏音乐节官网', 'web')?.id === 'editorial' && autoStyle('A quiet string quartet music festival website', 'web')?.id === 'editorial')
check('否定荧光 / 霓虹后不再自动挑运动或赛博', ['做个跑步应用，不要荧光色', '做个跑步应用，别用霓虹色', 'A running app, no neon colors', 'A running app without fluorescent colors'].every((s) => !['sport', 'cyber'].includes(autoStyle(s, 'app')?.id)) && ['做个跑步应用，不要荧光色', '音乐节视觉，不要霓虹色'].every((s) => pickStyles(s, 'app', 3).every((x) => !['sport', 'cyber'].includes(x.id))))
check('自动兜底哈希先归一化标点与空白，且不再随机落入毛玻璃', autoStyle('做一款名片夹', 'app')?.id === autoStyle('做一款名片夹。', 'app')?.id && autoStyle('做一款名片夹', 'app')?.id === autoStyle(' 做一款 名片夹 ！', 'app')?.id && !AUTO_SPREAD.includes('glass') && autoStyle('做一款名片夹', 'app')?.id !== 'glass')
check('没认出题材的随机兜底不给运动风（黑底荧光绿只给运动题材）', Array.from({ length: 300 }, (_, i) => autoStyle(`第 ${i} 号小工具 App`, 'app')?.id).every((x) => x && x !== 'sport' && x !== 'glass') && pickStyles('做个记账 App', 'app', 3).every((x) => x.id !== 'sport'))
check('一长串空格不卡', (() => { const t0 = Date.now(); autoStyle('风格' + ' '.repeat(50000) + '，做个 App', 'app'); return Date.now() - t0 < 500 })())
const three = pickStyles('做个记账 App', 'app', 3)
{
  const banking = '设计一个银行理财 App'
  const cards = id(banking, 'app', 3)
  check('银行理财：加标点、空格，三个方向和顺序完全不变', [banking + '！', banking + '?', '  设计一个 银 行 理 财   App   ', '设计一个银行，理财 App？！'].every(s => id(s, 'app', 3) === cards), cards)
  check('银行理财：科技、深色和极简三种方向，第一张和单选一致', cards === 'tech,dark,minimal' && id(banking, 'app') === 'tech' && id(banking, 'app', 2) === 'tech,dark', cards)
  check('未命中题材与类型时也不靠原句轮转', id('小工具', 'app', 3) === id(' 小工具 ！', 'app', 3))
  check('保留分句里明确的偏好，空格隔开的否定句不误吞正向词，且不把否定过的方向补进备选',
    id('不要太暗，要可爱的记账 App', 'app') === 'cute' &&
    id('不要太暗 要可爱的记账 App', 'app') === 'cute' &&
    id('不要 可爱的记账 App', 'app') === 'tech' &&
    !id('不要太暗，要可爱的记账 App', 'app', 3).split(',').includes('dark') &&
    !id('不要太暗 要可爱的记账 App', 'app', 3).split(',').includes('dark') &&
    id('做个跑步 App，不要太可爱', 'app') === 'sport')
  check('优先保留多个题材线索，餐饮、硬件和英文多词各按自己的规则挑选',
    id('银行理财新闻阅读', 'app', 3).split(',').includes('editorial') &&
    id('面馆点单', 'app', 3).split(',').includes('retro') &&
    id('智能 家居', 'embedded', 3) === id('智能家居！', 'embedded', 3) &&
    id('smart home', 'app', 3) === id('smart   home?', 'app', 3))
  const responses = await Promise.all([banking, banking + '!'].map(subject => styleTool.execute({ subject, kind: 'app', count: 3 })))
  check('pick_style 工具：标点变化不影响完整的三方向说明', responses[0].text === responses[1].text)
}
check('要三个方向：三张不同的卡，都不是米色系', three.length === 3 && new Set(three).size === 3 && three.every((x) => !BEIGE.includes(x.id)), three.map((x) => x.id).join())
check('几个方向：变量写在各自页面，选定后才建 tokens.css；一个方向还是先定 tokens.css', /各自页面/.test(pickStyleText('做个记账 App', 'app', 3)) && !/先把这些配色/.test(pickStyleText('做个记账 App', 'app', 3)) && /先把这些配色/.test(pickStyleText('做个记账 App', 'app', 1)))
check('要三个方向：字里分 A、B、C', ['方向 A', '方向 B', '方向 C'].every((x) => pickStyleText('做个记账 App', 'app', 3).includes(x)))
check('方向数夹在 1 到 3', pickStyles('做个记账 App', 'app', 0).length === 1 && pickStyles('做个记账 App', 'app', 9).length === 3 && pickStyles('做个记账 App', 'app', 'x').length === 1)
const en = pickStyleText('A habit tracker app for runners', 'app')
check('英文题目：整段英文', en.startsWith('Sport:') && en.includes('tokens.css') && !/[一-鿿]/.test(en), en)
check('感觉词前面说了不要就不算：不要可爱 / 别做得太复古 / not too cute / 治愈率看板', autoStyle('做个跑步 App，界面不要可爱', 'app')?.id === 'sport' && autoStyle('咖啡店小程序，别做得太复古', 'miniprogram')?.id !== 'retro' && autoStyle('A running app, not too cute', 'app')?.id === 'sport' && autoStyle('肿瘤治愈率看板', 'web')?.id === 'tech' && autoStyle('可爱但不要太幼稚的记账 App', 'app')?.id === 'cute' && autoStyle('治愈系的日记 App', 'app')?.id === 'cute' && ['做个跑步 App，不想要太可爱', '做个跑步 App，界面别走可爱路线', '跑步 App，不要那种很可爱的', 'A running app, not a cute app', 'Running app, nothing cute'].every((x) => autoStyle(x, 'app')?.id === 'sport') && autoStyle('不要太暗，要可爱的记账 App', 'app')?.id === 'cute' && autoStyle('一款不一样的可爱记账 App', 'app')?.id === 'cute' && ['跑步 App，不那么可爱', '跑步 App，没那么可爱', '跑步 App，不希望太可爱', "A running app, I don't want it to look cute"].every((x) => autoStyle(x, 'app')?.id === 'sport') && ['特别可爱的记账 App', '告别拖延的可爱打卡 App', '非常可爱的记账 App', '不要太复杂但要可爱的记账 App'].every((x) => autoStyle(x, 'app')?.id === 'cute') && autoStyle('界面要特别简约的记账 App', 'app')?.id === 'minimal' && autoStyle('跑步 App，不要太可爱或者卡通', 'app')?.id === 'sport' && autoStyle('not cute but minimal', 'app')?.id === 'minimal' && ['跑步 App，不要 cute 的', 'A running app, it isn’t cute', 'A running app that doesn’t look cute'].every((x) => autoStyle(x, 'app')?.id === 'sport') && autoStyle('要 cute 一点的记账 App', 'app')?.id === 'cute' && ['跑步 App，不要太可爱、卡通', '跑步 App，别搞可爱、童趣那套', '跑步 App，不要做成那种特别可爱、卡通的样子', '做个跑步 App，不要做成那种很可爱、很卡通的样子'].every((x) => autoStyle(x, 'app')?.id === 'sport'))
check('工具说明：pick_style 是可选灵感工具，不强压强模型的原创配色', /可选/.test(styleTool.description) && /参考卡/.test(styleTool.description) && /可不调用/.test(styleTool.description), styleTool.description)
check('工具：subject 必填', /不能空/.test((await styleTool.execute({})).text) && /不能空/.test((await styleTool.execute({ subject: '  ' })).text))
check('工具：返回挑好的卡', (await styleTool.execute({ subject: '奶茶店点单小程序', kind: 'miniprogram' })).text.startsWith('活泼年轻——'))
check('像申报书那种图：首页不附卡；pick_style 先说申报书图用炫酷样式、卡照给（「个税申报流程图」这种由模型照卡做）；别的照常只给卡', autoStyle('帮我画课题申报书的技术路线图，课题是《三环联动社区阅读推广模式研究》', 'diagram') === null && /申报书炫酷样式/.test(pickStyleText('课题申报书技术路线图：三环联动社区阅读推广', 'diagram')) && /配色：|Colors:/.test(pickStyleText('课题申报书技术路线图：三环联动社区阅读推广', 'diagram')) && /风格或配色/.test(pickStyleText('课题申报书技术路线图：三环联动社区阅读推广', 'diagram')) && /申报书炫酷样式/.test(pickStyleText('课题申报书技术路线图', '', 3)) && /方向 C/.test(pickStyleText('课题申报书技术路线图', '', 3)) && /proposal style/.test(pickStyleText('A research proposal roadmap', 'diagram')) && /配色：|Colors:/.test(pickStyleText('A research proposal roadmap', 'diagram')) && /申报书炫酷样式/.test(pickStyleText('个人所得税申报流程图', 'diagram')) && /配色：|Colors:/.test(pickStyleText('个人所得税申报流程图', 'diagram')) && /照卡做的那类：先把/.test(pickStyleText('课题申报书技术路线图：三环联动社区阅读推广', 'diagram')) && !/否则：/.test(pickStyleText('课题申报书技术路线图：三环联动社区阅读推广', 'diagram')) && /照卡做的那类：每个方向/.test(pickStyleText('课题申报书技术路线图', '', 3)) && /For the kinds that use the card: put/.test(pickStyleText('A research proposal roadmap', 'diagram')) && /否则：先把/.test(pickStyleText('零基础学 Python 思维导图', 'diagram')) && !/申报书炫酷样式/.test(pickStyleText('零基础学 Python 思维导图', 'diagram')) && !/申报书炫酷样式/.test(pickStyleText('课题申报管理系统', 'web')))
check('DSH 插件：首页不自动挑风格卡（默认用 DSH 的样子）；模型自己调 pick_style 照样给卡、几张都不报错', autoStyle('做一个番茄钟插件', 'dshplugin') === null && [undefined, 1, 2, 3].every((c) => pickStyleText('做一个番茄钟插件', 'dshplugin', c).length > 100))

// ── 嵌入式屏幕：专门的 HMI 风格，不落回白底网页卡 ──
check('嵌入式：首页不附卡（交给 pick_style）', ['智能家居中控屏：空调、灯光、窗帘', '数控机床主轴监控', '病房监护仪', '咖啡机触控屏', '万用表 160x80', '一个设备的触控屏'].every((s) => autoStyle(s, 'embedded') === null))
check('嵌入式：按题材挑 HMI 风格', id('病房监护仪：心电、血氧、血压', 'embedded') === 'hmi-medical' && id('ICU patient monitor', 'embedded') === 'hmi-medical' && id('智能家居中控屏：空调、灯光、窗帘', 'embedded') === 'hmi-smarthome' && id('4 寸方屏温控面板，地暖和新风', 'embedded') === 'hmi-smarthome' && id('A smart thermostat panel', 'embedded') === 'hmi-smarthome' && id('咖啡机触控屏', 'embedded') === 'hmi-appliance' && id('烤箱 480x272 小屏', 'embedded') === 'hmi-appliance' && id('洗衣机面板', 'embedded') === 'hmi-appliance' && id('万用表 160x80 小屏', 'embedded') === 'hmi-oled' && id('手持测温枪 OLED 屏', 'embedded') === 'hmi-oled' && id('240x240 单色屏', 'embedded') === 'hmi-oled' && id('PLC 产线监控', 'embedded') === 'hmi-industrial' && id('CNC 数控机床主轴', 'embedded') === 'hmi-industrial' && id('直流充电桩', 'embedded') === 'hmi-industrial' && id('一个设备的触控屏', 'embedded') === 'hmi-industrial' && id('', 'embedded') === 'hmi-industrial',
  ['病房监护仪', '智能家居', '咖啡机', '万用表', 'PLC', '空'].map((s) => id(s, 'embedded')).join())
const emb3 = pickStyles('病房监护仪：心电、血氧、血压', 'embedded', 3)
check('嵌入式：要三个方向也只在 HMI 风格里拉开，不出白底 tech 卡、不出画不出来的玻璃 / 柔光', emb3.length === 3 && new Set(emb3).size === 3 && emb3.every((x) => EMBEDDED_STYLES.includes(x)) && emb3[0].id === 'hmi-medical' && ['音乐播放器面板', '奶茶店点单', '做个记账工具'].every((s) => pickStyles(s, 'embedded', 3).every((x) => x.id.startsWith('hmi-') && x.id !== 'tech')), emb3.map((x) => x.id).join())
const embT = pickStyleText('病房监护仪：心电、血氧、血压', 'embedded')
const med = EMBEDDED_STYLES.find((x) => x.id === 'hmi-medical')
check('嵌入式：给模型的字带全套 HMI 卡 + 板子的规矩（思源黑体、HMI 范式、find_icons、不套浅染底）', embT.startsWith(`${med.zh}——`) && embT.includes(med.c.bg) && embT.includes(med.nzh) && /use_fonts/.test(embT) && /find_icons/.test(embT) && /浅染圆角底/.test(embT) && /embedded\.md/.test(embT) && !/\btech\b|专业科技/.test(embT), embT.slice(0, 160))
check('嵌入式：英文题目整段英文、三个方向分 A B C', (() => { const t = pickStyleText('A smart thermostat panel', 'embedded', 3); return t.startsWith('Direction A: Smart panel matte:') && /Direction C/.test(t) && /find_icons/.test(t) && !/[一-鿿]/.test(t) })())
check('嵌入式：工具照样返回 HMI 卡', (await styleTool.execute({ subject: '数控机床主轴监控', kind: 'embedded' })).text.startsWith('工控暗钢——'))
const ratio = (a, b) => contrast(parseColor(a), parseColor(b))
const embLow = EMBEDDED_STYLES.flatMap((x) => [['text', 'bg'], ['text', 'surface'], ['muted', 'bg'], ['muted', 'surface'], ['on', 'primary'], ['link', 'bg'], ['link', 'surface']].filter(([a, b]) => ratio(x.c[a], x.c[b]) < 4.5).map(([a, b]) => `${x.id} ${a}/${b}`))
check('嵌入式 HMI 风格：五套、不重名，正文 / 次要字 / 主色上的字 / 链接都 ≥ 4.5:1', EMBEDDED_STYLES.length === 5 && new Set(EMBEDDED_STYLES.map((x) => x.id)).size === 5 && !embLow.length, embLow.join(', '))
check('嵌入式 HMI 风格：板子画得出来（不叠光斑渐变、阴影最多一层、不写毛玻璃）', EMBEDDED_STYLES.every((x) => !x.bgImage && (x.shadow === 'none' || !/,(?![^(]*\))/.test(x.shadow)) && !/inset/.test(x.shadow) && !/毛玻璃|backdrop/.test(x.nzh.replace(/不用毛玻璃|没有毛玻璃/g, '')) ))

check('窄化古典/爵士规则：不抢中医诊所、爵士咖啡馆、新古典建筑；弦乐音乐节三方向也不出赛博；四方向否定不落回被否定卡',
  id('古典中医诊所预约', 'app') === 'fresh' &&
  id('爵士咖啡馆小程序', 'miniprogram') === 'retro' &&
  id('新古典建筑工作室官网', 'web') === 'swiss' &&
  !id('安静的弦乐四重奏音乐节官网', 'web', 3).split(',').includes('cyber') &&
  !id('A quiet string quartet music festival website', 'web', 3).split(',').includes('cyber') &&
  !id('A cozy jazz club website', 'web', 3).split(',').includes('cyber') &&
  pickStyles('不要简约、不要活泼、不要清新、不要暗色的记账 App', 'app', 3).every((x) => !['minimal', 'playful', 'fresh', 'dark', 'cyber'].includes(x.id)),
  [id('古典中医诊所预约', 'app'), id('爵士咖啡馆小程序', 'miniprogram'), id('新古典建筑工作室官网', 'web'), id('安静的弦乐四重奏音乐节官网', 'web', 3), id('不要简约、不要活泼、不要清新、不要暗色的记账 App', 'app', 3)].join(' | '))

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
