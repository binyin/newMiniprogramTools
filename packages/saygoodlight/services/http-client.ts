/**
 * 自有服务器 HTTP 客户端（Task 16 / R179-R181）
 *
 * 职责
 *   - 统一拼接 baseUrl + /api/v1 + path，注入 X-App-Id / Authorization
 *   - HTTP 层错误语义：只有网络失败、超时、5xx、2xx JSON 解析失败才抛错
 *   - 4xx 解析 body 后正常返回，由调用点判 res.code
 *   - 401 自动刷新并只重放一次；并发 401 共用同一次刷新
 *
 * 禁止：本文件不感知具体业务端点，也不做云函数名兼容映射。
 */
import { logger } from '../utils/logger'

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'DELETE'
  data?: unknown
  responseType?: 'text' | 'arraybuffer'
  headers?: Record<string, string>
  timeout?: number
}

export interface SessionProvider {
  getToken(): string | null
  refresh(): Promise<string | null>
}

interface HttpClientConfig {
  baseUrl: string
  appId: string
  session: SessionProvider
}

interface RawResponse {
  statusCode: number
  data: any
}

const API_PREFIX = '/api/v1'
const DEFAULT_TIMEOUT = 30000
const LOGIN_PATH = '/auth/login'
const EXPIRED_MESSAGE = '登录已过期，请重新进入'

let _config: HttpClientConfig | null = null
let refreshPromise: Promise<string | null> | null = null

/** 配置 HTTP 客户端单例（三者非空，否则抛错） */
export function configureHttpClient(config: HttpClientConfig): void {
  const valid = config && config.baseUrl && config.appId && config.session
    && typeof config.session.getToken === 'function'
    && typeof config.session.refresh === 'function'
  if (!valid) throw new Error('[http] configureHttpClient requires baseUrl, appId and session')
  _config = { baseUrl: config.baseUrl, appId: config.appId, session: config.session }
}

/** 当前 API base（日志/调试用） */
export function getApiBaseUrl(): string {
  return _config ? _config.baseUrl : ''
}

/** 发起 API 请求（默认 GET） */
export async function apiRequest<T = Record<string, unknown>>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  if (!_config) throw new Error('[http] client not configured')
  const method = normalizeMethod(options.method)
  const first = await sendRequest(path, method, options, _config.session.getToken())
  if (first.statusCode !== 401) return handleResponse(method, path, first, options) as T
  if (path === LOGIN_PATH) throw httpError(method, path, first, '登录失败')
  const token = await refreshSession()
  if (!token) throw new Error(EXPIRED_MESSAGE)
  const replay = await sendRequest(path, method, options, token)
  if (replay.statusCode === 401) throw new Error(EXPIRED_MESSAGE)
  return handleResponse(method, path, replay, options) as T
}

/** 并发 401 共用的刷新 Promise（finally 清空） */
function refreshSession(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = Promise.resolve()
      .then(() => _config!.session.refresh())
      .catch(() => null)
      .finally(() => { refreshPromise = null })
  }
  return refreshPromise
}

/** 单次 wx.request 包装 */
function sendRequest(path: string, method: string, options: ApiRequestOptions, token: string | null): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const header: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-App-Id': _config!.appId,
      ...(options.headers || {})
    }
    if (token) header.Authorization = `Bearer ${token}`
    const requestOptions: any = {
      url: `${_config!.baseUrl}${API_PREFIX}${path}`,
      method,
      header,
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
      success: (res: any) => resolve({ statusCode: res.statusCode, data: res.data }),
      fail: (err: any) => {
        const error = new Error(`[http] ${method} ${path} failed: ${err?.errMsg || 'unknown error'}`)
        logger.error('Http', 'RequestFailed', error, { method, path })
        reject(error)
      }
    }
    if (options.responseType) requestOptions.responseType = options.responseType
    if (options.data !== undefined) requestOptions.data = options.data
    try {
      wx.request(requestOptions)
    } catch (e: any) {
      const error = new Error(`[http] ${method} ${path} failed: ${e?.message || e}`)
      logger.error('Http', 'RequestThrew', error, { method, path })
      reject(error)
    }
  })
}

