// 微信云 SDK 会话恢复工具
// 解决长时间后台后云 session 过期导致的云函数调用失败

import { logger } from './logger.js'
import { setAuthToken, state } from '../runtime/state.js'

const CLOUD_ENV = 'cloud1-0guiskpadbfb2681'
const SESSION_ERROR_PATTERNS = [
  'session',
  'login',
  'token',
  'auth',
  'expire',
  'SIGN_TICKET',
  'cloud.callFunction:fail'
]

let isRecovering = false

function isSessionError(errMsg: string): boolean {
  const msg = (errMsg || '').toLowerCase()
  return SESSION_ERROR_PATTERNS.some(pattern => msg.includes(pattern.toLowerCase()))
}

export async function ensureCloudReady(): Promise<boolean> {
  if (!isCloudAvailable()) {
    logger.warn('CloudRecovery', 'wx.cloud not available')
    return false
  }
  return true
}

export async function recoverCloudSession(): Promise<boolean> {
  if (isRecovering) {
    logger.warn('CloudRecovery', 'recovery already in progress')
    return false
  }

  isRecovering = true
  try {
    logger.info('CloudRecovery', 'starting session recovery')

    const wxAny = wx as any

    // Step 1: Re-initialize cloud SDK
    try {
      wxAny.cloud.init({ env: CLOUD_ENV })
      logger.info('CloudRecovery', 'cloud.init success')
    } catch (e: any) {
      logger.error('CloudRecovery', 'cloud.init failed', e)
      return false
    }

    // Step 2: Refresh auth token via getAuth
    try {
      const authResult = await wxAny.cloud.callFunction({
        name: 'getAuth',
        data: {}
      })

      const authData = authResult.result || {}
      if (authData.code === 0) {
        setAuthToken(authData.token)
        wxAny.setStorageSync('auth_data', authData)
        wxAny.setStorageSync('userData', authData)

        // Refresh entitlement cache
        if (state.entitlement) {
          state.entitlement.init(authData)
        }

        logger.info('CloudRecovery', 'auth refresh success')
        return true
      } else {
        logger.error('CloudRecovery', 'getAuth failed', { code: authData.code, msg: authData.msg })
        return false
      }
    } catch (e: any) {
      logger.error('CloudRecovery', 'getAuth call failed', e)
      return false
    }
  } finally {
    isRecovering = false
  }
}

export async function callWithRecovery(
  name: string,
  data: any,
  maxRetries: number = 1
): Promise<any> {
  const wxAny = wx as any

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await wxAny.cloud.callFunction({ name, data })
      return result
    } catch (e: any) {
      const errMsg = e.errMsg || e.message || ''

      if (attempt < maxRetries && isSessionError(errMsg)) {
        logger.warn('CloudRecovery', 'session error detected, recovering', {
          cloudFunction: name,
          attempt: attempt + 1,
          error: errMsg
        })

        const recovered = await recoverCloudSession()
        if (!recovered) {
          logger.error('CloudRecovery', 'recovery failed, aborting retry', { cloudFunction: name })
          throw e
        }

        logger.info('CloudRecovery', 'recovery success, retrying', { cloudFunction: name })
        continue
      }

      logger.error('CloudRecovery', 'call failed', e, {
        cloudFunction: name,
        attempt: attempt + 1,
        error: errMsg
      })
      throw e
    }
  }
}

function isCloudAvailable(): boolean {
  return !!(wx as any).cloud
}
