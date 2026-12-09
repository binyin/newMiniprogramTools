/**
 * 分包启动编排：替代独立小程序的 App()。
 *
 * 职责
 *   - boot()：幂等启动（HTTP 客户端、默认存储、控制器、录音授权、登录）
 *   - handleLaunchQuery(options)：保存分享 query，供暖启动消费
 *   - handleShow(options)：回到前台时保存 query 并恢复会话
 *   - onAuthReady(cb)：登录就绪回调
 *   - getEntitlement()：取会员权益服务
 *
 * 错误处理：所有失败只记日志，不抛出，避免阻断页面渲染。
 */
import { logger, initRealtimeLog } from '../utils/logger'
import { MakeStoryController } from '../services/makestory.controller'
import { EntitlementService } from '../services/entitlement.service'
import { apiRequest, configureHttpClient } from '../services/http-client'
import { authSession } from './auth'
import { API_BASE_URL, APP_ID, APP_LOG_TAG } from './config'
import { markAuthReady, setAuthToken, setPendingShareQuery, state } from './state'

const DEFAULT_CUSTOM_ROLE_LIMIT = 5
const API_BASE_URL_STORAGE_KEY = 'api_base_url'

let booted = false

/** 解析 API base：Storage 覆盖优先（联调/切域名），否则用配置 */
function resolveApiBaseUrl(): string {
  try {
    const override = wx.getStorageSync(API_BASE_URL_STORAGE_KEY)
    if (typeof override === 'string' && override) return override
  } catch (e) {
    logger.error('App', 'read api_base_url error', e, {})
  }
  return API_BASE_URL
}

/** 初始化 HTTP 客户端（失败只记录，不阻断页面） */
function initHttp(): void {
  try {
    const started = Date.now()
    configureHttpClient({ baseUrl: resolveApiBaseUrl(), appId: APP_ID, session: authSession })
    logger.info('App', 'HttpInitDone', { duration: Date.now() - started })
  } catch (e) {
    logger.error('App', 'initHttp error', e, {})
  }
}

/** 写入本地默认配置 */
function initStorage(): void {
  try {
    const defaults: Record<string, any> = {
      playbackSpeed: 1.0,
      bgmRatio: 30,
      darkMode: true,
      currentStory: null,
      playProgress: 0,
      autoFadeMinutes: 30
    }
    Object.keys(defaults).forEach((key) => {
      if (!wx.getStorageSync(key)) wx.setStorageSync(key, defaults[key])
    })
  } catch (e) {
    logger.error('App', 'initStorage error', e, {})
  }
}

/** 申请录音权限并记录结果 */
async function initRecordingAuth(): Promise<void> {
  const started = Date.now()
  logger.info('App', 'RecordingAuthStart', { timestamp: started })
  try {
    const setting = await wx.getSetting()
    const authSetting = setting.authSetting || {}
    logger.info('App', 'GetSettingDone', { duration: Date.now() - started, record: authSetting['scope.record'] })
    if (authSetting['scope.record'] === true) {
      wx.setStorageSync('recordingAuth', 'authorized')
      return
    }
    await wx.authorize({ scope: 'scope.record' })
    wx.setStorageSync('recordingAuth', 'authorized')
  } catch (e) {
    wx.setStorageSync('recordingAuth', 'denied')
    logger.info('App', 'RecordingAuthDone', { duration: Date.now() - started, result: 'denied' })
  }
}

/** 拉取并缓存自定义角色数量上限 */
async function loadRoleLimit(authData: any): Promise<void> {
  try {
    const res: any = await apiRequest('/config?key=custom_role_limit')
    const limit = res && res.code === 0 && Number(res.config) > 0 ? Number(res.config) : DEFAULT_CUSTOM_ROLE_LIMIT
    authData.custom_role_limit = limit
    wx.setStorageSync('auth_data', authData)
    logger.info('App', 'roleLimit cached', { limit })
  } catch (e) {
    authData.custom_role_limit = DEFAULT_CUSTOM_ROLE_LIMIT
    wx.setStorageSync('auth_data', authData)
    logger.warn('App', 'getConfig roleLimit failed, fallback to default', { error: e.message })
  }
}

/** 登录并初始化会员权益 */
async function initUserAndAuth(): Promise<void> {
  const started = Date.now()
  logger.info('App', 'GetAuthStart', { timestamp: started })
  try {
    const token = await authSession.ensureLogin()
    const openid = wx.getStorageSync('openid')
    const stored = wx.getStorageSync('auth_data')
    const authData = stored && typeof stored === 'object' ? stored : {}
    logger.info('App', 'GetAuthDone', { duration: Date.now() - started, code: 0 })
    if (!openid) {
      logger.error('App', 'getAuth openid missing', new Error('getAuth openid missing'), {})
      return
    }
    setAuthToken(token)
    authData.openid = authData.openid || openid
    authData.token = authData.token || token
    wx.setStorageSync('auth_data', authData)
    wx.setStorageSync('userData', authData)
    await loadRoleLimit(authData)
    state.entitlement?.init(authData)
    state.controller?.setCredentials(openid, token)
    logger.info('App', 'getAuth suc', { msg: 'http login ok' })
    notifyAuthReady()
  } catch (e) {
    logger.error('App', 'initUserAndAuth error', e, {})
  }
}

