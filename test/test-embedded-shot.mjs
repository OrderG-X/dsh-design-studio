/**
 * 嵌入式工程在电脑上出图（embedded-shot.js）：
 *   node test/test-embedded-shot.mjs
 *
 * 总会跑：工程的 lv_conf.h → 电脑上用的 lv_conf.h（板子上的内存地址、时钟、DMA2D、系统、段属性不搬）；工程目录当 compare_design 的地址；
 *        PlatformIO 下到 .pio/libdeps 的 LVGL 也认得出
 * 有 LVGL 源码（环境变量 DSH_TEST_LVGL9 / DSH_TEST_LVGL8 指向 LVGL 目录）且有 gcc / clang 时：真编一个小界面，看出的图对不对、各种出错说得清；
 *   再有 Chrome 时走一遍 compare_design（url 填工程目录）
 * 有装了 PySide6 的 Python（DSH_PYSIDE_PYTHON 或 python3）时：QML 出图、没写 devShow 时说清楚
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { desktopConf, resolvedConf, findCompiler, findPySide, renderLvgl, renderQml, renderEmbedded, embeddedTarget } from '../lib/embedded-shot.js'
import { detectEmbeddedProject, lvglA8Source } from '../lib/handoff-embedded.js'
import { implUrl, handoffScreens } from '../lib/handoff.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-emb-shot-')))
const put = (root, files) => { for (const [rel, text] of Object.entries(files)) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) } return root }

// ── lv_conf.h：只搬画面相关的 ──
{
  const board8 = [
    '#if 1', '#ifndef LV_CONF_H', '#define LV_CONF_H', '#include <stdint.h>', '#include "stm32f4xx_hal.h"',
    '#define LV_COLOR_DEPTH 16', '#define LV_COLOR_16_SWAP 1', '#define LV_MEM_CUSTOM 0', '#define LV_MEM_SIZE (48U * 1024U)', '#define LV_MEM_ADR 0xC0000000',
    '#define LV_TICK_CUSTOM 1', '#define LV_TICK_CUSTOM_INCLUDE "stm32f4xx_hal.h"', '#define LV_TICK_CUSTOM_SYS_TIME_EXPR (HAL_GetTick())',
    '#define LV_USE_GPU_STM32_DMA2D 1', '#define LV_GPU_DMA2D_CMSIS_INCLUDE "stm32f429xx.h"', '#define LV_ATTRIBUTE_LARGE_CONST __attribute__((section(".ExtFlash")))',
    '#define LV_USE_LOG 1', '#define LV_LOG_PRINTF 1', '#define LV_USE_PERF_MONITOR 1', '#define LV_FONT_MONTSERRAT_24 1  /* 大号字 */', '#define LV_FONT_DEFAULT &lv_font_montserrat_24',
    '#define LV_DRAW_COMPLEX 0', '#define LV_USE_CHART 0', '#define LV_FONT_CUSTOM_DECLARE LV_FONT_DECLARE(ui_font_16)', '#endif', '#endif',
  ].join('\n')
  const c8 = desktopConf(board8, 8)
  check('电脑上的 lv_conf.h（8.x）：搬颜色深度 / 交换、字体、绘制、控件开关',
    ['#define LV_COLOR_DEPTH 16', '#define LV_COLOR_16_SWAP 1', '#define LV_FONT_MONTSERRAT_24 1', '#define LV_FONT_DEFAULT &lv_font_montserrat_24', '#define LV_DRAW_COMPLEX 0', '#define LV_USE_CHART 0', '#define LV_FONT_CUSTOM_DECLARE LV_FONT_DECLARE(ui_font_16)'].every((l) => c8.includes(l)), c8)
  check('电脑上的 lv_conf.h（8.x）：内存地址、HAL 时钟、DMA2D、段属性、日志、性能监视都不搬，内存改用 malloc',
    !/0xC0000000|HAL_GetTick|stm32f|ExtFlash|LV_LOG_PRINTF|LV_MEM_SIZE/.test(c8) && c8.includes('#define LV_MEM_CUSTOM 1') && c8.includes('#define LV_TICK_CUSTOM 0') &&
    c8.includes('#define LV_USE_GPU_STM32_DMA2D 0') && c8.includes('#define LV_USE_PERF_MONITOR 0') && !c8.includes('#define LV_USE_PERF_MONITOR 1'), c8)
  const board9 = [
    '#define LV_COLOR_DEPTH 16', '#define LV_USE_OS LV_OS_FREERTOS', '#define LV_USE_STDLIB_MALLOC LV_STDLIB_BUILTIN', '#define LV_MEM_SIZE (64 * 1024U)',
    '#define LV_MEM_POOL_INCLUDE "board_mem.h"', '#define LV_USE_DRAW_DMA2D 1', '#define LV_DRAW_DMA2D_HAL_INCLUDE "stm32f7xx_hal.h"', '#define LV_USE_ST_LTDC 1',
    '#define LV_USE_SYSMON 1', '#define LV_USE_FS_FATFS 1', '#define LV_USE_FREETYPE 1', '#define LV_FONT_MONTSERRAT_20 1', '#define LV_DRAW_SW_COMPLEX 1', '#define LV_USE_STDLIB_SPRINTF LV_STDLIB_BUILTIN',
  ].join('\n')
  const c9 = desktopConf(board9, 9)
  check('电脑上的 lv_conf.h（9.x）：RTOS、DMA2D、LTDC、文件系统、FreeType、内存池都不搬，用 C 库的 malloc；sprintf 照板子',
    !/FREERTOS|DMA2D_HAL|board_mem|LV_USE_ST_LTDC|LV_USE_FS_FATFS|LV_USE_FREETYPE|LV_MEM_SIZE/.test(c9) && c9.includes('#define LV_USE_OS LV_OS_NONE') &&
    c9.includes('#define LV_USE_STDLIB_MALLOC LV_STDLIB_CLIB') && c9.includes('#define LV_FONT_MONTSERRAT_20 1') && c9.includes('#define LV_DRAW_SW_COMPLEX 1') &&
    c9.includes('#define LV_USE_STDLIB_SPRINTF LV_STDLIB_BUILTIN') && c9.includes('#define LV_USE_SYSMON 0'), c9)
  check('电脑上的 lv_conf.h：工程没有 lv_conf.h 时用 16 位色', desktopConf('', 9).includes('#define LV_COLOR_DEPTH 16'))
}

