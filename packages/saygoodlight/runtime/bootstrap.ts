/**
 * 分包启动编排：替代独立小程序的 App()。
 *
 * 职责
 *   - boot()：幂等启动（云初始化、默认存储、控制器、录音授权、登录）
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
import { recoverCloudSession } from '../utils/cloud-recovery'
import { APP_LOG_TAG, CLOUD_ENV } from './config'
import { markAuthReady, setAuthToken, setPendingShareQuery, state } from './state'

let booted = false

/** 初始化云开发（失败只记录，不阻断页面） */
function initCloud(): void {
  try {
    if (!wx.cloud) return
    const started = Date.now()
    wx.cloud.init({ env: CLOUD_ENV })
    logger.info('App', 'CloudInitDone', { duration: Date.now() - started })
  } catch (e) {
    logger.error('App', 'initCloud error', e, {})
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
  const DEFAULT_CUSTOM_ROLE_LIMIT = 5
  try {
    const result = await wx.cloud.callFunction({ name: 'getConfig', data: { key: 'custom_role_limit' } })
    const configRes = result.result || {}
    const limit = configRes.code === 0 && Number(configRes.config) > 0 ? Number(configRes.config) : DEFAULT_CUSTOM_ROLE_LIMIT
    authData.custom_role_limit = limit
    wx.setStorageSync('auth_data', authData)
    logger.info('App', 'roleLimit cached', { limit })
  } catch (e) {
    authData.custom_role_limit = DEFAULT_CUSTOM_ROLE_LIMIT
    wx.setStorageSync('auth_data', authData)
    logger.warn('App', 'getConfig roleLimit failed, fallback to default', { error: e.message })
  }
}

/** 拉取登录态并初始化会员权益 */
async function initUserAndAuth(): Promise<void> {
  const started = Date.now()
  logger.info('App', 'GetAuthStart', { timestamp: started })
  try {
    const authResult = await wx.cloud.callFunction({ name: 'getAuth', data: {} })
    const authData = authResult.result || {}
    logger.info('App', 'GetAuthDone', { duration: Date.now() - started, code: authData.code })
    if (authData.code !== 0) {
      logger.error('App', 'getAuth failed', new Error(authData.msg || 'getAuth failed'), { msg: authData.msg })
      return
    }
    if (!authData.openid) {
      logger.error('App', 'getAuth openid missing', new Error('getAuth openid missing'), {})
      return
    }
    wx.setStorageSync('openid', authData.openid)
    setAuthToken(authData.token)
    wx.setStorageSync('auth_data', authData)
    wx.setStorageSync('userData', authData)
    await loadRoleLimit(authData)
    state.entitlement?.init(authData)
    state.controller?.setCredentials(authData.openid, authData.token)
    logger.info('App', 'getAuth suc', { msg: authData.msg })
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

/** 恢复到前台时恢复云端会话 */
export async function refreshSessionIfNeeded(): Promise<void> {
  try {
    const entitlement = state.entitlement
    if (!entitlement || !entitlement.getState()) return
    const openid = wx.getStorageSync('openid')
    if (!openid) return
    await recoverCloudSession()
  } catch (e) {
    logger.error('App', 'refreshSessionIfNeeded error', e, {})
  }
}

/** 查询会员状态 */
export async function checkMembership(openid: string): Promise<any> {
  try {
    const result = await wx.cloud.callFunction({ name: 'checkMembership', data: { openid } })
    const r = result.result || {}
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
  initCloud()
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