/** 通知所有等待登录就绪的回调 */
function notifyAuthReady(): void {
  markAuthReady().forEach((cb) => {
    try {
      cb()
    } catch (e) {
      logger.error('App', 'authReady callback error', e, {})
    }
  })
}

/** 恢复到前台时刷新登录态与权益凭据 */
export async function refreshSessionIfNeeded(): Promise<void> {
  const started = Date.now()
  try {
    const openid = wx.getStorageSync('openid')
    if (!openid) return
    const token = await authSession.refresh()
    if (!token) return
    const authData = wx.getStorageSync('auth_data')
    if (authData) {
      state.entitlement?.init(authData)
      wx.setStorageSync('userData', authData)
    }
    state.controller?.setCredentials(openid, token)
    logger.info('App', 'SessionRefreshed', { duration: Date.now() - started })
  } catch (e) {
    logger.error('App', 'refreshSessionIfNeeded error', e, {})
  }
}

/** 查询会员状态 */
export async function checkMembership(openid: string): Promise<any> {
  try {
    const r: any = await apiRequest('/users/me')
    return {
      membership_type: r.membership_type || 0,
      remaining_quota: r.remaining_quota || 0,
      expire_date: r.expire_date || null,
      allowed: r.allowed
    }
  } catch (e) {
    logger.error('App', 'checkMembership error', e, {})
    return { membership_type: 0, remaining_quota: 0, expire_date: null }
  }
}

/** 把 options.query 规整为查询串 */
function normalizeQuery(rawQuery: any): string {
  if (typeof rawQuery === 'string') return rawQuery
  if (rawQuery && typeof rawQuery === 'object') {
    const parts: string[] = []
    for (const key of Object.keys(rawQuery)) {
      const value = rawQuery[key]
      if (value == null) continue
      parts.push(key + '=' + (typeof value === 'string' ? value : String(value)))
    }
    return parts.join('&')
  }
  if (rawQuery != null) return String(rawQuery)
  return ''
}

/** 保存分享 query（暖启动消费用） */
export function handleLaunchQuery(options: any): void {
  try {
    const rawQuery = options ? options.query : null
    const query = normalizeQuery(rawQuery)
    logger.info('App', 'OnShowReceived', {
      hasQuery: !!query,
      queryType: rawQuery == null ? 'null' : typeof rawQuery,
      queryLength: query.length,
      queryPreview: query.substring(0, 80)
    })
    if (!query) return
    setPendingShareQuery({ query, receivedAt: Date.now() })
    logger.info('App', 'PendingShareQueryStored', { queryLength: query.length })
  } catch (e) {
    logger.error('App', 'handleLaunchQuery error', e, {})
  }
}

/** 解析本次进入小程序携带的 query：优先页面参数，其次取进入参数 */
function resolveEntryQuery(options?: any): any {
  if (options && options.query) return options.query
  try {
    if (typeof wx.getEnterOptionsSync === 'function') {
      const enter = wx.getEnterOptionsSync()
      if (enter && enter.query) return enter.query
    }
  } catch (e) {
    logger.error('App', 'getEnterOptions error', e, {})
  }
  return null
}

/** 回到前台：保存 query 并尝试恢复会话 */
export async function handleShow(options?: any): Promise<void> {
  handleLaunchQuery({ query: resolveEntryQuery(options) })
  await refreshSessionIfNeeded()
}

/** 幂等启动分包运行时 */
export function boot(): void {
  if (booted) return
  booted = true
  const started = Date.now()
  initRealtimeLog(APP_LOG_TAG)
  logger.info('App', 'BootStart', { timestamp: started })
  initHttp()
  state.entitlement = new EntitlementService()
  initStorage()
  const controllerStarted = Date.now()
  state.controller = new MakeStoryController({})
  logger.info('App', 'ControllerCreated', { duration: Date.now() - controllerStarted })
  initRecordingAuth()
  initUserAndAuth()
  logger.info('App', 'OnLaunchEnd', { duration: Date.now() - started })
}

/** 登录就绪回调：已就绪立即执行，否则排队 */
export function onAuthReady(callback: () => void): void {
  if (state.authReady) {
    callback()
    return
  }
  state.authReadyCallbacks.push(callback)
}

/** 取会员权益服务 */
export function getEntitlement(): any {
  return state.entitlement
}
