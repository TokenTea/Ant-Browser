import { extractErrorMessage } from '../../shared/utils/errors'

// Wails 绑定的 Promise 失败时 reject 的是后端错误字符串，不是 Error 实例；
// 统一复用 extractErrorMessage 解包并完整保留原始英文/系统报错。
export function resolveUpdateError(error: unknown, fallback: string): string {
  return extractErrorMessage(error, fallback)
}
