/**
 * custom-voice.service.ts - 自定义音色服务
 *
 * 处理自定义音色的加载、选择、管理。
 * 传输层：自有服务器 HTTP（/voices），上传走 wx.uploadFile multipart。
 */

import { logger } from '../utils/logger.js'
import { apiRequest, getApiBaseUrl } from './http-client.js'
import { authSession } from '../runtime/auth.js'
import { APP_ID } from '../runtime/config.js'

export interface CustomVoiceRole {
  id: string
  name: string
  siliconflow_uri: string
  created_at: Date
}

export interface CustomVoiceListResult {
  voices: CustomVoiceRole[]
}

interface UploadResponse {
  statusCode: number
  data: any
}

function isLoggedIn(): boolean {
  return !!authSession.getToken()
}

/**
 * 加载用户自定义角色列表
 */
export async function loadCustomVoices(): Promise<CustomVoiceRole[]> {
  const result = await loadCustomVoicesWithLimit()
  return result.voices
}

export async function loadCustomVoicesWithLimit(): Promise<CustomVoiceListResult> {
  if (!isLoggedIn()) {
    logger.warn('CustomVoice', 'loadCustomVoices not logged in', {})
    return { voices: [] }
  }

  try {
    logger.debug('CustomVoice', 'loadCustomVoices start')
    const res: any = await apiRequest('/voices')
    if (res?.code === 0 && Array.isArray(res.voices)) {
      logger.debug('CustomVoice', 'loadCustomVoices success', { count: res.voices.length })
      return { voices: res.voices }
    }
    logger.warn('CustomVoice', 'loadCustomVoices biz failed', { code: res?.code, error: res?.error })
    return { voices: [] }
  } catch (e) {
    logger.error('CustomVoice', 'loadCustomVoices', e, {})
    return { voices: [] }
  }
}

/** 单次 multipart 上传（不自动刷新 token） */
function uploadFileToServer(tempPath: string, name: string, text: string, token: string): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: `${getApiBaseUrl()}/api/v1/voices`,
      filePath: tempPath,
      name: 'file',
      formData: { name, text },
      header: { 'X-App-Id': APP_ID, Authorization: `Bearer ${token}` },
      success: (res: any) => resolve({ statusCode: res.statusCode, data: res.data }),
      fail: (err: any) => reject(new Error(err?.errMsg || 'uploadFile failed'))
    })
  })
}

/** 401 时刷新 token 并只重试一次 */
async function sendUpload(tempPath: string, name: string, text: string): Promise<UploadResponse> {
  const token = authSession.getToken()
  if (!token) throw new Error('未登录')
  const first = await uploadFileToServer(tempPath, name, text, token)
  if (first.statusCode !== 401) return first
  logger.warn('CustomVoice', 'uploadVoice 401, refreshing token')
  const refreshed = await authSession.refresh().catch(() => null)
  if (!refreshed) throw new Error('登录已过期')
  return uploadFileToServer(tempPath, name, text, refreshed)
}

/** wx.uploadFile 的 data 是字符串，需要 JSON.parse */
function parseResponseBody(data: any): any {
  if (typeof data !== 'string') return data || {}
  try {
    return JSON.parse(data)
  } catch (e) {
    logger.warn('CustomVoice', 'upload response not JSON', { preview: data.slice(0, 120) })
    return {}
  }
}

function cleanupTempFile(fsm: any, tempPath: string): void {
  try {
    fsm.unlink({
      filePath: tempPath,
      fail: () => logger.warn('CustomVoice', 'temp file cleanup failed', { tempPath })
    })
  } catch (e) {
    logger.warn('CustomVoice', 'temp file cleanup threw', { tempPath, error: (e as any)?.message })
  }
}

/**
 * 上传自定义音色：ArrayBuffer → 临时文件 → multipart POST /voices
 */
export async function uploadCustomVoice(
  name: string,
  audioBuffer: ArrayBuffer,
  text: string
): Promise<{ success: boolean; voiceUri?: string; error?: string }> {
  if (!isLoggedIn()) {
    logger.warn('CustomVoice', 'uploadCustomVoice not logged in', { name })
    return { success: false, error: '未登录' }
  }

  const tempPath = `${(wx as any).env.USER_DATA_PATH}/_cv_upload_${Date.now()}.mp3`
  const fsm: any = wx.getFileSystemManager()
  logger.info('CustomVoice', 'uploadCustomVoice start', { name, bufferSize: audioBuffer?.byteLength, textLength: text?.length })

  try {
    fsm.writeFileSync(tempPath, audioBuffer, 'binary')
    const res = await sendUpload(tempPath, name, text)
    const body = parseResponseBody(res.data)
    if (body.code === 0 && body.voiceUri) {
      logger.info('CustomVoice', 'uploadCustomVoice success', { name, voiceUri: body.voiceUri, statusCode: res.statusCode })
      return { success: true, voiceUri: body.voiceUri }
    }
    logger.warn('CustomVoice', 'uploadCustomVoice biz failed', { name, code: body.code, error: body.error, statusCode: res.statusCode })
    return { success: false, error: body.error || '上传失败' }
  } catch (e) {
    logger.error('CustomVoice', 'uploadCustomVoice', e, { name, bufferSize: audioBuffer?.byteLength })
    return { success: false, error: '上传时遇到问题，请稍后再试' }
  } finally {
    cleanupTempFile(fsm, tempPath)
  }
}

/**
 * 删除自定义音色
 */
export async function deleteCustomVoice(
  voiceId: string
): Promise<{ success: boolean; error?: string }> {
  if (!isLoggedIn()) {
    logger.warn('CustomVoice', 'deleteCustomVoice not logged in', { voiceId })
    return { success: false, error: '未登录' }
  }

  try {
    logger.info('CustomVoice', 'deleteCustomVoice start', { voiceId })
    const res: any = await apiRequest(`/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' })
    if (res?.code === 0) {
      logger.info('CustomVoice', 'deleteCustomVoice success', { voiceId })
      return { success: true }
    }
    logger.warn('CustomVoice', 'deleteCustomVoice biz failed', { voiceId, code: res?.code, error: res?.error })
    return { success: false, error: res?.error || '删除失败' }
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
 * 返回结构保持：成功 {code:0, name, voiceUri}，失败 {code, error}
 */
export async function resolveSharedVoice(
  fromOpenid: string,
  voiceId: string
): Promise<{ code: number; name?: string; voiceUri?: string; error?: string }> {
  if (!isLoggedIn()) {
    logger.warn('CustomVoice', 'resolveSharedVoice not logged in', { fromOpenid, voiceId })
    return { code: -1, error: '未登录' }
  }

  try {
    logger.info('CustomVoice', 'resolveSharedVoice start', { fromOpenid, voiceId })
    const url = `/voices/shared/${encodeURIComponent(voiceId)}?fromOpenid=${encodeURIComponent(fromOpenid)}`
    const res: any = await apiRequest(url)
    if (res?.code === 0) {
      logger.info('CustomVoice', 'resolveSharedVoice success', { fromOpenid, voiceId, name: res.name })
      return { code: 0, name: res.name, voiceUri: res.voiceUri }
    }
    logger.warn('CustomVoice', 'resolveSharedVoice biz failed', { fromOpenid, voiceId, code: res?.code, error: res?.error })
    return { code: res?.code ?? -1, error: res?.error || '查询失败' }
  } catch (e) {
    logger.error('CustomVoice', 'resolveSharedVoice', e, { fromOpenid, voiceId })
    return { code: -1, error: 'resolve failed' }
  }
}
