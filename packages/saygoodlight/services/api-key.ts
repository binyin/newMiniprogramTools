import { logger } from '../utils/logger.js'
import { aes256CbcDecrypt } from '../utils/crypto.js'
import { apiRequest } from './http-client.js'
import { authSession } from '../runtime/auth.js'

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
  if (!authSession.getToken()) return null

  try {
    const res: any = await apiRequest('/keys/llm', { method: 'POST', data: { provider } })
    if (res?.code === 0 && res.encryptedKey) {
      const keyData: EncryptedKeyData = { encryptedKey: res.encryptedKey, iv: res.iv }
      return aes256CbcDecrypt(keyData.encryptedKey, undefined, keyData.iv)
    }
    logger.error('ApiKey', 'keys/llm failed', new Error(res?.error || res?.msg || 'keys/llm failed'), { code: res?.code })
    return null
  } catch (e: any) {
    logger.error('ApiKey', 'fetchKey failed', e)
    return null
  }
}