// ── lv_conf.h 里的 #if / #else：交给预处理器按真的算 ──
{
  const cc0 = findCompiler()
  if (!cc0) console.log('- 跳过 lv_conf.h 展开（没有 C 编译器）')
  else {
    const fakeLv = put(path.join(tmp, 'fake-lvgl'), { 'src/lv_conf_internal.h': '#define LV_OS_NONE 0\n#define LV_OS_FREERTOS 2\n#define LV_STDLIB_BUILTIN 0\n#include "lv_conf.h"\n' })
    const conf = [
      '#if 1', '#ifndef LV_CONF_H', '#define LV_CONF_H', '#include "board_config.h"', '#include <stdint.h>',
      '#if 0', '#define LV_COLOR_DEPTH 32', '#else', '#define LV_COLOR_DEPTH 16', '#endif',
      '#define LV_USE_OS LV_OS_FREERTOS',
      '#if LV_USE_OS == LV_OS_NONE', '#define LV_FONT_MONTSERRAT_48 1', '#else', '#define LV_FONT_MONTSERRAT_20 1', '#endif',
      '#ifdef BOARD_BIG', '#define LV_USE_CHART 1', '#endif', '#endif', '#endif',
    ].join('\n')
    const got = await resolvedConf(cc0, conf, fakeLv)
    const c = desktopConf(got ?? '', 9)
    check('lv_conf.h：#if 0 / #else 里只取生效的那支（16 位色），LVGL 的常量先补上再判断（RTOS 那支的 20 号字），板子头文件去掉照样展开',
      got != null && c.includes('#define LV_COLOR_DEPTH 16') && !c.includes('LV_COLOR_DEPTH 32') && c.includes('#define LV_FONT_MONTSERRAT_20 1') && !c.includes('MONTSERRAT_48') && !c.includes('LV_USE_CHART') && !c.includes('LV_OS_FREERTOS'), String(got) + '\n---\n' + c)
  }
}