/** 按 HTTP 状态决定抛错还是返回 body */
function handleResponse(method: string, path: string, res: RawResponse, options: ApiRequestOptions): any {
  const { statusCode, data } = res
  if (statusCode >= 500) {
    const error = new Error(`[http] ${method} ${path} failed: HTTP ${statusCode} ${stringifyBody(data).slice(0, 500)}`)
    logger.error('Http', 'ServerError', error, { method, path, statusCode })
    throw error
  }
  if (statusCode >= 400) return parseBody(method, path, data, options, statusCode)
  if (statusCode < 200 || statusCode >= 300) throw httpError(method, path, res, 'unexpected status')
  return parseSuccess(method, path, data, options)
}

/** 2xx：arraybuffer 原样返回；空 body 为 null；字符串按 JSON 解析 */
function parseSuccess(method: string, path: string, data: any, options: ApiRequestOptions): any {
  if (options.responseType === 'arraybuffer') return data
  if (data === '' || data == null) return null
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data)
  } catch (e) {
    const error = new Error(`[http] ${method} ${path} failed: invalid JSON response: ${data.slice(0, 200)}`)
    logger.error('Http', 'InvalidJsonResponse', error, { method, path })
    throw error
  }
}

/** 4xx：解析失败返回原始字符串（不丢 body）；arraybuffer 需解码再解析 */
function parseBody(method: string, path: string, data: any, options: ApiRequestOptions, statusCode: number): any {
  if (options.responseType === 'arraybuffer') return decodeArrayBufferBody(method, path, data, statusCode)
  if (data === '' || data == null) return null
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data)
  } catch (e) {
    logger.warn('Http', 'ResponseParseFailed', { method, path, statusCode, preview: data.slice(0, 200) })
    return data
  }
}

/** 4xx arraybuffer：UTF-8 解码后尝试 JSON.parse，失败返回解码字符串（R190） */
function decodeArrayBufferBody(method: string, path: string, data: any, statusCode: number): any {
  if (!(data instanceof ArrayBuffer)) return data
  const text = utf8Decode(new Uint8Array(data))
  try {
    return JSON.parse(text)
  } catch (e) {
    logger.warn('Http', 'ArrayBufferBodyNotJson', { method, path, statusCode, preview: text.slice(0, 200) })
    return text
  }
}

/** 轻量 UTF-8 解码（不依赖 TextDecoder，兼容小程序运行时） */
function utf8Decode(bytes: Uint8Array): string {
  let result = ''
  let i = 0
  while (i < bytes.length) {
    const b1 = bytes[i++]
    if (b1 < 0x80) {
      result += String.fromCharCode(b1)
    } else if (b1 < 0xe0) {
      const b2 = bytes[i++] & 0x3f
      result += String.fromCharCode(((b1 & 0x1f) << 6) | b2)
    } else if (b1 < 0xf0) {
      const b2 = bytes[i++] & 0x3f
      const b3 = bytes[i++] & 0x3f
      result += String.fromCharCode(((b1 & 0x0f) << 12) | (b2 << 6) | b3)
    } else {
      const b2 = bytes[i++] & 0x3f
      const b3 = bytes[i++] & 0x3f
      const b4 = bytes[i++] & 0x3f
      const cp = ((b1 & 0x07) << 18) | (b2 << 12) | (b3 << 6) | b4
      result += String.fromCodePoint(cp)
    }
  }
  return result
}

function normalizeMethod(method?: string): 'GET' | 'POST' | 'DELETE' {
  const upper = (method || 'GET').toUpperCase()
  if (upper === 'GET' || upper === 'POST' || upper === 'DELETE') return upper
  throw new Error(`[http] unsupported method: ${method}`)
}

function stringifyBody(data: any): string {
  if (typeof data === 'string') return data
  if (data == null) return ''
  try {
    return JSON.stringify(data)
  } catch (e) {
    return String(data)
  }
}

function httpError(method: string, path: string, res: RawResponse, reason: string): Error {
  return new Error(`[http] ${method} ${path} failed: ${reason} HTTP ${res.statusCode} ${stringifyBody(res.data).slice(0, 500)}`)
}
