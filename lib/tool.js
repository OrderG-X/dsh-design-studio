/**
 * dsh-design-studio/tool：把 preview_page、read_design_changes、check_design、look_design、extract_design_system、handoff_design、compare_design、find_photos、find_icons、use_icons、use_fonts、pick_style、save_frame 共 13 个工具挂给模型。
 * 放在 bundle 顶层 → 所有模式都能用；放进设计模式 → 只挂在那个模式里。工具本身见 index.js
 */
import { studio, readDesignChangesTool, previewTool, checkTool, lookTool, systemTool, handoffTool, compareTool, photoTool, findIconsTool, useIconsTool, fontTool, styleTool, frameTool } from './index.js'

export const name = 'dsh-design-studio-tool'
export const inject = ['tools']

export function apply(ctx) {
  const opts = { when: (c) => studio.isEnabled(c && c.agent && c.agent.session && c.agent.session.id) }
  const reg = (tool, withCtx = false) => ctx.tools.register({
    ...tool,
    execute: (args, exec) => {
      const sid = exec && exec.agent && exec.agent.session && exec.agent.session.id
      if (sid && !studio.isEnabled(sid)) {
        throw new Error('当前会话已关闭设计工作台，如需使用请先在输入框左下角重新打开「设计台」开关')
      }
      return withCtx ? tool.execute(args, exec, ctx) : tool.execute(args, exec)
    },
  }, opts)
  reg(previewTool)
  reg(readDesignChangesTool)
  // 截的图要存进 DSH 的附件库（ctx.get('attachments')），把这一行的 ctx 带进去
  reg(checkTool, true)
  reg(lookTool, true)
  reg(systemTool, true)
  reg(handoffTool, true)
  reg(compareTool, true)
  reg(photoTool)
  reg(findIconsTool)
  reg(useIconsTool)
  reg(fontTool)
  reg(styleTool)
  reg(frameTool, true)
}