// ── 认工程：.pio 里的 LVGL；工程目录当比对地址 ──
{
  const pio = put(path.join(tmp, 'pio'), {
    'platformio.ini': '[env:esp]\nlib_deps = lvgl/lvgl@^8.3.11\n',
    '.pio/libdeps/esp/lvgl/lv_version.h': '#define LVGL_VERSION_MAJOR 8\n#define LVGL_VERSION_MINOR 3\n#define LVGL_VERSION_PATCH 11\n',
    '.pio/build/esp/lvgl/lv_version.h': '#define LVGL_VERSION_MAJOR 7\n#define LVGL_VERSION_MINOR 0\n',
    'include/lv_conf.h': '#define LV_COLOR_DEPTH 16\n',
    'ui/ui.c': '',
  })
  const p = detectEmbeddedProject(pio)
  check('认工程：PlatformIO 下到 .pio/libdeps 的 LVGL 也认得（.pio/build 里的不算）',
    p?.lvgl?.major === 8 && p.lvgl.minor === 3 && p.lvgl.at === '.pio/libdeps/esp/lvgl' && p.lvgl.conf === 'include/lv_conf.h', JSON.stringify(p))
  check('比对地址：LVGL 工程目录（没有 index.html）就用这个目录', implUrl(pio, tmp) === new URL('file://' + (process.platform === 'win32' ? '/' : '') + pio.split(path.sep).join('/')).href, implUrl(pio, tmp))
  const qml = put(path.join(tmp, 'qt'), { 'qml/Main.qml': 'import QtQuick\nWindow {}\n' })
  check('比对地址：只有 qml/Main.qml 的目录也认成 QML 工程', embeddedTarget(qml)?.framework === 'qml' && /^file:/.test(implUrl(qml, tmp)))
  const plain = put(path.join(tmp, 'plain'), { 'a.txt': '' })
  let err = ''
  try { implUrl(plain, tmp) } catch (e) { err = e.message }
  check('比对地址：普通文件夹还是说要 index.html，并提 LVGL / QML 给工程目录', /index\.html/.test(err) && /LVGL \/ QML 给工程目录/.test(err), err)
  const r = await renderEmbedded({ dir: plain, w: 320, h: 240, screen: 'home', out: path.join(tmp, 'x.bmp') }, { workspace: tmp })
  check('出图：不是嵌入式工程就说清楚', /不像 LVGL \/ QML 工程/.test(r.error || ''), JSON.stringify(r))
}

// No compiler or Qt installation is needed to exercise the permission boundary.
{
  const { withProjectCopy, createRenderConsent } = await import('../lib/embedded-trust.js')
  const { compareTool, studio } = await import('../lib/index.js')
  const dir = put(path.join(tmp, 'mixed'), { 'qml/Main.qml': 'import QtQuick\nItem {}', 'index.html': '<p>docs</p>' })
  const doc = path.join(dir, 'index.html')
  check('混合工程：嵌入式按工程出图，显式 HTML 和网页设计按网页比', implUrl(dir,tmp,'embedded') !== implUrl(doc,tmp,'embedded') && implUrl(dir,tmp,'web') === implUrl(doc,tmp,'embedded'))
  const args = { dir, w: 480, h: 272, screen: 'home', state: 'alarm', out: path.join(tmp, 'never.png') }
  const consent = createRenderConsent()
  const scope = ['session', 'design', 'home.html']
  const capture = () => withProjectCopy(dir, tmp, async project => ({ dir: project.dir, fingerprint: project.fingerprint }))
  const first = await capture()
  const pending = consent(first, scope)
  check('同意绑定工程、会话和指纹', !pending.allowed && !consent(first, ['other'], pending.ticket).allowed && consent(first,scope,pending.ticket).allowed && consent(first,scope).allowed)
  put(dir, { 'qml/Main.qml': 'import QtQuick\nItem { width: 480 }' })
  const changed = await capture()
  check('内容改变后必须重新确认', !consent(changed,scope,pending.ticket).allowed)
  const denied = await renderEmbedded(args, { workspace: tmp, authorize: async () => ({ allowed: false }) })
  check('未获同意不出图', denied.error.includes('需要你在设计台里确认') && !fs.existsSync(args.out))
  const outside = await renderEmbedded(args, { workspace: path.join(tmp,'plain'), authorize: () => { throw Error('unexpected') } })
  check('工作区外拒绝，先于审批', outside.error.includes('当前工作区'))
  const linked = path.join(tmp,'mixed','other')
  fs.symlinkSync(path.join(tmp,'plain'), linked)
  const escaped = await renderEmbedded(args, { workspace: tmp })
  check('工程内指向外部的链接不能作为已确认的输入', escaped.error.includes('工程链接指向'))
  fs.unlinkSync(linked)
  const lv = await renderEmbedded({ ...args, dir:path.join(tmp,'pio'), w:4097 }, { workspace:tmp })
  check('超过 LVGL 出图上限时给出具体尺寸', lv.error.includes('4096×4096'))
  const prev = { tracker: studio.tracker, browser: studio.browser, queueRender: studio.queueRender }
  const screen = put(path.join(tmp,'approval-design'), { 'home.html':'<meta name="dsh-design" content="embedded 480x272">' })
  const snap = { target:{ kind:'file', file:path.join(screen,'home.html'), root:screen }, url:'http://localhost:8000/home.html', origin:'http://localhost:8000', focus:'home.html', kind:'embedded' }
  const exec = { agent:{session:{id:'test',header:{cwd:tmp}}}, callId:'test' }
  try {
    studio.tracker = { snapshot:() => snap, cwdOf:() => tmp }
    studio.browser = { available:() => true }
    let ask
    const queued = []
    studio.queueRender = (...args) => queued.push(args)
    const host = { get:key => key === 'approval' ? { request: async req => { ask = req; return 'rejected' } } : null }
    const denied = await compareTool.execute({ url:dir, ticket:pending.ticket },exec,host)
    check('宿主已拒绝时面板不再发起审批', queued.length === 0)
    const noHost = await compareTool.execute({ url:dir, allowed:true },exec)
    check('宿主缺少审批时面板收到绑定的目录、参数与确认请求', queued.length === 1 && queued[0][2].screen === 'home.html' && queued[0][3].dir === fs.realpathSync(dir) && !!queued[0][3].ticket)
    check('模型只通过宿主审批，拒绝和缺少答复都不执行', ask?.agent === exec.agent && ask.reason.includes(dir) && ask.reason.includes('qml_shot.py') && [denied,noHost].every(r => r.text === '需要你在设计台里确认后才能出图'))
  } finally { Object.assign(studio, prev) }
}

