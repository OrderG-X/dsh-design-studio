/**
 * 导出 PDF / PPT 的测试（不用开 DSH）：
 *   node test/test-doc.mjs
 *
 * doc.js：读 JPEG 尺寸、PDF 的结构和交叉引用、zip 能解开且校验和对、PPTX 该有的部件和幻灯片尺寸；
 * 接口 /api/doc：存进设计目录的 exports/、同名不覆盖、乱给的东西拒掉。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import zlib from 'node:zlib'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

// HOME 换成临时目录：接口会记会话状态（~/.dsh/cache），别碰真的
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-doc-'))
process.env.HOME = tmp
process.env.USERPROFILE = tmp
const { jpegInfo, makePdf, makePptx, zip, crc32, slideSize, pageLinks, paperPt } = await import('../lib/doc.js')

// 16×8 的 JPEG
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDIooor5E/SD//Z', 'base64')

check('jpegInfo：宽高、通道数', JSON.stringify(jpegInfo(JPG)) === JSON.stringify({ height: 8, width: 16, comps: 3 }), JSON.stringify(jpegInfo(JPG)))
check('jpegInfo：不是 JPEG → null', jpegInfo(Buffer.from('89504e470d0a1a0a', 'hex')) === null && jpegInfo(Buffer.alloc(0)) === null)
check('crc32 标准值', crc32(Buffer.from('123456789')) === 0xcbf43926)

// ── PDF ──
const pdf = makePdf([{ jpg: JPG, w: 390, h: 844 }, { jpg: JPG, w: 1280, h: 720 }], { title: '咖啡外带 App' })
const text = pdf.toString('latin1')
check('PDF：头尾', text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'))
check('PDF：两页，页面大小按 CSS 像素 × 0.75', (text.match(/\/Type \/Page\b/g) || []).length === 2 && text.includes('/MediaBox [0 0 292.5 633]') && text.includes('/MediaBox [0 0 960 540]'))
const xref = Number(/startxref\n(\d+)/.exec(text)[1])
check('PDF：startxref 指到 xref', text.slice(xref, xref + 4) === 'xref')
const offs = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
check('PDF：每个对象的偏移都对得上', offs.length > 0 && offs.every((o, i) => text.slice(o).startsWith(`${i + 1} 0 obj`)), offs.join(','))
check('PDF：JPEG 原样放进去', pdf.includes(JPG) && text.includes('/Filter /DCTDecode') && text.includes('/Width 16 /Height 8'))
check('PDF：中文标题用 UTF-16', /\/Title <FEFF[0-9A-F]+>/.test(text))
let threw = false
try { makePdf([{ jpg: Buffer.from('nope'), w: 1, h: 1 }]) } catch { threw = true }
check('PDF：不是 JPEG 就报错', threw)

// 跳转链接和书签
check('pageLinks：跳到自己、目标不存在、页面外、不是数的都丢掉，越界的裁到页面里',
  JSON.stringify(pageLinks({ w: 100, h: 200, links: [
    { x: 10, y: 20, w: 30, h: 10, to: 1 }, { x: 0, y: 0, w: 5, h: 5, to: 0 }, { x: 0, y: 0, w: 5, h: 5, to: 9 },
    { x: 500, y: 0, w: 5, h: 5, to: 1 }, { x: 'a', y: 0, w: 5, h: 5, to: 1 }, { x: 90, y: 190, w: 40, h: 40, to: 1 },
  ] }, 2, 0)) === JSON.stringify([{ x: 10, y: 20, w: 30, h: 10, to: 1 }, { x: 90, y: 190, w: 10, h: 10, to: 1 }]))
const lp = makePdf([{ jpg: JPG, w: 390, h: 844, title: '首页', links: [{ x: 20, y: 700, w: 350, h: 48, to: 1 }] }, { jpg: JPG, w: 390, h: 844, title: 'Menu' }]).toString('latin1')
const pageObj = (n) => Number(new RegExp(`/Kids \\[(?:\\d+ 0 R ){${n}}(\\d+) 0 R`).exec(lp)[1])
const link = /\/Subtype \/Link \/Rect \[([\d. ]+)\] \/Border \[0 0 0\] \/Dest \[(\d+) 0 R \/Fit\]/.exec(lp)
check('PDF：按钮做成链接，点了跳到第二页（坐标换成 pt、上下翻过来）', link && link[1] === '15 72 277.5 108' && Number(link[2]) === pageObj(1), link && link.slice(1).join(' | '))
check('PDF：第一页登记了这个链接', new RegExp(`${pageObj(0)} 0 obj\\n<< /Type /Page [^\\n]*/Annots \\[\\d+ 0 R\\]`).test(lp))
check('PDF：每屏一条书签，中文名用 UTF-16', /\/Type \/Catalog \/Pages \d+ 0 R \/Outlines \d+ 0 R/.test(lp) && /\/Type \/Outlines [^>]*\/Count 2/.test(lp) && lp.includes('/Title <FEFF99969875> /Parent') && lp.includes('/Title (Menu)'))
// 简历、单据证书（A4 794×1123，横版证书 1123×794）：一屏一页，纸张正好是标准 A4，链接跟着换算
const a4 = makePdf([{ jpg: JPG, w: 794, h: 1123, links: [{ x: 0, y: 1063, w: 794, h: 60, to: 1 }] }, { jpg: JPG, w: 1123, h: 794 }, { jpg: JPG, w: 794, h: 1123 }]).toString('latin1')
check('PDF：简历、证书一屏一页，纸张是标准 A4（竖版、横版）', (a4.match(/\/Type \/Page\b/g) || []).length === 3 && (a4.match(/\/MediaBox \[0 0 595\.28 841\.89\]/g) || []).length === 2 && a4.includes('/MediaBox [0 0 841.89 595.28]') && a4.includes('q 595.28 0 0 841.89 0 0 cm'))
check('PDF：A4 页上的链接按纸张换算', a4.includes('/Rect [0 0 595.28 44.98]'), (a4.match(/\/Rect \[[^\]]+\]/g) || []).join())
check('paperPt：差 1px 也算 A4，别的尺寸照 0.75 算', JSON.stringify(paperPt(795, 1122)) === '[595.28,841.89]' && JSON.stringify(paperPt(1123, 794)) === '[841.89,595.28]' && paperPt(1280, 720) === null && paperPt(1080, 1350) === null)
check('PDF：只有一页不加书签', !makePdf([{ jpg: JPG, w: 10, h: 10, title: 'x' }]).toString('latin1').includes('/Outlines'))

// ── zip ──
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const n = buf.readUInt16LE(end + 10)
  let at = buf.readUInt32LE(end + 16)
  const out = {}
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(at + 10)
    const crc = buf.readUInt32LE(at + 16)
    const size = buf.readUInt32LE(at + 20)
    const nameLen = buf.readUInt16LE(at + 28)
    const local = buf.readUInt32LE(at + 42)
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen)
    const lnl = buf.readUInt16LE(local + 26)
    const body = buf.subarray(local + 30 + lnl, local + 30 + lnl + size)
    const data = method === 8 ? zlib.inflateRawSync(body) : body
    out[name] = { data, crcOk: crc32(data) === crc }
    at += 46 + nameLen
  }
  return out
}
const z = unzip(zip([{ name: 'a.xml', data: '<a>你好</a>' }, { name: 'b.jpeg', data: JPG }]))
check('zip：解得开，校验和对，图片原样存', z['a.xml'].data.toString() === '<a>你好</a>' && z['a.xml'].crcOk && z['b.jpeg'].crcOk && z['b.jpeg'].data.equals(JPG))

// ── PPTX ──
check('幻灯片尺寸：16:9 和 PowerPoint 默认一样', JSON.stringify(slideSize(1280, 720)) === JSON.stringify({ cx: 12192000, cy: 6858000 }))
check('幻灯片尺寸：竖屏按比例，长边 13.333 英寸', JSON.stringify(slideSize(390, 844)) === JSON.stringify({ cx: Math.round(12192000 * 390 / 844), cy: 12192000 }))
const pp = unzip(makePptx([{ jpg: JPG, w: 390, h: 844, title: '登录 & <首页>' }, { jpg: JPG, w: 1280, h: 720, title: '宽的' }], { title: '咖啡', bg: 'f5efe6' }))
const need = ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/media/image1.jpeg', 'docProps/core.xml']
check('PPTX：该有的部件都在，校验和都对', need.every((n) => pp[n]) && Object.values(pp).every((x) => x.crcOk), need.filter((n) => !pp[n]).join(','))
const xml = (n) => pp[n].data.toString('utf8')
check('PPTX：两张幻灯片都登记了', (xml('ppt/presentation.xml').match(/<p:sldId /g) || []).length === 2 && (xml('[Content_Types].xml').match(/slide\d\.xml"/g) || []).length === 2)
check('PPTX：尺寸按第一屏（竖的）', xml('ppt/presentation.xml').includes(`<p:sldSz cx="${Math.round(12192000 * 390 / 844)}" cy="12192000"/>`))
const s2 = xml('ppt/slides/slide2.xml')
const ext = /<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(s2.slice(s2.indexOf('<p:pic>'))).slice(1).map(Number)
check('PPTX：比例不一样的那屏按比例放进去、居中', ext[0] === 0 && Math.abs(ext[1] * 2 + ext[3] - 12192000) <= 1 && Math.abs(ext[2] / ext[3] - 16 / 9) < 0.01, ext.join(','))
check('PPTX：标题转义、留边铺底色', xml('ppt/slides/slide1.xml').includes('name="登录 &amp; &lt;首页&gt;"') && s2.includes('<a:srgbClr val="F5EFE6"/>'))
const lk = unzip(makePptx([{ jpg: JPG, w: 390, h: 844, title: 'A', links: [{ x: 0, y: 422, w: 390, h: 422, to: 2 }, { x: 0, y: 0, w: 10, h: 10, to: 2 }] }, { jpg: JPG, w: 390, h: 844, title: 'B' }, { jpg: JPG, w: 390, h: 844, title: 'C' }]))
const ls1 = lk['ppt/slides/slide1.xml'].data.toString('utf8')
const lr1 = lk['ppt/slides/_rels/slide1.xml.rels'].data.toString('utf8')
const hl = [...ls1.matchAll(/<a:hlinkClick r:id="(rId\d+)" action="ppaction:\/\/hlinksldjump"\/>/g)].map((m) => m[1])
check('PPTX：两个按钮两个透明形状，同一个目标只登记一次关系', hl.length === 2 && hl[0] === 'rId3' && hl[1] === 'rId3' && (lr1.match(/relationships\/slide"/g) || []).length === 1 && lr1.includes('Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide3.xml"'), lr1)
const sp = /<p:sp>.*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>.*?<a:noFill\/><a:ln><a:noFill\/><\/a:ln>/.exec(ls1)
check('PPTX：透明形状盖在下半屏（按比例换算）', sp && Number(sp[1]) === 0 && Math.abs(Number(sp[2]) - 6096000) <= 1 && Math.abs(Number(sp[4]) - 6096000) <= 1, sp && sp.slice(1).join(','))
check('PPTX：没链接的幻灯片没有多余的关系', !lk['ppt/slides/_rels/slide2.xml.rels'].data.toString('utf8').includes('relationships/slide"'))
check('PPTX：每个 XML 收尾对', Object.entries(pp).filter(([n]) => /\.(xml|rels)$/.test(n)).every(([, x]) => /<\/[\w:]+>$|\/>$/.test(x.data.toString('utf8').trim())))

// ── 版面和拼版（issue #10）──
const { layoutSize, sheetsOf } = await import('../lib/doc.js')
check('版面：四种写法，乱写的当没写', JSON.stringify([layoutSize('16:9'), layoutSize('4:3'), layoutSize('A3'), layoutSize('1920x1080'), layoutSize('auto'), layoutSize(''), layoutSize('abc'), layoutSize('100x100'), layoutSize('9000x900')]) === JSON.stringify([[1280, 720], [1280, 960], [1587, 1123], [1920, 1080], null, null, null, null, null]))
const XP = [{ jpg: JPG, w: 390, h: 844, title: '一', links: [{ x: 10, y: 20, w: 100, h: 40, to: 2 }, { x: 0, y: 100, w: 50, h: 50, to: 1 }] }, { jpg: JPG, w: 390, h: 844, title: '二' }, { jpg: JPG, w: 390, h: 844, title: '三', links: [{ x: 5, y: 5, w: 50, h: 50, to: 0 }] }]
const xd = new Date('2026-01-01T00:00:00Z')
check('版面：不选 = 每屏一页、不缩放、不偏移', sheetsOf(XP).every((s, i) => s.W === 390 && s.H === 844 && s.items.length === 1 && s.items[0].i === i && s.items[0].x === 0 && s.items[0].y === 0 && s.items[0].k === 1))
check('版面：写 auto、1 列和不写，文件一模一样', makePdf(XP, { title: 't', layout: 'auto', cols: 1, bg: '112233' }).equals(makePdf(XP, { title: 't' })) && makePptx(XP, { layout: 'auto', cols: 1, date: xd }).equals(makePptx(XP, { date: xd })))
{
  const a = sheetsOf(XP, { layout: '16:9' })[0]
  check('版面 16:9：手机屏整张装下、居中留边', a.W === 1280 && a.H === 720 && Math.abs(a.items[0].k - 720 / 844) < 1e-9 && Math.abs(a.items[0].x - (1280 - 390 * a.items[0].k) / 2) < 1e-9 && a.items[0].y === 0)
  const c = sheetsOf(XP, { cols: 2 })
  check('拼版：两屏一页，单出来的放左边，每格留边', c.length === 2 && c[0].W === 852 && c[0].H === 892 && c[0].items[0].x === 24 && c[0].items[1].x === 438 && c[1].items.length === 1 && c[1].items[0].x === 24)
  const p = makePdf(XP, { layout: '16:9', bg: '112233' }).toString('latin1')
  check('PDF 版面：页面 960×540、三页、铺底色', (p.match(/\/MediaBox \[0 0 960 540\]/g) || []).length === 3 && p.includes('0.067 0.133 0.200 rg 0 0 960 540 re f'))
  const q = makePdf(XP, { cols: 2, bg: '112233' }).toString('latin1')
  const annots = q.match(/\/Subtype \/Link/g) || []
  check('PDF 拼版：两页、一页放两张图、同页的跳转去掉', (q.match(/\/Type \/Page\b/g) || []).length === 2 && /\/XObject << \/Im0 \d+ 0 R \/Im1 \d+ 0 R >>/.test(q) && q.includes('/MediaBox [0 0 639 669]') && annots.length === 2, annots.length)
  check('PDF 拼版：链接坐标跟着图挪（第二格的左边是 438）', q.includes(`/Rect [${(24 + 10) * 0.75} `) && q.includes(`/Rect [${(24 + 5) * 0.75} `))
  check('PDF：没选版面拼版时 bg 不生效', !makePdf(XP, { bg: '112233' }).toString('latin1').includes(' rg '))
  const z = unzip(makePptx(XP, { cols: 2, layout: '16:9', bg: 'ffffff', date: xd }))
  const s1 = z['ppt/slides/slide1.xml'].data.toString('utf8')
  const r1 = z['ppt/slides/_rels/slide1.xml.rels'].data.toString('utf8')
  check('PPT 拼版：两张幻灯片、尺寸 16:9、一张放两张图', !z['ppt/slides/slide3.xml'] && z['ppt/presentation.xml'].data.toString('utf8').includes('<p:sldSz cx="12192000" cy="6858000"/>') && (s1.match(/<p:pic>/g) || []).length === 2 && s1.includes('r:embed="rId2"') && s1.includes('r:embed="rId3"'))
  check('PPT 拼版：图和跳转的关系不撞号', r1.includes('Id="rId2"') && r1.includes('image1.jpeg') && r1.includes('image2.jpeg') && r1.includes('Id="rId4"') && r1.includes('slide2.xml') && s1.includes('<a:hlinkClick r:id="rId4"'))
  const ids = [...s1.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1])
  check('PPT 拼版：形状编号不重复', new Set(ids).size === ids.length, ids.join())
  check('PPT 版面：A3 是实际大小（420×297 毫米）', unzip(makePptx(XP, { layout: 'a3', date: xd }))['ppt/presentation.xml'].data.toString('utf8').includes('<p:sldSz cx="15120000" cy="10692000"/>'))
  check('PPT 版面：4:3 比例', unzip(makePptx(XP, { layout: '4:3', date: xd }))['ppt/presentation.xml'].data.toString('utf8').includes('<p:sldSz cx="12192000" cy="9144000"/>'))
}

// ── 接口 /api/doc ──
const { apply } = await import('../lib/index.js')
const handlers = {}
const ctx = {
  logger: { warn: () => {}, info: () => {} },
  effect: (fn) => { try { return fn() } catch { return () => {} } },
  webServer: { register: (r) => { handlers[r.path] = r.handler; return () => {} }, getOrigin: () => 'http://127.0.0.1:1' },
  tools: { register: () => {} },
  on: () => () => {},
  get: () => null,
  inject: () => {},
}
apply(ctx)
const srv = http.createServer((req, res) => {
  const h = handlers[new URL(req.url, 'http://x').pathname]
  if (h) h(req, res); else { res.writeHead(404); res.end() }
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const call = (name, body) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body)
  const r = http.request({ host: '127.0.0.1', port: srv.address().port, path: '/dsh-design-studio/api/' + name, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
    let acc = ''
    res.on('data', (d) => { acc += d })
    res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(acc || '{}') }))
  })
  r.on('error', reject)
  r.end(data)
})
const site = path.join(tmp, 'site')
fs.mkdirSync(site)
fs.writeFileSync(path.join(site, 'home.html'), '<!doctype html><title>首页</title><p>hi</p>')
const opened = await call('open', { session: 's1', target: site })
check('接口：先打开一个设计目录', opened.status === 200, JSON.stringify(opened.body))
const page = { jpg: JPG.toString('base64'), w: 390, h: 844, title: '首页', links: [{ x: 0, y: 0, w: 100, h: 40, to: 1 }] }
let r = await call('doc', { session: 's1', format: 'pdf', name: '咖啡/外带 App', pages: [page, page] })
check('接口：PDF 存进设计目录的 exports/', r.status === 200 && r.body.path === path.join(site, 'exports', '咖啡-外带-App.pdf') && fs.readFileSync(r.body.path).toString('latin1', 0, 8) === '%PDF-1.4', JSON.stringify(r.body))
r = await call('doc', { session: 's1', format: 'pdf', name: '咖啡/外带 App', pages: [page] })
check('接口：同名不覆盖', r.status === 200 && r.body.path.endsWith('咖啡-外带-App-2.pdf'), JSON.stringify(r.body))
r = await call('doc', { session: 's1', format: 'pptx', name: 'deck', title: '咖啡', bg: 'ffffff', pages: [page] })
check('接口：PPTX', r.status === 200 && r.body.path.endsWith('deck.pptx') && unzip(fs.readFileSync(r.body.path))['ppt/slides/slide1.xml'], JSON.stringify(r.body))
r = await call('doc', { session: 's1', format: 'docx', pages: [page] })
check('接口：不认识的格式拒', r.status === 400)
r = await call('doc', { session: 's1', format: 'pdf', pages: [{ ...page, jpg: Buffer.from('not a jpeg at all').toString('base64') }] })
check('接口：不是 JPEG 拒', r.status === 400)
r = await call('doc', { session: 's1', format: 'pdf', pages: [] })
check('接口：没有页面拒', r.status === 400)
r = await call('doc', { session: 's1', format: 'pdf', name: 'odd', pages: [{ ...page, w: -5, h: 1e9 }] })
r = await call('doc', { session: 's1', format: 'pdf', name: 'moved', target: 'file|/没有这个目录', pages: [page] })
check('接口：导出途中换了设计，不存', r.status === 409 && r.body.error === 'designChanged', JSON.stringify(r.body))
r = await call('doc', { session: 's1', format: 'pdf', name: 'a3', layout: 'a3', cols: 2, bg: 'ffffff', pages: [page, page, page] })
check('接口：版面和拼版传得进去', r.status === 200 && (fs.readFileSync(r.body.path).toString('latin1').match(/\/MediaBox \[0 0 1190\.25 842\.25\]/g) || []).length === 2, JSON.stringify(r.body))
r = await call('doc', { session: 's1', format: 'pdf', pages: [{ ...page, w: 1, h: 1 }] })
check('接口：页面尺寸不像话就按图片的一半算', r.status === 200 && fs.readFileSync(r.body.path).toString('latin1').includes('/MediaBox [0 0 6 3]'), JSON.stringify(r.body))

// ── 分批传（#29：几百屏一次传不动）──
{
  const job = 'job' + Date.now().toString(36)
  const pg = (key, to) => ({ jpg: JPG.toString('base64'), w: 390, h: 844, title: key, key, links: to ? [{ x: 0, y: 0, w: 100, h: 40, key: to }] : [] })
  r = await call('doc', { session: 's1', job, pages: [pg('a.html', 'c.html'), pg('b.html', 'gone.html')] })
  const mid = r
  r = await call('doc', { session: 's1', job, pages: [pg('c.html', 'a.html')], done: true, format: 'pdf', name: 'chunked', target: `file|${site}` })
  const pdf = r.status === 200 ? fs.readFileSync(r.body.path).toString('latin1') : ''
  check('分批传：没 done 的只攒着，最后一批拼成 PDF（3 页）', mid.status === 200 && mid.body.n === 2 && r.status === 200 && (pdf.match(/\/Type \/Page\b/g) || []).length === 3, JSON.stringify([mid.body, r.body]))
  check('分批传：链接按目标屏的 key 换成第几页，没截上的屏的链接去掉', (pdf.match(/\/Subtype \/Link/g) || []).length === 2, String((pdf.match(/\/Subtype \/Link/g) || []).length))
  r = await call('doc', { session: 's1', job, pages: [], done: true, format: 'pdf', name: 'again' })
  check('分批传：拼完 job 就没了（再 done 是空的，拒）', r.status === 400, JSON.stringify(r.body))
  const j2 = 'other' + Date.now().toString(36)
  await call('doc', { session: 's1', job: j2, pages: [pg('a.html')] })
  r = await call('doc', { session: 's2', job: j2, pages: [pg('b.html')], done: true, format: 'pdf' })
  check('分批传：别的会话接不上这个 job', r.status === 400 && r.body.error === 'job', JSON.stringify(r.body))
  r = await call('doc', { session: 's1', job: j2, pages: [{ jpg: 'eHh4' }] })
  check('分批传：中途有一页不是 JPEG → 拒，整份作废', r.status === 400 && (await call('doc', { session: 's1', job: j2, pages: [], done: true, format: 'pdf' })).status === 400)
  const j3 = 'cx' + Date.now().toString(36)
  await call('doc', { session: 's1', job: j3, pages: [pg('a.html')] })
  r = await call('doc', { session: 's2', job: j3, cancel: true })
  const j3Alive = (await call('doc', { session: 's1', job: j3, pages: [], done: true, format: 'pdf', name: 'kept' })).status === 200
  const j4 = 'cy' + Date.now().toString(36)
  await call('doc', { session: 's1', job: j4, pages: [pg('a.html')] })
  r = await call('doc', { session: 's1', job: j4, cancel: true })
  check('分批传：中途换了设计 → 取消，这份作废（别的会话取消不了）', r.status === 200 && j3Alive && (await call('doc', { session: 's1', job: j4, pages: [], done: true, format: 'pdf' })).status === 400)
  const j5 = 'cz' + Date.now().toString(36)
  r = await call('doc', { session: 's1', job: j5, pages: [pg('b.html')], at: 3, done: true, format: 'pdf' })
  check('分批传：前面传过、job 却没了（过期 / 重启）→ 410 jobGone，不拿半截拼', r.status === 410 && r.body.error === 'jobGone', JSON.stringify(r.body))
  const j6 = 'cw' + Date.now().toString(36)
  await call('doc', { session: 's1', job: j6, pages: [pg('a.html'), pg('b.html')], at: 0 })
  r = await call('doc', { session: 's1', job: j6, pages: [pg('c.html')], at: 5, done: true, format: 'pdf' })
  const j6Gone = (await call('doc', { session: 's1', job: j6, pages: [], at: 2, done: true, format: 'pdf' })).status === 410
  check('分批传：页数对不上（丢了一批）→ 409 jobGone，这份作废', r.status === 409 && r.body.error === 'jobGone' && j6Gone, JSON.stringify(r.body))
  const j7 = 'cv' + Date.now().toString(36)
  await call('doc', { session: 's1', job: j7, pages: [pg('a.html')], at: 0 })
  r = await call('doc', { session: 's1', job: j7, pages: [pg('b.html')], at: 1, done: true, format: 'pdf', name: 'counted' })
  check('分批传：带 at、页数对得上 → 照常拼', r.status === 200 && fs.existsSync(r.body.path), JSON.stringify(r.body))
  r = await call('doc', { session: 's1', job: 'bad/../id', pages: [pg('a.html')], format: 'pdf' })
  check('分批传：job 名字不对就当没分批（一次传完的老样子）', r.status === 200 && fs.existsSync(r.body.path), JSON.stringify(r.body))
}

// ── 收起来的屏（#29）：屏多过 60，导出时要把它们也算上 ──
{
  const many = path.join(tmp, 'many')
  fs.mkdirSync(many)
  for (let i = 0; i < 65; i++) {
    const f = path.join(many, `s${String(i).padStart(2, '0')}.html`)
    fs.writeFileSync(f, `<!doctype html><title>第 ${i} 屏</title><p>${i}</p>`)
    const t = new Date(Date.now() - (100 - i) * 1000)
    fs.utimesSync(f, t, t)
  }
  const openedMany = await call('open', { session: 'm1', target: many })
  await call('view', { session: 'm1', targetKey: openedMany.body.targetKey, focus: 's64.html' })
  r = await call('hidden', { session: 'm1' })
  const hid = (r.body.list || []).filter((x) => x.hidden)
  check('收起来的屏：给导出用的全部 65 屏，按先后、带标题和这套设计的 key，最早的 5 屏标着收起来', r.status === 200 && r.body.target === openedMany.body.targetKey && r.body.list.length === 65 && r.body.list[0].key === 's00.html' && r.body.list[0].title === '第 0 屏' && r.body.list[64].key === 's64.html' && hid.length === 5 && hid[4].key === 's04.html', JSON.stringify(r.body).slice(0, 300))
  fs.renameSync(path.join(many, 's02.html'), path.join(many, 's02b.html'))
  r = await call('hidden', { session: 'm1' })
  check('收起来的屏：改了名的马上认（不靠右侧栏记的）', r.body.list.some((x) => x.key === 's02b.html') && !r.body.list.some((x) => x.key === 's02.html') && r.body.list.length === 65, JSON.stringify(r.body.list.slice(0, 6)))
  check('收起来的屏：没超 1000 屏 → cut 是 0', r.body.cut === 0)
  r = await call('style', { session: 'm1', target: `file|${many}`, key: 's63.html', loc: { tag: 'p', n: 0, total: 1, cls: [] }, css: { 'font-size': '20px', color: 'red' }, imp: ['font-size'] })
  const s63 = fs.readFileSync(path.join(many, 's63.html'), 'utf8')
  check('调样式：盖着它的规则带 !important 的那项，行内也带上', r.body.ok && s63.includes('font-size: 20px !important') && s63.includes('color: red') && !s63.includes('red !important'), s63)
  // 保存样式时设计换了（右侧栏带的 target 对不上）→ 不写
  r = await call('style', { session: 'm1', target: 'file|/别的设计', key: 's64.html', loc: { tag: 'p', n: 0, total: 1, cls: [] }, css: { color: 'red' } })
  check('调样式：中途换了设计 → moved，不写', r.status === 200 && r.body.reason === 'moved' && !fs.readFileSync(path.join(many, 's64.html'), 'utf8').includes('style='), JSON.stringify(r.body))
  // 各屏一起改默认勾不勾（#28）：各屏带 .pill 的都是同一种才勾
  fs.writeFileSync(path.join(many, 's10.html'), '<!doctype html><a class="pill on">x</a><a class="pill">y</a>')
  r = await call('sharecheck', { session: 'm1', cls: 'pill', sig: 'A|pill' })
  check('各屏一起改核对：带 .pill 的都是 a（状态 class 不算）→ same', r.status === 200 && r.body.same === true, JSON.stringify(r.body))
  fs.writeFileSync(path.join(many, 's11.html'), '<!doctype html><button class="pill big">x</button>')
  r = await call('sharecheck', { session: 'm1', cls: 'pill', sig: 'A|pill' })
  const diff = r.body.same === false
  r = await call('sharecheck', { session: 'm1', cls: 'nope', sig: 'A|pill' })
  check('各屏一起改核对：别的屏（收起来的也算）有不一样的 → 不勾；没有这个 class 的 → 不勾', diff && r.body.same === false, JSON.stringify(r.body))
  r = await call('sharecheck', { session: 'm1', cls: 'a"b', sig: 'A|pill' })
  check('各屏一起改核对：class 名不像样 → 不勾', r.status === 200 && r.body.same === false)
  // 本页 <style> 同类一起改（第 2 波）：href 是正在改的这一屏 → 写它自己的 <style>；指到别的屏的 HTML → no-rule，一个字不写
  {
    const pgHtml = '<!doctype html><style>.tag{padding:4px}</style><i class="tag">a</i><i class="tag">b</i>'
    fs.writeFileSync(path.join(many, 's12.html'), pgHtml)
    const s13 = '<!doctype html><style>.tag{padding:1px}</style><i class="tag">z</i>'
    fs.writeFileSync(path.join(many, 's13.html'), s13)
    const origin = new URL(openedMany.body.url).origin
    const body = (href, key = 's12.html') => ({ session: 'm1', targetKey: openedMany.body.targetKey, key, loc: { tag: 'i', n: 0, total: 2, cls: ['tag'] }, css: { 'padding-top': '10px' }, name: 'i.tag', rule: { href, sel: '.tag', n: 0, cls: 'tag' } })
    r = await call('style', body(origin + '/s13.html'))
    const away = r.body.reason === 'no-rule' && fs.readFileSync(path.join(many, 's13.html'), 'utf8') === s13 && fs.readFileSync(path.join(many, 's12.html'), 'utf8') === pgHtml
    r = await call('style', body(origin + '/s12.html', '../s12.html'))
    const dotdot = r.body.ok !== true && fs.readFileSync(path.join(many, 's12.html'), 'utf8') === pgHtml
    check('本页同类：规则地址是别的屏的 HTML、key 带路径 → 不写（绝不越界写别的 HTML）', away && dotdot, JSON.stringify(r.body))
    r = await call('style', body(origin + '/s12.html?state=open#top'))
    const now = fs.readFileSync(path.join(many, 's12.html'), 'utf8')
    check('本页同类：规则地址就是正在改的这一屏 → 写进它的 <style>，回执标 page、带本页同类几处', r.body.ok === true && r.body.scope === 'page' && r.body.count === 2 && now === '<!doctype html><style>.tag{padding:4px; padding-top: 10px; }</style><i class="tag">a</i><i class="tag">b</i>', JSON.stringify({ ok: r.body.ok, scope: r.body.scope, count: r.body.count, reason: r.body.reason }) + now)
  }
  // 超过 1000 屏：只给前 1000，cut 说后面有几屏没给（右侧栏提示）
  for (let i = 65; i < 1003; i++) fs.writeFileSync(path.join(many, `t${String(i).padStart(4, '0')}.html`), '<p>x</p>')
  r = await call('hidden', { session: 'm1' })
  check('收起来的屏：超过 1000 屏只给前 1000，cut 说后面有几屏', r.body.list.length === 1000 && r.body.cut === 3, `${r.body.list.length} ${r.body.cut}`)
  r = await call('hidden', { session: 's1' })
  check('收起来的屏：没收起来的给空', r.status === 200 && r.body.list.length === 0)
  // 刚加的屏目录监听还没报上来（右侧栏以为没收起来的）：导出前问，现扫目录的也给
  fs.writeFileSync(path.join(site, 'zz-new.html'), '<!doctype html><title>新屏</title>')
  r = await call('hidden', { session: 's1' })
  check('收起来的屏：刚加的屏还没监听到 → 现扫目录也给（排在后面），导出不漏', r.body.list.length === 2 && r.body.list[0].key === 'home.html' && r.body.list[1].key === 'zz-new.html' && r.body.list[1].hidden === true, JSON.stringify(r.body))
}

srv.close()
try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
