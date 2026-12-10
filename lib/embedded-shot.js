/**
 * 嵌入式界面在电脑上出图（compare_design 用）：
 *   LVGL：用电脑上的 C 编译器（gcc / clang）把工程里的 LVGL 源码 + ui/ + 插件带的出图程序编在一起，跑一次存一张 BMP；
 *         lv_conf.h 不直接用工程的（板子的内存地址、时钟、DMA2D、RTOS 在电脑上跑不了），只搬会影响画面的那些开关。
 *         LVGL 编一次缓存起来（系统临时目录），之后每次只编 ui/。
 *   QML：用 Python 的 PySide6 离屏加载 qml/Main.qml，调根对象的 devShow(屏, 状态)，截图存 PNG。
 * 屏和状态怎么切由工程自己提供入口（HANDOFF.md 约定）：LVGL 的 ui_dev_show(屏, 状态)，QML 的 devShow(屏, 状态)。
 * 全程只用参数数组起子进程（不拼命令行），每一步都有超时。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFile, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { withProjectCopy } from './embedded-trust.js'
import { detectEmbeddedProject } from './handoff-embedded.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HARNESS = path.join(HERE, 'embedded', 'lvgl_shot.c')
const QML_SHOT = path.join(HERE, 'embedded', 'qml_shot.py')
const CACHE = path.join(os.tmpdir(), 'dsh-design-embedded')
const HARNESS_VER = 1
const COMPILE_MS = 120000
const LINK_MS = 120000
const RUN_MS = 20000
const QML_MS = 30000

const sha1 = (s) => createHash('sha1').update(s).digest('hex')
const short = (s, n = 1800) => { const t = String(s || '').trim(); return t.length > n ? t.slice(0, n) + '\n…' : t }

/** 起一个子进程（参数数组，不经过 shell），超时就杀掉 → { code, stdout, stderr, timedOut } */
function run(bin, args, { cwd, timeout, env } = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout, env, maxBuffer: 8 * 1024 * 1024, windowsHide: true, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), timedOut: !!(err && err.killed), error: err && typeof err.code === 'string' ? err.code : '' })
    })
  })
}

/** 一批任务最多并行 n 个 */
async function pool(items, n, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) }
  }))
  return out
}

// ───────────────────────── 编译器 ─────────────────────────

let ccCache
/** 电脑上的 C 编译器：CC 环境变量 → cc → clang → gcc（Windows 先 gcc）。MSVC 的 cl 不支持 */
export function findCompiler() {
  if (ccCache !== undefined) return ccCache
  const list = []
  const env = String(process.env.CC || '').trim()
  // CC 写的是完整路径（Windows 上常带空格，如 C:\Program Files\…\gcc.exe）就直接用；写成「ccache gcc」这种带参数的不认
  if (env && (fs.existsSync(env) || !/\s/.test(env))) list.push(env)
  list.push(...(process.platform === 'win32' ? ['gcc', 'clang', 'cc'] : ['cc', 'clang', 'gcc']))
  ccCache = null
  for (const bin of list) {
    const r = spawnSync(bin, ['--version'], { timeout: 10000, encoding: 'utf8', windowsHide: true })
    if (r.status === 0) { ccCache = { bin, version: String(r.stdout || '').split('\n')[0].trim() }; break }
  }
  return ccCache
}

// ───────────────────────── lv_conf.h ─────────────────────────

