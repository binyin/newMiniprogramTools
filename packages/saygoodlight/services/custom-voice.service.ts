/**
 * custom-voice.service.ts - 自定义音色服务
 * 
 * 处理自定义音色的加载、选择、管理
 */

import { logger } from '../utils/logger.js'

export interface CustomVoiceRole {
  id: string
  name: string
  siliconflow_uri: string
  created_at: Date
}

export interface CustomVoiceListResult {
  voices: CustomVoiceRole[]
}

/**
 * 加载用户自定义角色列表
 */
export async function loadCustomVoices(): Promise<CustomVoiceRole[]> {
  const result = await loadCustomVoicesWithLimit()
  return result.voices
}

export async function loadCustomVoicesWithLimit(): Promise<CustomVoiceListResult> {
  try {
    const openid = wx.getStorageSync('openid')
    const authData = wx.getStorageSync('auth_data')
    const token = authData?.token
    
    if (!openid || !token) {
      logger.warn('CustomVoice', 'loadCustomVoices not logged in', { hasOpenid: !!openid, hasToken: !!token })
      return { voices: [] }
    }
    
    logger.debug('CustomVoice', 'loadCustomVoices start', { openid })
    const result = await wx.cloud.callFunction({
      name: 'voice-manager',
      data: {
        action: 'listVoices',
        openid,
        token
      }
    })
    
    const res = result.result || {}
    if (res.code === 0 && res.voices) {
      logger.debug('CustomVoice', 'loadCustomVoices success', { openid, count: res.voices.length })
      return { voices: res.voices }
    }
    
    logger.warn('CustomVoice', 'loadCustomVoices biz failed', { openid, code: res.code, error: res.error })
    return { voices: [] }
  } catch (e) {
    logger.error('CustomVoice', 'loadCustomVoices', e, { })
    return { voices: [] }
  }
}

/**
 * 预热云函数 voice-manager
 *
 * 触发场景：用户进入录音状态（onStartRecording）即 fire-and-forget 调用
 * 云函数收到 action=preheat 后做一次 base64 → data URI 序列化，warm V8 JIT，
 * 让随后 uploadVoice 避开首次冷启动（~1s 量级）。
 *
 * 规则：
 *   - 防抖 5 分钟：录音反复进退不会反复 preheat
 *   - 错误吞掉：预热失败不阻塞录音主流程
 *   - 未登录跳过
 */
const PREHEAT_TTL_MS = 5 * 60 * 1000
let _lastPreheatAt = 0
let _preheatInFlight = false

export async function preheatVoice(): Promise<void> {
  if (_preheatInFlight) {
    logger.debug('CustomVoice', 'preheatVoice already in flight, skip')
    return
  }
  const now = Date.now()
  if (now - _lastPreheatAt < PREHEAT_TTL_MS) {
    logger.debug('CustomVoice', 'preheatVoice within TTL, skip', { sinceLastMs: now - _lastPreheatAt })
    return
  }
  const openid = wx.getStorageSync('openid')
  const authData = wx.getStorageSync('auth_data')
  const token = authData?.token
  if (!openid || !token) {
    logger.debug('CustomVoice', 'preheatVoice no auth, skip', { hasOpenid: !!openid, hasToken: !!token })
    return
  }
  _preheatInFlight = true
  try {
    logger.info('CustomVoice', 'preheatVoice start', { openid })
    await wx.cloud.callFunction({
      name: 'voice-manager',
      data: { action: 'preheat', openid, token }
    })
    _lastPreheatAt = Date.now()
    logger.info('CustomVoice', 'preheatVoice success', { openid })
  } catch (e) {
    logger.warn('CustomVoice', 'preheatVoice failed (non-blocking)', { error: (e as any)?.message })
  } finally {
    _preheatInFlight = false
  }
}

/**
 * 上传自定义音色
 *
 * 流程：mp3 ArrayBuffer → wx.cloud.uploadFile 上传到云存储 →
 * callFunction 传 fileID（小字符串）→ 云函数 downloadFile + 调 SF API。
 *
 * 为什么不用 callFunction 直传 ArrayBuffer：
 * wx.cloud.callFunction 对 ≥~80KB 的 payload 存在隐性限制，
 * 请求会 poll 超时（-404012）从未到达云端。
 */