// ── 真编 LVGL ──
const bmpPixel = (file, x, y) => {
  const b = fs.readFileSync(file)
  const w = b.readInt32LE(18)
  const h = b.readInt32LE(22)
  const row = (w * 3 + 3) & ~3
  const o = 54 + (h - 1 - y) * row + x * 3
  return [b[o + 2], b[o + 1], b[o]]
}
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 10)
const UI = {
  'ui/ui.h': '#ifndef UI_H\n#define UI_H\nvoid ui_init(void);\nvoid ui_show(int second, int alarm);\n#endif\n',
  'ui/ui.c': [
    '#include "lvgl.h"', '#include "ui.h"',
    '#if LVGL_VERSION_MAJOR >= 9', '#define LOAD lv_screen_load', '#else', '#define LOAD lv_scr_load', '#endif',
    'static lv_obj_t * scr[2];',
    'void ui_init(void) {',
    '  for(int i = 0; i < 2; i++) { scr[i] = lv_obj_create(NULL); lv_obj_set_style_bg_color(scr[i], lv_color_hex(i ? 0x0000FF : 0x00FF00), 0); lv_obj_set_style_bg_opa(scr[i], LV_OPA_COVER, 0); }',
    '  lv_obj_t * box = lv_obj_create(scr[0]); lv_obj_set_pos(box, 10, 10); lv_obj_set_size(box, 100, 50);',
    '  lv_obj_set_style_bg_color(box, lv_color_hex(0xFFFFFF), 0); lv_obj_set_style_bg_opa(box, LV_OPA_COVER, 0); lv_obj_set_style_border_width(box, 0, 0); lv_obj_set_style_radius(box, 0, 0); lv_obj_set_style_shadow_width(box, 0, 0);',
    '  LOAD(scr[0]);',
    '}',
    'void ui_show(int second, int alarm) { LOAD(scr[second]); if(alarm) lv_obj_set_style_bg_color(scr[second], lv_color_hex(0xFF0000), 0); }',
  ].join('\n'),
  'ui/tools/ui_dev.c': '#include <string.h>\n#include "ui.h"\nvoid ui_dev_show(const char * screen, const char * state) { ui_show(strcmp(screen, "second") == 0, strcmp(state, "alarm") == 0); }\n',
  // 模型自己写过的出图程序（带 main）：插件不编它
  'ui/tools/shot.c': 'int main(void) { return 1; }\n',
}
const cc = findCompiler()
for (const [major, env] of [[9, 'DSH_TEST_LVGL9'], [8, 'DSH_TEST_LVGL8']]) {
  const lvgl = process.env[env]
  if (!lvgl || !fs.existsSync(path.join(lvgl, 'lvgl.h')) || !cc) {
    console.log(`- 跳过 LVGL ${major}.x 真编（${!cc ? '没有 C 编译器' : `没设 ${env}`}）`)
    continue
  }
  const dir = put(path.join(tmp, 'lv' + major), UI)
  const project = { lvgl: { major, minor: 0, patch: 0, at: lvgl, conf: '' } }
  const out = (n) => path.join(tmp, 'shots', `lv${major}-${n}.bmp`)
  const a = await renderLvgl({ dir, project, w: 320, h: 240, screen: 'home', out: out('home') })
  check(`LVGL ${major}.x：编好出图，背景绿、左上角白块（ui/tools/ 里别的出图程序不编）`,
    a.file && near(bmpPixel(a.file, 200, 200), [0, 255, 0]) && near(bmpPixel(a.file, 50, 30), [255, 255, 255]), JSON.stringify(a))
  const b = await renderLvgl({ dir, project, w: 320, h: 240, screen: 'second', state: 'alarm', out: out('alarm') })
  check(`LVGL ${major}.x：屏和状态传给 ui_dev_show（第二屏的报警状态是红的），LVGL 库用缓存`,
    b.file && near(bmpPixel(b.file, 100, 100), [255, 0, 0]) && b.built === false, JSON.stringify(b))
  const hasSwapped = major >= 9 && ['src/misc/lv_color.h', 'include/lvgl/draw/lv_color.h'].some(header => {
    const file = path.join(lvgl, header)
    return fs.existsSync(file) && /\bLV_COLOR_FORMAT_RGB565_SWAPPED\b/.test(fs.readFileSync(file, 'utf8'))
  })
  if (hasSwapped) {
    put(dir, { 'ui/tools/ui_dev.c': UI['ui/tools/ui_dev.c'].replace('void ui_dev_show(const char * screen, const char * state) {', '#include "lvgl.h"\nvoid ui_dev_show(const char * screen, const char * state) { lv_display_set_color_format(lv_display_get_default(), LV_COLOR_FORMAT_RGB565_SWAPPED);') })
    const sw = await renderLvgl({ dir, project, w: 320, h: 240, screen: 'second', state: 'alarm', out: out('swapped') })
    check(`LVGL ${major}.x：显示是高低字节交换的 RGB565（SPI 屏）时颜色也解对（还是红的）`, sw.file && near(bmpPixel(sw.file, 100, 100), [255, 0, 0]), JSON.stringify(sw) + (sw.file ? JSON.stringify(bmpPixel(sw.file, 100, 100)) : ''))
    put(dir, { 'ui/tools/ui_dev.c': UI['ui/tools/ui_dev.c'] })
  }
  fs.renameSync(path.join(dir, 'ui/tools/ui_dev.c'), path.join(dir, 'ui/tools/ui_dev.txt'))
  const c = await renderLvgl({ dir, project, w: 320, h: 240, screen: 'home', out: out('x') })
  check(`LVGL ${major}.x：没写 ui/tools/ui_dev.c 时说要写什么`, /ui\/tools\/ui_dev\.c/.test(c.error || '') && /ui_dev_show/.test(c.error), JSON.stringify(c))
  fs.writeFileSync(path.join(dir, 'ui/tools/ui_dev.c'), 'void ui_dev_other(void) {}\n')
  const d = await renderLvgl({ dir, project, w: 320, h: 240, screen: 'home', out: out('x') })
  check(`LVGL ${major}.x：ui_dev.c 里没有 ui_dev_show 时，链接错误说成人话`, /链接时找不到 ui_dev_show/.test(d.error || ''), JSON.stringify(d))
  fs.renameSync(path.join(dir, 'ui/tools/ui_dev.txt'), path.join(dir, 'ui/tools/ui_dev.c'))
  put(dir, { 'ui/screens/bad.c': '#include "lvgl.h"\nvoid bad(void) { lv_obj_t * o = lv_no_such_function(); }\n' })
  const e = await renderLvgl({ dir, project, w: 320, h: 240, screen: 'home', out: out('x') })
  check(`LVGL ${major}.x：编译出错时说是哪个文件、哪一行`, /编译 ui\/screens\/bad\.c 出错/.test(e.error || '') && /bad\.c:\d+/.test(e.error), JSON.stringify(e))
  fs.rmSync(path.join(dir, 'ui/screens/bad.c'))
  // 交接导出的单色图标（A8 C 数组）：真编进去，照交接说明设 recolor + recolor_opa，画出来是那个颜色、半透明处混一半
  {
    const alpha = Buffer.alloc(16 * 16)
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) alpha[y * 16 + x] = x < 8 ? 255 : x < 12 ? 128 : 0
    const v9 = major >= 9
    const icDir = put(path.join(tmp, 'ic' + major), {
      'ui/assets/images/icon_t_16x16.c': lvglA8Source('icon_t_16x16', 16, 16, alpha, major),
      'ui/ui.c': ['#include "lvgl.h"', v9 ? 'LV_IMAGE_DECLARE(icon_t_16x16);' : 'LV_IMG_DECLARE(icon_t_16x16);', 'void ui_init(void) {',
        `  lv_obj_t * s = ${v9 ? 'lv_screen_active()' : 'lv_scr_act()'}; lv_obj_set_style_bg_color(s, lv_color_hex(0xFFFFFF), 0); lv_obj_set_style_bg_opa(s, LV_OPA_COVER, 0);`,
        `  lv_obj_t * ic = ${v9 ? 'lv_image_create(s); lv_image_set_src(ic, &icon_t_16x16)' : 'lv_img_create(s); lv_img_set_src(ic, &icon_t_16x16)'}; lv_obj_set_pos(ic, 10, 10);`,
        `  lv_obj_set_style_${v9 ? 'image' : 'img'}_recolor(ic, lv_color_hex(0xFF0000), 0); lv_obj_set_style_${v9 ? 'image' : 'img'}_recolor_opa(ic, LV_OPA_COVER, 0);`, '}'].join('\n'),
      'ui/tools/ui_dev.c': 'void ui_dev_show(const char * s, const char * t) { (void)s; (void)t; }\n',
    })
    const g = await renderLvgl({ dir: icDir, project, w: 64, h: 40, screen: 'x', out: out('icon') })
    const px = g.file ? [bmpPixel(g.file, 12, 15), bmpPixel(g.file, 20, 15), bmpPixel(g.file, 24, 15)] : []
    check(`LVGL ${major}.x：交接导出的单色图标 C 数组编得过，着色后实心处是那个颜色、半透明处混一半、透明处露底`,
      g.file && near(px[0], [255, 0, 0]) && near(px[1], [255, 127, 127]) && near(px[2], [255, 255, 255]), JSON.stringify(g) + JSON.stringify(px))
  }
}