// 不搬的：内存、时钟、系统、日志、断言、缓存、硬件加速和显示 / 输入驱动、要外部库的（这些在电脑上编不过或跑不了）
const CONF_SKIP = new RegExp('^LV_(?:' + [
  'MEM_\\w+', 'USE_STDLIB_MALLOC', 'USE_STDLIB_STRING', 'STDLIB_\\w+', 'TICK_\\w+', 'ATTRIBUTE_\\w+', 'USE_OS', 'OS_\\w+',
  'USE_LOG', 'LOG_\\w+', 'USE_ASSERT_\\w+', 'ASSERT_\\w+', 'USE_PERF_MONITOR\\w*', 'PERF_\\w+', 'USE_MEM_MONITOR\\w*', 'USE_SYSMON', 'SYSMON_\\w+', 'USE_PROFILER\\w*', 'PROFILER_\\w+',
  'USE_REFR_DEBUG', 'USE_LAYER_DEBUG', 'USE_PARALLEL_DRAW_DEBUG', 'USE_DRAW_SW', 'DRAW_SW_ASM\\w*', 'DRAW_SW_DRAW_UNIT_CNT', 'USE_DRAW_(?!SW_)\\w+', 'DRAW_(?:BUF|LAYER|THREAD|TRANSFORM|DMA2D|PXP|VGLITE|NEMA|G2D|DAVE|VG_LITE|OPENGLES|EVE)\\w*', 'LAYER_\\w+',
  'USE_GPU\\w*', 'GPU_\\w+', 'USE_NEMA\\w*', 'NEMA\\w*', 'USE_DMA2D\\w*', 'DMA2D\\w*', 'USE_PXP\\w*', 'USE_VGLITE\\w*', 'VGLITE\\w*', 'USE_DAVE2D', 'USE_G2D\\w*', 'USE_SDL\\w*', 'SDL_\\w+', 'USE_X11', 'X11_\\w+', 'USE_WAYLAND', 'WAYLAND_\\w+',
  'USE_LINUX_\\w+', 'LINUX_\\w+', 'USE_WINDOWS', 'WINDOWS_\\w+', 'USE_OPENGLES', 'USE_GLFW\\w*', 'USE_EGL\\w*', 'USE_EVDEV', 'USE_LIBINPUT', 'LIBINPUT_\\w+', 'USE_NUTTX\\w*', 'NUTTX_\\w+', 'USE_ST_LTDC', 'ST_LTDC_\\w+',
  'USE_ST7\\w+', 'USE_ILI\\w+', 'USE_LCD_\\w+', 'USE_GENERIC_MIPI', 'USE_RENESAS\\w*', 'USE_TFT_ESPI', 'USE_FT81X', 'USE_NXP\\w*', 'USE_QNX', 'USE_UEFI', 'UEFI_\\w+', 'USE_ESP\\w*', 'USE_ANDROID\\w*', 'USE_DRM\\w*',
  'USE_FS_\\w+', 'FS_\\w+', 'USE_FREETYPE', 'FREETYPE_\\w+', 'USE_THORVG\\w*', 'USE_VECTOR_GRAPHIC', 'USE_LOTTIE', 'USE_SVG\\w*', 'USE_RLOTTIE', 'USE_FFMPEG', 'FFMPEG_\\w+', 'USE_LIBPNG', 'USE_LIBJPEG\\w*', 'USE_LIBWEBP', 'USE_GSTREAMER',
  'USE_LZ4_EXTERNAL', 'USE_TEST\\w*', 'USE_DEMO_\\w+', 'USE_GRIDNAV', 'USE_OBSERVER_DEBUG', 'BUILD_\\w+', 'USE_MONKEY', 'CACHE_\\w+', 'IMAGE_CACHE\\w*', 'IMG_CACHE\\w*', 'SHADOW_CACHE\\w*', 'CIRCLE_CACHE\\w*', 'GRAD_CACHE\\w*', 'GLOBAL_\\w+',
  'ENABLE_GC', 'GC_\\w+', 'EXPORT_CONST_INT', 'BIG_ENDIAN_SYSTEM', 'STDINT_INCLUDE', 'STDDEF_INCLUDE', 'STDBOOL_INCLUDE', 'INTTYPES_INCLUDE', 'LIMITS_INCLUDE', 'STDARG_INCLUDE', 'DEF_REFR_PERIOD', 'DISP_DEF_REFR_PERIOD', 'INDEV_DEF_\\w+',
  'USE_FONT_PLACEHOLDER', 'KCONFIG_\\w+', 'CONF_\\w+', 'USE_MATRIX', 'USE_FLOAT', 'USE_OBJ_ID\\w*', 'OBJ_ID_\\w+', 'USE_OBJ_PROPERTY\\w*', 'USE_SNAPSHOT', 'USE_FRAGMENT', 'USE_IMGFONT', 'USE_IME_PINYIN', 'IME_\\w+',
].join('|') + ')$')

