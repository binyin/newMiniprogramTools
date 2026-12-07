/**
 * 分包运行时状态：替代独立小程序 App() 的 globalData。
 *
 * 纯数据对象，不依赖任何模块，页面与 services 可直接引用，
 * 保证分包自包含（不依赖主包，也不依赖 getApp）。
 */
export interface PendingShareQuery {
  query: string
  receivedAt: number
}

export interface RuntimeState {
  /** 登录态 token（getAuth 返回） */
  authToken: string | null
  /** 登录是否就绪 */
  authReady: boolean
  /** 待消费的分享 query（暖启动场景） */
  pendingShareQuery: PendingShareQuery | null
  /** 故事控制器 */
  controller: any
  /** 会员权益服务 */
  entitlement: any
  /** 登录就绪回调队列 */
  authReadyCallbacks: Array<() => void>
}

export const state: RuntimeState = {
  authToken: null,
  authReady: false,
  pendingShareQuery: null,
  controller: null,
  entitlement: null,
  authReadyCallbacks: []
}

/** 记录登录 token */
export function setAuthToken(token: string | null): void {
  state.authToken = token
}

/** 标记登录就绪并取出待触发的回调 */
export function markAuthReady(): Array<() => void> {
  state.authReady = true
  const callbacks = state.authReadyCallbacks
  state.authReadyCallbacks = []
  return callbacks
}

/** 写入待消费的分享 query */
export function setPendingShareQuery(query: PendingShareQuery | null): void {
  state.pendingShareQuery = query
}
