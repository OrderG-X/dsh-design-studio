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
  const r = await renderEmbedded({ dir: plain, w: 320, h: 240, screen: 'home', out: path.join(tmp, 'x.bmp') })
  check('出图：不是嵌入式工程就说清楚', /不像 LVGL \/ QML 工程/.test(r.error || ''), JSON.stringify(r))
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
  if (major >= 9) {
    put(dir, { 'ui/tools/ui_dev.c': UI['ui/tools/ui_dev.c'].replace('void ui_dev_show(const char * screen, const char * state) {', '#include "lvgl.h"\nvoid ui_dev_show(const char * screen, const char * state) { lv_display_set_color_format(lv_display_get_default(), (lv_color_format_t)0x1B);') })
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
  const a = implRefill(rec, 'file:///p', 'home.html')
  check('面板补图：沿用上次比的尺寸、深色、整页、对齐、状态，谁比的不改', Array.isArray(a.args.size) && a.args.size.join('x') === '480x272' && a.args.dark === true && a.args.whole === true && a.args.at === 'bottom' && a.args.state === 'alarm' && a.by === 'model' && a.sizeGiven === true, JSON.stringify(a))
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
      const exec = { agent: { session: { id: 'emb-shot' } } }
      // 真工程里 LVGL 在工程目录下的 lvgl/：拷一份进来（不拷测试、文档、示例）
      fs.cpSync(lvgl, path.join(proj, 'lvgl'), { recursive: true, filter: (src) => !/[\\/](?:tests|docs|examples|demos|\.git)$/.test(src) })
      const t = embeddedTarget(proj)
      check('compare_design 准备：工程目录认成 LVGL', t?.framework === 'lvgl' && t.project.lvgl.major === major, JSON.stringify(t))
      const r = await compareTool.execute({ url: proj, screen: 'home', size: '320x240' }, exec)
      check('compare_design：url 填工程目录 → 插件编好出图再比，和设计一样', /在电脑上编好出了图/.test(r.text) && /基本一致|一致/.test(r.text), r.text.slice(0, 600))
      const s = await compareTool.execute({ url: proj, screen: 'home', size: '320x240', state: 'alarm' }, exec)
      check('compare_design：state 传给 ui_dev_show（报警状态整屏是红的，和设计的报警状态不一样 → 差很多）', /在电脑上编好出了图/.test(s.text) && !/基本一致/.test(s.text), s.text.slice(0, 600))
      const fileOf = (x) => (/出了图[^：]*：(\S+\.bmp)/.exec(x) || [])[1] || ''
      const r2 = await compareTool.execute({ url: proj, screen: 'home', size: '320x240' }, exec)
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

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