export async function uploadCustomVoice(
  name: string,
  audioBuffer: ArrayBuffer,
  text: string
): Promise<{ success: boolean; voiceUri?: string; error?: string }> {
  try {
    const openid = wx.getStorageSync('openid')
    const authData = wx.getStorageSync('auth_data')
    const token = authData?.token

    if (!openid || !token) {
      logger.warn('CustomVoice', 'uploadCustomVoice not logged in', { name })
      return { success: false, error: '未登录' }
    }

    logger.info('CustomVoice', 'uploadCustomVoice start', { name, bufferSize: audioBuffer?.byteLength, textLength: text?.length })

    // Step 1: ArrayBuffer → 临时文件（wx.cloud.uploadFile 客户端只支持 filePath）
    const tempPath = `${wx.env.USER_DATA_PATH}/_cv_upload_${Date.now()}.mp3`
    const fsm = wx.getFileSystemManager()
    fsm.writeFileSync(tempPath, audioBuffer, 'binary')
    logger.debug('CustomVoice', 'temp file written', { tempPath, bytes: audioBuffer.byteLength })

    // Step 2: 上传到云存储
    const uploadTs = Date.now()
    const cloudPath = `voice-uploads/${openid}/${Date.now()}_${name}.mp3`
    const uploadRes = await wx.cloud.uploadFile({
      cloudPath,
      filePath: tempPath
    })

    // 清理临时文件
    try { fsm.unlinkSync(tempPath) } catch (_e) { /* ignore */ }

    const fileID = uploadRes.fileID
    const uploadMs = Date.now() - uploadTs
    logger.info('CustomVoice', 'uploadCustomVoice cloud upload done', { fileID, uploadMs })

    if (!fileID) {
      return { success: false, error: '文件上传失败' }
    }

    // Step 2: callFunction 传 fileID（小字符串，无超时问题）
    const callTs = Date.now()
    const result = await wx.cloud.callFunction({
      name: 'voice-manager',
      data: {
        action: 'uploadVoice',
        openid,
        token,
        name,
        audioFileID: fileID,
        text
      }
    })
    const callMs = Date.now() - callTs
    logger.info('CustomVoice', 'uploadCustomVoice cloud function done', { callMs })

    const res = result.result || {}
    if (res.code === 0) {
      logger.info('CustomVoice', 'uploadCustomVoice success', { name, voiceUri: res.voiceUri, uploadMs, callMs })
      return { success: true, voiceUri: res.voiceUri }
    }

    logger.warn('CustomVoice', 'uploadCustomVoice biz failed', { name, code: res.code, error: res.error })
    return { success: false, error: res.error || '上传失败' }
  } catch (e) {
    logger.error('CustomVoice', 'uploadCustomVoice', e, { name, bufferSize: audioBuffer?.byteLength })
    return { success: false, error: '上传时遇到问题，请稍后再试' }
  }
}

/**
 * 删除自定义音色
 */
export async function deleteCustomVoice(
  voiceId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const openid = wx.getStorageSync('openid')
    const authData = wx.getStorageSync('auth_data')
    const token = authData?.token
    
    if (!openid || !token) {
      logger.warn('CustomVoice', 'deleteCustomVoice not logged in', { voiceId })
      return { success: false, error: '未登录' }
    }
    
    logger.info('CustomVoice', 'deleteCustomVoice start', { voiceId })
    
    const result = await wx.cloud.callFunction({
      name: 'voice-manager',
      data: {
        action: 'deleteVoice',
        openid,
        token,
        voiceId
      }
    })
    
    const res = result.result || {}
    if (res.code === 0) {
      logger.info('CustomVoice', 'deleteCustomVoice success', { voiceId })
      return { success: true }
    }
    
    logger.warn('CustomVoice', 'deleteCustomVoice biz failed', { voiceId, code: res.code, error: res.error })
    return { success: false, error: res.error || '删除失败' }
  } catch (e) {
    logger.error('CustomVoice', 'deleteCustomVoice', e, { voiceId })
    return { success: false, error: '删除失败，请重试' }
  }
}

/**
 * 根据角色ID获取音色URI
 */
export async function getVoiceUriByRoleId(roleId: string): Promise<string | null> {
  if (!roleId.startsWith('custom_')) {
    logger.debug('CustomVoice', 'getVoiceUriByRoleId not custom role', { roleId })
    return null
  }

  try {
    const voices = await loadCustomVoices()
    const voiceId = roleId.replace('custom_', '')
    const voice = voices.find(v => v.id === voiceId)
    const uri = voice?.siliconflow_uri || null
    logger.debug('CustomVoice', 'getVoiceUriByRoleId result', { roleId, voiceId, found: !!uri })
    return uri
  } catch (e) {
    logger.error('CustomVoice', 'getVoiceUriByRoleId', e, { roleId })
    return null
  }
}

/**
 * 按 fromOpenid + voiceId 查询分享方音色
 * 用于分享接收方解析 voiceId → voiceUri
 * 返回结构与云函数一致：成功 {code:0, name, voiceUri}，失败 {code, error}
 */
export async function resolveSharedVoice(
  fromOpenid: string,
  voiceId: string
): Promise<{ code: number; name?: string; voiceUri?: string; error?: string }> {
  try {
    const openid = (wx as any).getStorageSync('openid')
    const authData = (wx as any).getStorageSync('auth_data')
    const token = authData?.token
    if (!openid || !token) {
      logger.warn('CustomVoice', 'resolveSharedVoice not logged in', { fromOpenid, voiceId })
      return { code: -1, error: '未登录' }
    }
    logger.info('CustomVoice', 'resolveSharedVoice start', { fromOpenid, voiceId })
    const result = await (wx as any).cloud.callFunction({
      name: 'voice-manager',
      data: { action: 'resolveSharedVoice', openid, token, fromOpenid, voiceId }
    })
    const res = result.result || {}
    if (res.code === 0) {
      logger.info('CustomVoice', 'resolveSharedVoice success', { fromOpenid, voiceId, name: res.name })
      return { code: 0, name: res.name, voiceUri: res.voiceUri }
    }
    logger.warn('CustomVoice', 'resolveSharedVoice biz failed', { fromOpenid, voiceId, code: res.code, error: res.error })
    return { code: res.code ?? -1, error: res.error || '查询失败' }
  } catch (e: any) {
    logger.error('CustomVoice', 'resolveSharedVoice', e, { fromOpenid, voiceId })
    return { code: -1, error: 'resolve failed' }
  }
}
