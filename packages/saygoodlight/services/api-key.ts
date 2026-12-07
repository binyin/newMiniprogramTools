import { logger } from '../utils/logger.js'
import { state } from '../runtime/state.js'
import { aes256CbcDecrypt } from '../utils/crypto.js'
import { callWithRecovery } from '../utils/cloud-recovery.js'

export interface EncryptedKeyData {
  encryptedKey: string
  iv: string
}

const keyCache = new Map<string, string>()

export function getCachedApiKey(provider: string): string | null {
  return keyCache.get(provider) || null
}

export function clearCachedApiKey(provider?: string): void {
  if (provider) {
    keyCache.delete(provider)
  } else {
    keyCache.clear()
  }
}

export async function preloadApiKey(provider: string = 'siliconflow'): Promise<string | null> {
  if (keyCache.has(provider)) return keyCache.get(provider)!
  const key = await fetchApiKey(provider)
  if (key) keyCache.set(provider, key)
  return key
}

export async function fetchApiKey(provider: string = 'siliconflow'): Promise<string | null> {
  const wxAny = wx as any
  const openid = wxAny.getStorageSync('openid') || ''
  const token = state.authToken || ''

  if (!openid || !token) {
    return null
  }

  try {
    const res = await callWithRecovery('get-api-key', { openid, token, provider })
    const result = res.result || {}

    if (result.code === 0) {
      const keyData: EncryptedKeyData = { encryptedKey: result.encryptedKey, iv: result.iv }
      return aes256CbcDecrypt(keyData.encryptedKey, undefined, keyData.iv)
    }
    logger.error('ApiKey', 'get-api-key failed', new Error(result.msg || 'get-api-key failed'), { code: result.code })
    return null
  } catch (e: any) {
    logger.error('ApiKey', 'fetchKey failed', e)
    return null
  }
}
