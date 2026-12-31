import os from 'node:os'
import path from 'node:path'

export const userHome = () => os.homedir()
export const dshRoot = (home, pathApi = path) => pathApi.join(home, '.dsh')

/** 只计算路径，不建目录、不改环境。独立版不继承 DSH 的库和素材缓存覆盖。 */
export function resolveStudioPaths({ mode = 'dsh', home = userHome(), env = process.env, rootDir } = {}) {
  const standalone = mode === 'standalone'
  rootDir ||= standalone ? env.DESIGN_STUDIO_HOME || path.join(home, '.design-studio') : dshRoot(home)
  const legacy = standalone ? {} : env
  const cache = path.join(rootDir, 'cache')
  const cacheDir = standalone ? cache : path.join(cache, 'dsh-design-studio')
  const libraryDir = legacy.DSH_DESIGN_LIBRARY_DIR || path.join(rootDir, standalone ? 'library' : 'dsh-design-studio')
  const dataDir = standalone ? rootDir : cacheDir
  return {
    mode, home, rootDir, cacheDir, libraryDir,
    runtimeDir: path.join(dataDir, 'runtime'),
    sessionsDir: path.join(dataDir, 'sessions'),
    outboxDir: path.join(dataDir, 'outbox'),
    historyDir: path.join(dataDir, 'history'),
    storeFile: standalone ? path.join(rootDir, 'previews.json') : path.join(cache, 'dsh-design-studio.json'),
    settingsFile: standalone ? path.join(rootDir, 'settings.json') : path.join(cache, 'dsh-design-studio-settings.json'),
    disabledDir: standalone ? path.join(rootDir, 'disabled') : path.join(cache, 'dsh-design-studio-disabled'),
    refsDir: path.join(cacheDir, 'refs'),
    implFile: path.join(dataDir, 'impl.json'),
    systemsDir: legacy.DSH_DESIGN_SYSTEMS_DIR || path.join(rootDir, 'design-systems'),
    framesDir: legacy.DSH_DESIGN_FRAMES_DIR || path.join(rootDir, 'design-frames'),
    canvasThumbDir: path.join(cacheDir, 'canvas'),
    worksThumbDir: path.join(cacheDir, 'works', 'thumbs'),
    iconsCache: legacy.DSH_DESIGN_ICONS_CACHE || path.join(cacheDir, 'icons'),
    photosCache: legacy.DSH_DESIGN_PHOTOS_CACHE || path.join(cacheDir, 'photos'),
    materialsCache: legacy.DSH_DESIGN_MATERIALS_CACHE || path.join(cacheDir, 'materials'),
    fontsCache: legacy.DSH_DESIGN_FONTS_CACHE || path.join(cacheDir, 'fonts'),
    galleryCache: legacy.DSH_DESIGN_GALLERY_CACHE || path.join(cacheDir, 'gallery'),
    pubDir: path.join(cacheDir, 'pub'),
    transactionsDir: path.join(standalone ? rootDir : libraryDir, 'transactions'),
    // Grok Build 桌面版的 Agent 窗口只从这里认画布文件，每个项目一个子目录
    agentProjectsDir: path.join(home, '.cursor', 'projects'),
    // 不跟着实例目录走。两个宿主即使各自存历史，也必须先取得同一把项目锁。
    sharedRootLocksDir: env.DESIGN_STUDIO_LOCK_DIR || path.join(dshRoot(home), 'cache', 'dsh-design-studio', 'root-locks'),
  }
}

// 旧工具直接 import 这三个路径（含交接包）。用 ESM 实时绑定跟随当前 studio 单例，
// 其余存储与路由在 apply 时显式传参，避免旧实例在卸载时改到新实例的目录。
const defaults = resolveStudioPaths()
export let { systemsDir: SYSTEMS_DIR, framesDir: FRAMES_DIR, refsDir: REFS_DIR } = defaults
let boundHome
export const toolHome = () => boundHome ?? userHome()
export function bindToolPaths(paths = defaults) {
  boundHome = paths === defaults ? undefined : paths.home
  SYSTEMS_DIR = paths.systemsDir
  FRAMES_DIR = paths.framesDir
  REFS_DIR = paths.refsDir
}