/** 工程的 lv_conf.h → 电脑上编用的 lv_conf.h：只搬画面相关的开关（字体、控件、颜色深度、复杂绘制），其余用 LVGL 默认值 + 电脑上能跑的设置 */
export function desktopConf(confText, major) {
  const text = String(confText || '').replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ').replace(/\\\r?\n/g, ' ')
  const carried = new Map()
  for (const [, name, value] of text.matchAll(/^[ \t]*#[ \t]*define[ \t]+(LV_\w+)(?![\w(])[ \t]*([^\r\n]*)$/gm)) {
    if (carried.has(name) || CONF_SKIP.test(name)) continue
    // 值里引用别的头文件、板子上的函数的不搬（#include 写在值里、或像 HAL_xxx() 这种调用）
    const v = value.trim()
    if (/#\s*include|\bHAL_|\b__attribute__|\b__section|\bxTask|\bosKernel/.test(v)) continue
    // 指向别的头文件的（xxx_INCLUDE "board.h"）：只留标准库的 <stdio.h> 这种
    if (/_INCLUDE$/.test(name) && !/^<std\w*\.h>$/.test(v)) continue
    carried.set(name, v)
  }
  // 函数形式的宏（LV_FONT_CUSTOM_DECLARE 这种不带括号参数，上面已收；带参数的不搬）
  const lines = ['/* 设计台自动生成：电脑上出图专用，不进固件 */', '#ifndef LV_CONF_H', '#define LV_CONF_H', '#include <stdint.h>', '#include <stdlib.h>', '']
  for (const [name, v] of carried) lines.push(`#define ${name} ${v}`.trimEnd())
  lines.push('', '/* 电脑上能跑的设置 */')
  if (major >= 9) {
    lines.push('#define LV_USE_STDLIB_MALLOC LV_STDLIB_CLIB', '#define LV_USE_STDLIB_STRING LV_STDLIB_CLIB', '#define LV_USE_OS LV_OS_NONE',
      '#define LV_USE_DRAW_SW 1', '#define LV_DRAW_SW_ASM LV_DRAW_SW_ASM_NONE', '#define LV_USE_LOG 0', '#define LV_USE_SYSMON 0', '#define LV_USE_PERF_MONITOR 0', '#define LV_USE_MEM_MONITOR 0')
  } else {
    lines.push('#define LV_MEM_CUSTOM 1', '#define LV_MEM_CUSTOM_INCLUDE <stdlib.h>', '#define LV_MEM_CUSTOM_ALLOC malloc', '#define LV_MEM_CUSTOM_FREE free', '#define LV_MEM_CUSTOM_REALLOC realloc',
      '#define LV_TICK_CUSTOM 0', '#define LV_USE_LOG 0', '#define LV_USE_PERF_MONITOR 0', '#define LV_USE_MEM_MONITOR 0', '#define LV_USE_GPU_STM32_DMA2D 0')
  }
  if (!carried.has('LV_COLOR_DEPTH')) lines.push('#define LV_COLOR_DEPTH 16')
  lines.push('', '#endif', '')
  return lines.join('\n')
}

/**
 * 工程的 lv_conf.h 交给 C 预处理器展开（-E -dM）：#if / #else 按真的算，拿到最后生效的那些宏。
 * 板子头文件（#include "stm32xxx.h"）去掉再展开；LVGL 自己在引入 lv_conf.h 前定义的常量（LV_STDLIB_BUILTIN、LV_OS_NONE 这些）先补上，
 * 不然 `#if LV_USE_OS == LV_OS_NONE` 这种判断会算错。展开不了（写法太怪）返回 null，退回直接读
 */
export async function resolvedConf(cc, confText, lvglDir) {
  if (!cc || !String(confText || '').trim()) return null
  const internal = ['include/lvgl/config/lv_conf_internal.h', 'src/lv_conf_internal.h'].map((f) => path.join(lvglDir, f)).find((f) => fs.existsSync(f))
  let consts = ''
  if (internal) {
    const head = fs.readFileSync(internal, 'utf8').split(/#\s*include\s+"lv_conf\.h"/)[0]
    consts = [...head.matchAll(/^[ \t]*#[ \t]*define[ \t]+(LV_\w+)[ \t]+(\(?-?(?:0x[0-9a-fA-F]+|\d+)[uUlL]*\)?)[ \t]*(?:\/[*/].*)?$/gm)].map((m) => `#define ${m[1]} ${m[2]}`).join('\n')
  }
  const body = String(confText).replace(/^[ \t]*#[ \t]*include[ \t]*[<"](?!std\w*\.h[>"])[^>"]*[>"].*$/gm, '/* 去掉的头文件 */')
  const tmp = path.join(os.tmpdir(), `dsh-lvconf-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.h`)
  fs.writeFileSync(tmp, consts + '\n' + body + '\n')
  try {
    const r = await run(cc.bin, ['-E', '-dM', '-x', 'c', tmp], { timeout: 30000 })
    if (r.code !== 0) return null
    // 只要 lv_conf.h 自己定义的（LVGL 的常量不算）
    const mine = new Set([...body.matchAll(/^[ \t]*#[ \t]*define[ \t]+(LV_\w+)/gm)].map((m) => m[1]))
    return r.stdout.split(/\r?\n/).filter((l) => { const m = /^#define (LV_\w+)(?![\w(])/.exec(l); return m && mine.has(m[1]) }).join('\n')
  } finally {
    try { fs.rmSync(tmp, { force: true }) } catch {}
  }
}

// ───────────────────────── LVGL ─────────────────────────

function walk(dir, { skip } = {}) {
  const out = []
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()
    let list = []
    try { list = fs.readdirSync(d, { withFileTypes: true }) } catch { continue }
    for (const e of list) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) { if (!e.name.startsWith('.') && !(skip && skip(p))) stack.push(p) }
      else if (e.isFile()) out.push(p)
    }
  }
  return out.sort()
}

function prune() {
  try {
    const now = Date.now()
    const dirs = fs.readdirSync(CACHE, { withFileTypes: true }).filter((e) => e.isDirectory())
      .map((e) => { const p = path.join(CACHE, e.name); let t = 0; try { t = fs.statSync(p).mtimeMs } catch {} return { p, t, name: e.name } })
    const lv = dirs.filter((d) => d.name.startsWith('lv-')).sort((a, b) => b.t - a.t)
    for (const [i, d] of lv.entries()) if (i >= 6 || now - d.t > 14 * 86400e3) fs.rmSync(d.p, { recursive: true, force: true })
    for (const d of dirs) if ((d.name.startsWith('ui-') || d.name.includes('.tmp-')) && now - d.t > 7 * 86400e3) fs.rmSync(d.p, { recursive: true, force: true })
  } catch { /* 缓存清不掉不要紧 */ }
}

const objName = (rel) => rel.replace(/[\\/]+/g, '__').replace(/[^\w.-]/g, '_').replace(/\.c$/i, '') + '.o'
const jobs = () => Math.max(1, Math.min(8, (os.availableParallelism ? os.availableParallelism() : os.cpus().length) || 2))

/** 编译出错时给模型看的那几行（去掉一长串 note） */
function compileError(file, r) {
  if (r.timedOut) return `编译 ${file} 超时（${COMPILE_MS / 1000} 秒）`
  const lines = (r.stderr || r.stdout).split(/\r?\n/).filter((l) => /error|错误/i.test(l) || /^\s+\|/.test(l) || /^\s*\d+\s*\|/.test(l)).slice(0, 24)
  return `编译 ${file} 出错：\n${short(lines.join('\n') || r.stderr || r.stdout, 2400)}`
}

/** LVGL 库本身：编一次放缓存（lv-<键>/），键 = 库的位置和版本 + 生成的 lv_conf.h + 编译器 */
async function lvglObjects(cc, lvglDir, version, conf, sourceKey = lvglDir) {
  const key = sha1(JSON.stringify({ sourceKey, version, conf, cc: cc.version, HARNESS_VER })).slice(0, 16)
  const dir = path.join(CACHE, 'lv-' + key)
  const inc = path.join(dir, 'inc')
  const manifest = path.join(dir, 'objects.json')
  if (fs.existsSync(manifest)) {
    try { const objs = JSON.parse(fs.readFileSync(manifest, 'utf8')); fs.utimesSync(dir, new Date(), new Date()); return { objs, inc, built: false } } catch { /* 坏了就重编 */ }
  }
  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`
  fs.mkdirSync(path.join(tmp, 'inc'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'inc', 'lv_conf.h'), conf)
  // ui 里写 #include "lvgl/lvgl.h"、库目录又不叫 lvgl 时：放一个转发头文件
  if (path.basename(lvglDir) !== 'lvgl') {
    fs.mkdirSync(path.join(tmp, 'inc', 'lvgl'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'inc', 'lvgl', 'lvgl.h'), '#include <lvgl.h>\n')
  }
  const srcs = walk(path.join(lvglDir, 'src'), { skip: (p) => /[\\/](?:thorvg|nxp|renesas|nema_gfx|dma2d|vg_lite|espressif|arm2d|helium|neon)$/i.test(p) })
    .filter((f) => /\.c$/i.test(f))
  const flags = lvFlags(path.join(tmp, 'inc'), lvglDir, [])
  let failed = null
  const objs = await pool(srcs, jobs(), async (src) => {
    if (failed) return null
    const rel = path.relative(lvglDir, src)
    const obj = path.join(tmp, objName(rel))
    const r = await run(cc.bin, [...flags, '-c', src, '-o', obj], { timeout: COMPILE_MS })
    if (r.code !== 0 && !failed) failed = compileError('lvgl/' + rel.split(path.sep).join('/'), r)
    return obj
  })
  if (failed) { fs.rmSync(tmp, { recursive: true, force: true }); return { error: failed } }
  const finalObjs = objs.map((o) => path.join(dir, path.basename(o)))
  fs.writeFileSync(path.join(tmp, 'objects.json'), JSON.stringify(finalObjs))
  try { fs.renameSync(tmp, dir) } catch {
    // 别的进程先编好了：用它的
    fs.rmSync(tmp, { recursive: true, force: true })
    if (!fs.existsSync(manifest)) return { error: 'LVGL 编好了但放不进缓存目录' }
  }
  return { objs: JSON.parse(fs.readFileSync(manifest, 'utf8')), inc, built: true }
}

function lvFlags(inc, lvglDir, uiIncs) {
  return ['-std=gnu99', '-O1', '-w', '-DLV_CONF_INCLUDE_SIMPLE', '-DLV_LVGL_H_INCLUDE_SIMPLE',
    '-I', inc, '-I', lvglDir, '-I', path.dirname(lvglDir), ...uiIncs.flatMap((d) => ['-I', d])]
}

/** gcc / clang 的响应文件：一行一个参数，带空格的用双引号包 */
const rspArg = (a) => '"' + String(a).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'

/**
 * 编 + 跑 LVGL 出图
 * @returns { file, ms, built } 或 { error }
 */
export async function renderLvgl({ dir, project, w, h, screen, state = '', out, sourceKey, workKey = dir }) {
  const t0 = Date.now()
  const cc = findCompiler()
  if (!cc) return { error: '这台电脑上没找到 C 编译器（gcc / clang），在电脑上出不了 LVGL 的图。Mac 上让用户装 Xcode 命令行工具（xcode-select --install），Windows 上装 MSYS2 / MinGW 的 gcc，Linux 上装 gcc。装不了就请用户从模拟器或板子上截一张图，url 填那张图。' }
  const uiDir = path.join(dir, 'ui')
  if (!fs.statSync(uiDir, { throwIfNoEntry: false })?.isDirectory()) return { error: `${dir} 里没有 ui/ 目录：界面代码照 HANDOFF.md 放在 ui/ 下再比。` }
  const lv = project.lvgl
  const lvglDir = path.resolve(dir, lv.at === '.' ? '' : lv.at)
  const confText = lv.conf ? fs.readFileSync(path.join(dir, lv.conf), 'utf8') : ''
  const conf = { text: desktopConf(await resolvedConf(cc, confText, lvglDir) ?? confText, lv.major) }
  fs.mkdirSync(CACHE, { recursive: true })
  prune()
  const lib = await lvglObjects(cc, lvglDir, `${lv.major}.${lv.minor}.${lv.patch ?? ''}`, conf.text, sourceKey)
  if (lib.error) return { error: `${lib.error}\n（LVGL 库本身编不过：多半是工程的 lv_conf.h 里开了电脑上编不了的东西，或者编译器太老）` }
  // ui/ 下的 .c：ui/tools/ 里只要 ui_dev.c（别的是模型自己写的出图程序，带 main）
  const toolsDir = path.join(uiDir, 'tools')
  const all = walk(uiDir)
  const srcs = all.filter((f) => /\.c$/i.test(f) && (!f.startsWith(toolsDir + path.sep) || path.basename(f) === 'ui_dev.c'))
  if (!srcs.some((f) => path.basename(f) === 'ui_dev.c' && f.startsWith(toolsDir + path.sep))) {
    return { error: '没找到 ui/tools/ui_dev.c：照 HANDOFF.md 写一个只在电脑上用的切屏入口 `void ui_dev_show(const char *screen, const char *state)`（screen 是设计文件名去掉 .html，state 是状态名、没有就是空字符串），切到那一屏、那个状态，模拟数据也设好。' }
  }
  const uiIncs = [...new Set([uiDir, ...all.filter((f) => /\.h$/i.test(f)).map((f) => path.dirname(f))])]
  const headers = sha1(all.filter((f) => /\.h$/i.test(f)).map((f) => f + '\0' + fs.readFileSync(f, 'utf8')).join('\0'))
  const work = path.join(CACHE, 'ui-' + sha1(workKey).slice(0, 16))
  fs.mkdirSync(work, { recursive: true })
  const flags = lvFlags(lib.inc, lvglDir, uiIncs)
  const used = new Set()
  let failed = null
  const objs = await pool([...srcs, HARNESS], jobs(), async (src) => {
    const key = sha1([fs.readFileSync(src), headers, lib.inc, flags.join('\0')].join('\0')).slice(0, 20)
    const obj = path.join(work, key + '.o')
    used.add(path.basename(obj))
    if (fs.existsSync(obj)) return obj
    const tmp = obj + '.tmp-' + process.pid
    const r = await run(cc.bin, [...flags, '-c', src, '-o', tmp], { timeout: COMPILE_MS, cwd: dir })
    if (r.code !== 0) { if (!failed) failed = compileError(src === HARNESS ? '设计台的出图程序' : path.relative(dir, src).split(path.sep).join('/'), r); try { fs.rmSync(tmp, { force: true }) } catch {} return null }
    fs.renameSync(tmp, obj)
    return obj
  })
  // 旧的对象文件：一小时没用过才删（别的 DSH 进程可能正编着另一版）
  for (const f of fs.readdirSync(work)) {
    if (used.has(f)) { try { const t = new Date(); fs.utimesSync(path.join(work, f), t, t) } catch {} continue }
    if (!/\.(o|rsp|exe)$|^shot-/.test(f)) continue
    try { if (Date.now() - fs.statSync(path.join(work, f)).mtimeMs > 3600e3) fs.rmSync(path.join(work, f), { force: true }) } catch {}
  }
  if (failed) return { error: failed }
  // 链接出的程序、响应文件每次自己一份（两个 DSH 同时比同一个工程也不会互相覆盖），跑完删掉
  const tag = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const bin = path.join(work, `shot-${tag}${process.platform === 'win32' ? '.exe' : ''}`)
  const rsp = path.join(work, `shot-${tag}.rsp`)
  try {
    return await linkAndRun({ cc, lib, objs, bin, rsp, work, dir, w, h, out, screen, state, t0 })
  } finally {
    for (const f of [bin, rsp]) { try { fs.rmSync(f, { force: true }) } catch {} }
  }
}

async function linkAndRun({ cc, lib, objs, bin, rsp, work, dir, w, h, out, screen, state, t0 }) {
  fs.writeFileSync(rsp, [...lib.objs, ...objs].map(rspArg).join('\n'))
  const linked = await run(cc.bin, ['@' + rsp, '-o', bin, '-lm'], { timeout: LINK_MS, cwd: work })
  if (linked.code !== 0) {
    const msg = linked.stderr + linked.stdout
    const missing = [...new Set([...msg.matchAll(/(?:undefined reference to|undefined symbol|Undefined symbols?[^\n]*\n\s*)[`'"]?_?(\w+)/g)].map((m) => m[1]))].slice(0, 8)
    if (missing.includes('ui_dev_show')) return { error: '链接时找不到 ui_dev_show：照 HANDOFF.md 在 ui/tools/ui_dev.c 里实现 `void ui_dev_show(const char *screen, const char *state)`。' }
    if (missing.includes('ui_init')) return { error: '链接时找不到 ui_init：ui/ 里要有 `void ui_init(void)`（建好所有屏、加载首屏）。' }
    return { error: `链接出错${missing.length ? '（找不到：' + missing.join('、') + '）' : ''}：\n${short(msg, 1600)}\n（缺的多半是字库 / 图片的 .c 没放进 ui/、或者用了工程 lv_conf.h 里没开的 LVGL 功能）` }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  try { fs.rmSync(out, { force: true }) } catch {}
  const ran = await run(bin, [String(w), String(h), out, screen, state], { timeout: RUN_MS, cwd: dir })
  if (ran.code !== 0 || !fs.existsSync(out)) {
    if (ran.timedOut) return { error: `出图程序 ${RUN_MS / 1000} 秒没跑完，被停掉了：ui_init() / ui_dev_show() 里是不是有死循环、或者在等板子上的东西？` }
    if (/DSH_UNSUPPORTED_FORMAT/.test(ran.stdout + ran.stderr)) return { error: `显示的颜色格式电脑上还解不了（${short((ran.stdout + ran.stderr).match(/DSH_UNSUPPORTED_FORMAT\s*(\S*)/)?.[1] || '', 40)}）：单色 / 索引色屏请用户从模拟器或板子上截一张图，url 填图片路径。` }
    return { error: `出图程序没跑成（退出码 ${ran.code}${ran.error ? '，' + ran.error : ''}）：\n${short(ran.stderr + ran.stdout, 1200)}\n（多半是 ui_init() / ui_dev_show() 里访问了空指针，或者用到了板子上才有的东西）` }
  }
  return { file: out, ms: Date.now() - t0, built: lib.built }
}

// ───────────────────────── QML ─────────────────────────

/** 没找到 PySide6 的结果只记这么久：用户照提示装好后（或改了 DSH_PYSIDE_PYTHON）不用重启 DSH 就能出图 */
export const PYSIDE_MISS_MS = 5000
const pyFound = new Map() // DSH_PYSIDE_PYTHON + PATH → 装了 PySide6 的 Python（找到的才一直记着）
const pyMiss = new Map() // 同上 → 上次没找到的时间
const pyProbing = new Map() // 同上 → 正在探测（同时来的几次共用一次）
/** 装了 PySide6 的 Python：DSH_PYSIDE_PYTHON → python3 / python（Windows 先 py -3） */
export async function findPySide({ missMs = PYSIDE_MISS_MS } = {}) {
  const env = String(process.env.DSH_PYSIDE_PYTHON || '').trim()
  const key = `${env}\0${process.env.PATH || ''}`
  if (pyFound.has(key)) return pyFound.get(key)
  const missed = pyMiss.get(key)
  if (missed !== undefined && Date.now() - missed < missMs) return null
  if (pyProbing.has(key)) return pyProbing.get(key)
  const list = []
  if (env) list.push([env])
  list.push(...(process.platform === 'win32' ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]))
  const probe = (async () => {
    for (const [bin, ...pre] of list) {
      const r = await run(bin, [...pre, '-c', 'import PySide6, sys; print(PySide6.__version__)'], { timeout: 20000, cwd: HERE })
      if (r.code === 0) {
        const found = { bin, pre, version: r.stdout.trim() }
        pyFound.set(key, found)
        pyMiss.delete(key)
        return found
      }
    }
    pyMiss.set(key, Date.now())
    return null
  })()
  pyProbing.set(key, probe)
  try { return await probe } finally { pyProbing.delete(key) }
}

/** qml/Main.qml（没有就找 qml/ 下的 main.qml，再找工程根上的） */
export function mainQml(dir) {
  for (const rel of ['qml/Main.qml', 'qml/main.qml', 'Main.qml', 'main.qml']) {
    const f = path.join(dir, rel)
    if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return f
  }
  return ''
}

export async function renderQml({ dir, w, h, screen, state = '', out }) {
  const t0 = Date.now()
  const main = mainQml(dir)
  if (!main) return { error: `${dir} 里没找到 qml/Main.qml：照 HANDOFF.md 把界面放在 qml/ 下再比。` }
  const py = await findPySide()
  if (!py) return { error: '这台电脑上的 Python 没装 PySide6，在电脑上出不了 QML 的图。先问用户能不能装（`python3 -m pip install PySide6`，几百 MB；也可以装在虚拟环境里，再把那个 python 的路径设到环境变量 DSH_PYSIDE_PYTHON）。不装就请用户从 Qt Creator / 板子上截一张图，url 填那张图。' }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  try { fs.rmSync(out, { force: true }) } catch {}
  // 软件渲染：没显示器 / 没 OpenGL 的 Linux 也能出图，也和没 GPU 的板子一致
  const env = { ...process.env, QT_QPA_PLATFORM: 'offscreen', QT_QUICK_CONTROLS_STYLE: process.env.QT_QUICK_CONTROLS_STYLE || 'Basic', QT_QUICK_BACKEND: process.env.QT_QUICK_BACKEND || 'software', PYTHONDONTWRITEBYTECODE: '1' }
  // 不加 -I：PySide6 装在用户目录（pip install --user）时要认用户包目录，和上面探测时一样
  const r = await run(py.bin, [...py.pre, QML_SHOT, main, out, String(w), String(h), screen, state], { timeout: QML_MS, cwd: path.dirname(main), env })
  const said = r.stdout + r.stderr
  if (r.code === 4 || /DSH_NO_DEVSHOW/.test(said)) return { error: 'Main.qml 的根对象上没有 devShow：照 HANDOFF.md 在根窗口里加 `function devShow(screen, state) { … }`（screen 是设计文件名去掉 .html，state 是状态名、没有就是空字符串），切到那一屏、那个状态。' }
  if (r.code !== 0 || !fs.existsSync(out)) {
    if (r.timedOut) return { error: `QML ${QML_MS / 1000} 秒没出图，被停掉了：加载卡住了？\n${short(said, 1200)}` }
    const hint = /is not installed|未安装/.test(said) ? '\n（插件出图是直接加载 qml/Main.qml 源码、不经过构建：自己的文件用相对目录导入，如 import "theme"，单例写在那个目录的 qmldir 里；别用 qt_add_qml_module 的模块 URI 导入自己的文件）' : ''
    return { error: `QML 没出成图（退出码 ${r.code}）：\n${short(said.split(/\r?\n/).filter((l) => !/^qt\.\w+.*: (?:Warning|Info)/i.test(l)).join('\n'), 1800)}${hint}` }
  }
  return { file: out, ms: Date.now() - t0, warnings: short(said.split(/\r?\n/).filter((l) => /qrc:|file:|\.qml:\d+/.test(l)).slice(0, 8).join('\n'), 800) }
}

// ───────────────────────── 入口 ─────────────────────────

/** 这个目录是不是嵌入式工程（交接的目标目录）：LVGL / QML → { framework, project } */
export function embeddedTarget(dir) {
  const st = fs.statSync(dir, { throwIfNoEntry: false })
  if (!st?.isDirectory()) return null
  const project = detectEmbeddedProject(dir)
  if (project) return { framework: project.framework, project }
  if (mainQml(dir)) return { framework: 'qml', project: { framework: 'qml' } }
  return null
}

/**
 * 在电脑上把工程的某一屏画出来 → { file, ms, note } 或 { error }
 * out：图放哪（系统临时目录里），不往工程里写
 */
export const CONFIRM_RENDER = '需要你在设计台里确认后才能出图'
export async function renderEmbedded({ dir, w, h, screen, state = '', out }, { workspace, authorize } = {}) {
  try {
    return await withProjectCopy(dir, workspace, async project => {
      const target = embeddedTarget(project.copy)
      if (!target) return { error: `${dir} 不像 LVGL / QML 工程（没找到 LVGL 源码或 qml/Main.qml）。` }
      const lv = target.framework === 'lvgl'
      if (lv && !target.project.lvgl) return { error: '认不出这个工程的 LVGL 版本。' }
      if (lv && (w > 4096 || h > 4096)) return { error: 'LVGL 出图上限为 4096×4096 像素。' }
      const q = JSON.stringify
      const args = [screen, state].map(x => q(x)).join(' ')
      const cc = process.env.CC || (process.platform === 'win32' ? 'gcc' : 'cc')
      const python = process.env.DSH_PYSIDE_PYTHON || (process.platform === 'win32' ? 'py -3' : 'python3')
      const commands = lv ? [`${cc} -c <LVGL / UI / lvgl_shot.c>`, `${cc} @objects.rsp -o shot -lm`, `shot ${w} ${h} <BMP> ${args}`]
        : [`${python} qml_shot.py ${q(path.relative(project.copy, mainQml(project.copy)))} <PNG> ${w} ${h} ${args}`]
      const decision = await authorize?.(project, commands)
      if (!decision?.allowed) return { error: CONFIRM_RENDER, ...decision }
      const opts = { dir: project.copy, w, h, screen, state, out: out.replace(/\.(bmp|png)$/i, '') + (lv ? '.bmp' : '.png') }
      return lv ? renderLvgl({ ...opts, project: target.project, workKey: project.dir,
        sourceKey: [project.dir, project.fingerprint] }) : renderQml(opts)
    })
  } catch (e) { return { error: String(e.message || e) } }
}

export const SHOT_DIR = path.join(CACHE, 'shots')
