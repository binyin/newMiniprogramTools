/**
 * membership.service.ts - 会员等级服务
 *
 * 简化版：仅区分游客/会员
 */

export interface MembershipInfo {
  isMember: boolean
  expireDate: Date | null
}

/**
 * 获取生效的会员状态
 * 优先读新字段 membership_type + membership_expire_date
 * 兼容旧双会员字段 standard_membership / max_membership
 */
export function getEffectiveMembership(user: any): MembershipInfo {
  const now = Date.now()

  // 新结构
  if (user.membership_expire_date !== undefined) {
    const expire = user.membership_expire_date ? new Date(user.membership_expire_date).getTime() : 0
    if (user.membership_type === 1 && expire > now) {
      return { isMember: true, expireDate: new Date(expire) }
    }
    // 新结构非会员时继续兼容旧双会员结构
  }

  // 兼容旧双会员结构
  const standardExpire = user.standard_membership?.expire_date
    ? new Date(user.standard_membership.expire_date).getTime()
    : 0
  const maxExpire = user.max_membership?.expire_date
    ? new Date(user.max_membership.expire_date).getTime()
    : 0
  const oldExpire = user.membership_expire_date
    ? new Date(user.membership_expire_date).getTime()
    : 0

  let expireTime = 0
  if (maxExpire > now) expireTime = maxExpire
  else if (standardExpire > now) expireTime = standardExpire
  else if (user.membership_type === 1 && oldExpire > now) expireTime = oldExpire

  if (expireTime > now) {
    return { isMember: true, expireDate: new Date(expireTime) }
  }
  return { isMember: false, expireDate: null }
}

/**
 * 获取会员每日配额
 * 具体实现由云函数从 system_config 读取
 */
export function getMembershipDailyQuota(_isMember: boolean): number {
  throw new Error('getMembershipDailyQuota is implemented in cloud functions')
}
