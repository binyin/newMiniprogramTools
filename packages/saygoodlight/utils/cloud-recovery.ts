/**
 * 通用 API 调用入口（Task 16 / R184）
 *
 * 已去云化：不再有 wx.cloud.init / callFunction / 云函数名映射。
 * 会话过期（401）自动刷新并重放一次的行为由 http-client 统一实现。
 */
import { apiRequest } from '../services/http-client.js'

export interface CallWithRecoveryOptions {
  method?: 'GET' | 'POST' | 'DELETE'
  headers?: Record<string, string>
  responseType?: 'text' | 'arraybuffer'
}

export async function callWithRecovery(
  path: string,
  data?: unknown,
  options?: CallWithRecoveryOptions
): Promise<any> {
  return apiRequest(path, {
    method: options?.method || 'POST',
    data,
    headers: options?.headers,
    responseType: options?.responseType
  })
}
