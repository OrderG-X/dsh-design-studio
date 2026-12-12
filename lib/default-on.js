/**
 * dsh-design-studio/default-on：新会话默认启用设计台。
 * 默认关，旧版升级后没有这一行也一样。空白新会话跟随默认值，保留手动选择。
 */
import { studio } from './index.js'

export const name = 'dsh-design-studio-default-on'

export function apply(ctx) {
  ctx.effect(() => {
    studio.defaultOn++
    studio.restampBlank?.()
    return () => {
      studio.defaultOn--
      studio.restampBlank?.()
    }
  }, 'dsh-design-studio: default on')
}
