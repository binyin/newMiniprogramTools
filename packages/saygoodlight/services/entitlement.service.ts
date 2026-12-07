/**
 * EntitlementService = 全局单例会员+配额
 *
 * 职责:
 *   1. 管理用户 token 缓存与过期检测
 *   2. 查询云端会员状态 (类型、过期时间、每日配额、剩余配额)
 *   3. 消耗配额 (故事生成时调用)
 *   4. 自定义音色配额查询与消耗
 *
 * 禁止:
 *   - 不得管理录音、LLM、TTS 或音频播放
 *   - 不得管理故事会话生命周期
 *   - 不得持久化到 wx.storage（纯内存缓存）
 *
 * 协作方:
 *   - StorySessionManager → 调用它做 canRecord/checkQuota/consumeQuota
 *   - 云函数 validateQuota/consumeQuota → 网络调用目标
 */
import { logger } from '../utils/logger.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'

export interface MembershipCache {
  membershipType: number
  expireDate: string | null
  dailyQuota: number
  remainingQuota: number
}

export interface EntitlementCache {
  token: string
  tokenExpires: number
  membership: MembershipCache | null
}

export interface ConsumeResult {
  remaining: number
  success: boolean
}

export class EntitlementService {
  private cache: EntitlementCache | null = null

  init(authData: any): void {
    const oldMembership = this.cache?.membership || null
    this.cache = {
      token: authData?.token || '',
      tokenExpires: authData?.expires_timestamp || 0,
      membership: oldMembership
    }
  }

  canRecord(): { allowed: boolean; reason?: string } {
    if (!this.cache) return { allowed: false, reason: 'notReady' }
    if (!this.cache.token || this.cache.tokenExpires < Date.now()) {
      return { allowed: false, reason: 'tokenExpired' }
    }
    return { allowed: true }
  }

  async checkQuota(openid: string, token: string): Promise<{ allowed: boolean; reason?: string }> {
    try {
      logger.debug('Entitlement', 'checkQuota start', { openid: this.maskOpenid(openid) })
      const result = await callWithRecovery('checkMembership', { openid, token })
      const res = result?.result || result
      const maskedOpenid = this.maskOpenid(openid)
      logger.info('Entitlement', 'checkQuota response', { openid: maskedOpenid, code: res?.code, allowed: res?.allowed })
      if (res?.code === 0) {
        this.setMembership(this.mapCheckQuotaResponse(res))
        return { allowed: res.allowed, reason: res.reason }
      }
      logger.error('Entitlement', 'checkQuota failed', { openid: maskedOpenid, code: res?.code, error: res?.error })
      return { allowed: false, reason: 'checkFailed' }
    } catch (e) {
      logger.error('Entitlement', 'checkQuota error', e as Error, { openid: this.maskOpenid(openid) })
      return { allowed: false, reason: 'checkFailed' }
    }
  }

  async consumeQuota(storyId: string, prompt: string = ''): Promise<ConsumeResult> {
    if (!this.cache) {
      logger.error('Entitlement', 'consumeQuota', new Error('cache not initialized'), {})
      return { remaining: 0, success: false }
    }

    const openid = (wx as any).getStorageSync('openid') || ''
    const token = this.cache.token
    const maskedOpenid = this.maskOpenid(openid)

    logger.debug('Entitlement', 'consumeQuota start', { storyId, openid: maskedOpenid })

    if (!openid || !token) {
      logger.error('Entitlement', 'consumeQuota', new Error('missing credentials'), {
        openid: maskedOpenid, hasOpenid: !!openid, hasToken: !!token
      })
      return { remaining: 0, success: false }
    }

    try {
      const result = await callWithRecovery('consumeQuota', { openid, token, storyId, prompt })
      const res = result?.result || result
      if (res?.code === 0) {
        this.updateRemainingQuota(res.remaining_quota)
        return { remaining: res.remaining_quota, success: true }
      }
      return { remaining: 0, success: false }
    } catch (e) {
      logger.error('Entitlement', 'consumeQuota error', e as Error, { storyId, openid: maskedOpenid })
      return { remaining: 0, success: false }
    }
  }

  getMembership(): MembershipCache | null {
    return this.cache?.membership || null
  }

  private maskOpenid(openid: string): string {
    return openid ? openid.substring(0, 6) + '...' : ''
  }

  private mapCheckQuotaResponse(res: any): Partial<MembershipCache> {
    return {
      membershipType: res.membership_type || 0,
      expireDate: res.expire_date ? res.expire_date.split('T')[0] : null,
      dailyQuota: res.daily_quota || 0,
      remainingQuota: res.remaining_quota || 0
    }
  }

  setMembership(data: Partial<MembershipCache>): void {
    if (!this.cache) return
    this.cache.membership = { ...(this.cache.membership || {}), ...data } as MembershipCache
  }

  updateRemainingQuota(remaining: number): void {
    if (!this.cache?.membership) return
    this.cache.membership.remainingQuota = remaining
  }

  getState(): EntitlementCache | null {
    return this.cache ? { ...this.cache } : null
  }
}