// ── 真跑 QML ──
const py = await findPySide()
if (!py) console.log('- 跳过 QML 出图（没有装了 PySide6 的 Python；可设 DSH_PYSIDE_PYTHON）')
else {
  const qmlPixel = (file, x, y) => execFileSync(py.bin, [...py.pre, '-c', 'import sys\nfrom PySide6.QtGui import QImage\nc = QImage(sys.argv[1]).pixelColor(int(sys.argv[2]), int(sys.argv[3]))\nprint(c.red(), c.green(), c.blue())', file, String(x), String(y)], { encoding: 'utf8' }).trim().split(' ').map(Number)
  const dir = put(path.join(tmp, 'q'), {
    'qml/Main.qml': 'import QtQuick\nWindow {\n  id: root; width: 320; height: 240; visible: true; color: "#00ff00"\n  function devShow(screen, state) { root.color = state === "alarm" ? "#ff0000" : screen === "second" ? "#0000ff" : "#00ff00" }\n}\n',
  })
  const a = await renderQml({ dir, w: 320, h: 240, screen: 'second', state: 'alarm', out: path.join(tmp, 'shots', 'q.png') })
  check('QML：离屏出图，屏和状态传给 devShow（报警是红的）', a.file && near(qmlPixel(a.file, 100, 100), [255, 0, 0]), JSON.stringify(a))
  const b = await renderQml({ dir, w: 320, h: 240, screen: 'second', out: path.join(tmp, 'shots', 'q2.png') })
  check('QML：没给状态时传空字符串（第二屏是蓝的）', b.file && near(qmlPixel(b.file, 100, 100), [0, 0, 255]), JSON.stringify(b))
  put(dir, { 'qml/Main.qml': 'import QtQuick\nWindow { width: 320; height: 240; visible: true }\n' })
  const c = await renderQml({ dir, w: 320, h: 240, screen: 'home', out: path.join(tmp, 'shots', 'q3.png') })
  check('QML：根窗口没有 devShow 时说要加什么', /没有 devShow/.test(c.error || ''), JSON.stringify(c))
  put(dir, { 'qml/Main.qml': 'import QtQuick\nWindow { width: 320; height: 240; visible: true; Rectangle { colour: "red" } }\n' })
  const d = await renderQml({ dir, w: 320, h: 240, screen: 'home', out: path.join(tmp, 'shots', 'q4.png') })
  check('QML：加载出错时把 QML 的报错带回来', /QML 没出成图/.test(d.error || '') && /colour/.test(d.error), JSON.stringify(d))
}

