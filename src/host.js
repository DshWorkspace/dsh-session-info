import z from '@deepseek-ai/schemastery'
import { fields } from './fields.js'
import { branchRoute } from './branch.js'
import { directoryRoute } from './directory.js'

// 设置使用 DSH 的实时配置，修改开关不重载会话或重启 Host。
export const Config = z.object({
  ...Object.fromEntries(fields.map(key => [key, z.boolean().default(true).volatile()])),
  desktop: z.string().default('').volatile(),
  mobile: z.string().default('').volatile(),
})
export const inject = ['connection', 'typert']

export function apply(ctx) {
  ctx.effect(() => ctx.connection.fetch.register(branchRoute(ctx)))
  ctx.effect(() => ctx.connection.fetch.register(directoryRoute(ctx)))
}
