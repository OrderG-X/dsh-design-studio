/**
 * dsh-design-studio/preset：设计模式那一行。和 DSH 自带的 Agent 预设（@deepseek-ai/dsh-agent-preset）一模一样，
 * 换个入口好让 DSH「插件」页里显示成设计模式（名字和说明见 locale/preset/），而不是通用的「Agent 预设定义」。
 *
 * 不直接 re-export 那个包：用 link: 装、插件文件夹在 DSH 目录外面时（本地开发），从这里找不到 @deepseek-ai/* 包，
 * 这一行就起不来、模式列表里没有设计模式。官方实现只有十几行，照抄；两个键是 cordis 的全局符号（Symbol.for）。
 */
import { createRequire } from 'node:module'

// Resolve against the host profile, not this plugin's node_modules (link: installs may be elsewhere).
export function hostVersion(baseUrl) {
  try { return createRequire(baseUrl)('@deepseek-ai/dsh-tools/package.json').version } catch { return '' }
}

// A 0.4.x declaration is a support window, not proof that an untested build has the same packages.
export const is04 = version => /^0\.4\.\d+(?:[-+]|$)/.test(version || '')
export function hostCapabilities(baseUrl) {
  let req
  try { req = createRequire(baseUrl) } catch { return { progressUpdates: false, legacyWorkflow: false } }
  const has = name => {
    try { return is04(req(`@deepseek-ai/${name}/package.json`).version) } catch { return false }
  }
  return {
    progressUpdates: has('dsh-progress-updates'),
    // Two old packages might be reintroduced later. Do not mistake stale 0.3 peers for 0.4 support.
    legacyWorkflow: has('dsh-workflow-ptc') && has('dsh-tool-workflow'),
  }
}

// In 0.4 alpha.1 the official preset moves the subagent tools to its root and drops the legacy workflow.
// Apply the observed migration throughout the 0.4 line, with package availability checks and no persisted rewrite.
export function forHost(config, version, capabilities = { progressUpdates: true, legacyWorkflow: false }) {
  if (!is04(version) || !Array.isArray(config?.plugins)) return config
  const hasProgress = config.plugins.some(p => p.id === 'progress-updates')
  const obsolete = new Set(['@deepseek-ai/dsh-workflow-ptc', '@deepseek-ai/dsh-tool-workflow'])
  const plugins = config.plugins.flatMap(p => {
    if (p.id === 'persona' && !hasProgress && capabilities.progressUpdates) return [p, { id: 'progress-updates', name: '@deepseek-ai/dsh-progress-updates' }]
    if (p.id === 'tool-fs' && p.config && typeof p.config.applyPatch !== 'boolean') {
      const { applyPatch, ...rest } = p.config
      return [{ ...p, config: rest }]
    }
    if (p.id !== 'delegation' || p.name !== 'cordis:group' || !Array.isArray(p.config)) return [p]
    // Do not accidentally enable a group its owner turned off or guarded with an expression.
    if ((p.disabled != null && p.disabled !== false) || capabilities.legacyWorkflow) return [p]
    return p.config.filter(child => !obsolete.has(child.name)).map(child => {
      if (child.id !== 'tool-subagent' || !child.config) return child
      const { modelSelectionSettings, ...rest } = child.config
      return { ...child, config: rest }
    })
  })
  return { ...config, plugins }
}

export default class DesignPreset {
  static inject = ['agentPresets']
  // 子插件的配置原样留着，等各自激活时再解析（官方的 EntryGroup.key）
  static [Symbol.for('cordis.group')] = true

  constructor(ctx, config) {
    this.ctx = ctx
    this.config = config
  }

  // 官方的 Service.init：注册上就算起来了，停用时 yield 出去的反注册会被调用
  async * [Symbol.for('cordis.init')]() {
    yield await this.ctx.agentPresets.register(forHost(this.config, hostVersion(this.ctx.baseUrl), hostCapabilities(this.ctx.baseUrl)))
  }
}