// ── 面板补图：截图被清掉后重比，沿用上次比的设置 ──
{
  const { implRefill } = await import('../lib/index.js')
  const rec = { url: 'file:///p', size: [480, 272], at: 'bottom', dark: true, whole: true, state: 'alarm', by: 'model' }
  const a = implRefill(rec, 'file:///p', 'home.html', 'alarm')
  check('面板补图：沿用上次比的尺寸、深色、整页、对齐、状态，谁比的不改', Array.isArray(a.args.size) && a.args.size.join('x') === '480x272' && a.args.dark === true && a.args.whole === true && a.args.at === 'bottom' && a.args.state === 'alarm' && a.by === 'model' && a.sizeGiven === true, JSON.stringify(a))
  check('面板补图：首次填目录用正在看的报警态；切回默认不沿用历史报警态', implRefill(null, rec.url, 'home.html', 'alarm').args.state === 'alarm' && implRefill(rec, rec.url, 'home.html', '').args.state === '')
  const small = implRefill({ ...rec, size: [128, 128] }, 'file:///p', 'home.html')
  check('面板补图：128×128 这类小屏尺寸原样带上（不走文字尺寸的下限）', Array.isArray(small.args.size) && small.args.size.join('x') === '128x128' && small.sizeGiven, JSON.stringify(small))
  const b = implRefill(rec, 'file:///other', 'home.html')
  check('面板补图：换了地址就用默认设置', b.args.size === '' && b.args.dark === undefined && b.args.state === '' && b.by === 'user' && b.sizeGiven === false, JSON.stringify(b))
}

// ── compare_design：url 填工程目录 ──
{
  const lvgl = process.env.DSH_TEST_LVGL9 || process.env.DSH_TEST_LVGL8
  const { findBrowser, createBrowser } = await import('../lib/browser.js')
  const bin = findBrowser()
  if (!lvgl || !cc || !bin) console.log('- 跳过 compare_design 填工程目录（要 LVGL 源码、C 编译器和 Chrome）')
  else {
    const { compareTool, studio } = await import('../lib/index.js')
    const { createHub } = await import('../lib/serve.js')
    const major = process.env.DSH_TEST_LVGL9 ? 9 : 8
    const design = put(path.join(tmp, 'design'), {
      'home.html': '<!doctype html><html><head><meta charset="utf-8"><meta name="dsh-states" content="normal:正常, alarm:报警"></head><body style="margin:0;background:#00ff00"><div style="position:absolute;left:10px;top:10px;width:100px;height:50px;background:#fff"></div></body></html>',
    })
    const proj = put(path.join(tmp, 'proj'), { ...UI, 'lv_conf.h': '#define LV_COLOR_DEPTH 16\n' })
    const hub = createHub({ parents: () => [] })
    const browser = createBrowser({ bin })
    const prev = { tracker: studio.tracker, browser: studio.browser, impl: studio.impl }
    try {
      const entry = await hub.open({ kind: 'file', root: design })
      const snapshot = { target: { kind: 'file', root: design, file: path.join(design, 'home.html') }, screens: handoffScreens(design, entry.origin), origin: entry.origin, url: entry.origin + '/home.html', focus: 'home.html', kind: 'embedded', size: [320, 240] }
      studio.tracker = { snapshot: () => snapshot, stateOf: () => snapshot, cwdOf: () => tmp, versions: () => [], markHandoff: () => {} }
      studio.browser = browser
      studio.impl = null
      const exec = { agent: { session: { id: 'emb-shot', header: { cwd: tmp } } } }
      // 真工程里 LVGL 在工程目录下的 lvgl/：拷一份进来（不拷测试、文档、示例）
      fs.cpSync(lvgl, path.join(proj, 'lvgl'), { recursive: true, filter: (src) => !/[\\/](?:tests|docs|examples|demos|\.git)$/.test(src) })
      const t = embeddedTarget(proj)
      check('compare_design 准备：工程目录认成 LVGL', t?.framework === 'lvgl' && t.project.lvgl.major === major, JSON.stringify(t))
      const ctx = { get: key => key === 'approval' ? { request: async () => 'allowed-once' } : null }
      const r = await compareTool.execute({ url: proj, screen: 'home', size: '320x240' }, exec, ctx)
      check('compare_design：url 填工程目录 → 插件编好出图再比，和设计一样', /在电脑上编好出了图/.test(r.text) && /基本一致|一致/.test(r.text), r.text.slice(0, 600))
      const s = await compareTool.execute({ url: proj, screen: 'home', size: '320x240', state: 'alarm' }, exec, ctx)
      check('compare_design：state 传给 ui_dev_show（报警状态整屏是红的，和设计的报警状态不一样 → 差很多）', /在电脑上编好出了图/.test(s.text) && !/基本一致/.test(s.text), s.text.slice(0, 600))
      const fileOf = (x) => (/出了图[^：]*：(\S+\.bmp)/.exec(x) || [])[1] || ''
      const r2 = await compareTool.execute({ url: proj, screen: 'home', size: '320x240' }, exec, ctx)
      const f1 = fileOf(r.text), f2 = fileOf(r2.text), fa = fileOf(s.text)
      check('compare_design：每次出图用自己的文件（同屏再比、带状态的都不覆盖前一张）', f1 && f2 && fa && new Set([f1, f2, fa]).size === 3 && fs.existsSync(f1) && fs.existsSync(f2) && fs.existsSync(fa), [f1, f2, fa].join('\n'))
      const bad = await compareTool.execute({ url: proj, screen: 'home', size: '320x240', state: 'nope' }, exec)
      check('compare_design：设计里没有的状态直接说写了哪些', /没有「nope」这个状态/.test(bad.text) && /normal、alarm/.test(bad.text), bad.text)
    } finally {
      Object.assign(studio, prev)
      browser.stop?.()
      hub.closeAll()
    }
  }
}

// ── Wave 2B：没找到 PySide6 不一直记着：用户照提示装好后不用重启 DSH ──
if (process.platform === 'win32') console.log('- 跳过 PySide6 探测缓存（替身 python 是 sh 脚本）')
else {
  const bin = path.join(tmp, 'fake-py-bin')
  const log = path.join(tmp, 'fake-py.log')
  const mark = path.join(tmp, 'fake-py.installed')
  // 替身 python3 / python：每跑一次记一行；「装好了」（有标记文件）才像 import PySide6 成功那样打版本号
  const fake = `#!/bin/sh\necho run >> "${log}"\nif [ -f "${mark}" ]; then echo 6.9.9; exit 0; fi\necho "No module named PySide6" >&2\nexit 1\n`
  put(bin, { python3: fake, python: fake })
  for (const n of ['python3', 'python']) fs.chmodSync(path.join(bin, n), 0o755)
  const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0)
  const saved = { PATH: process.env.PATH, DSH_PYSIDE_PYTHON: process.env.DSH_PYSIDE_PYTHON }
  process.env.PATH = bin
  delete process.env.DSH_PYSIDE_PYTHON
  try {
    const miss = await findPySide()
    const n1 = runs()
    const again = await findPySide()
    check('PySide6 探测：没装 → null；紧接着再问（短时间内）不重复跑 python', miss === null && again === null && n1 === 2 && runs() === n1, JSON.stringify({ miss, again, n1, n: runs() }))
    fs.writeFileSync(mark, '')
    const soon = await findPySide({ missMs: 0 })
    check('PySide6 探测：装好后不用重启 DSH，没找到的结果过期了就重新探测、找到', soon && soon.bin === 'python3' && soon.version === '6.9.9', JSON.stringify(soon))
    const n2 = runs()
    fs.rmSync(mark)
    const kept = await findPySide({ missMs: 0 })
    check('PySide6 探测：找到的一直记着（不再每次跑 python）', kept === soon && runs() === n2, JSON.stringify({ kept, n2, n: runs() }))
    const both = await Promise.all([findPySide({ missMs: 0 }), findPySide({ missMs: 0 })])
    check('PySide6 探测：同时来的几次共用一次结果', both[0] === soon && both[1] === soon)
    process.env.DSH_PYSIDE_PYTHON = path.join(bin, 'nope-python')
    const n3 = runs()
    const other = await findPySide({ missMs: 0 })
    check('PySide6 探测：改了 DSH_PYSIDE_PYTHON 就重新探测（不沿用别的设置下找到的）', other === null && runs() === n3 + 2, JSON.stringify({ other, n3, n: runs() }))
  } finally {
    process.env.PATH = saved.PATH
    if (saved.DSH_PYSIDE_PYTHON === undefined) delete process.env.DSH_PYSIDE_PYTHON
    else process.env.DSH_PYSIDE_PYTHON = saved.DSH_PYSIDE_PYTHON
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
