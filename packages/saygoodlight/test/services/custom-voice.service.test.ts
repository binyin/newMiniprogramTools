/**
 * custom-voice.service.test.ts
 *
 * 覆盖 services/custom-voice.service.ts:uploadCustomVoice 的云存储上传路径：
 *   - 客户端 ArrayBuffer → wx.cloud.uploadFile → 云存储
 *   - callFunction 传 audioFileID（小字符串）给 voice-manager
 *   - 未登录 / biz 失败 / 异常 各分支
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

function getWx() {
  return (globalThis as any).wx
}

function makeAudioBuffer(byteLength = 8): ArrayBuffer {
  const buf = new ArrayBuffer(byteLength)
  const view = new Uint8Array(buf)
  for (let i = 0; i < byteLength; i++) view[i] = i
  return buf
}

describe('uploadCustomVoice（云存储 + fileID 传输路径）', () => {
  beforeEach(() => {
    const wx = getWx()
    wx._clearStorage()
    wx._getStorage().set('openid', 'ouAbc1')
    wx._getStorage().set('auth_data', { token: 'tk-test-123' })
    vi.spyOn(wx.cloud, 'uploadFile').mockImplementation(async () => ({
      fileID: 'cloud://env-xxx/voice-uploads/ouAbc1/test.mp3'
    }))
    vi.spyOn(wx.cloud, 'callFunction').mockImplementation(async () => ({
      result: { code: 0, voiceUri: 'speech:vf1' }
    }))
  })

  it('上传到云存储后传 fileID：callFunction 发 audioFileID 而非 audioBase64', async () => {
    const { uploadCustomVoice } = await import('../../services/custom-voice.service')
    const audioBuffer = makeAudioBuffer(8)
    const result = await uploadCustomVoice('n', audioBuffer, 't')
    expect(result.success).toBe(true)
    expect(result.voiceUri).toBe('speech:vf1')
    const wx = getWx()
    // 验证先 uploadFile
    expect(wx.cloud.uploadFile).toHaveBeenCalledTimes(1)
    const uploadCall = wx.cloud.uploadFile.mock.calls[0][0]
    expect(uploadCall.cloudPath).toContain('voice-uploads/ouAbc1/')
    // 验证 callFunction 传 fileID
    const call = wx.cloud.callFunction.mock.calls[0][0]
    expect(call.name).toBe('voice-manager')
    expect(call.data.action).toBe('uploadVoice')
    expect(call.data.audioFileID).toBe('cloud://env-xxx/voice-uploads/ouAbc1/test.mp3')
    expect(call.data.audioBase64).toBeUndefined()
    expect(call.data.name).toBe('n')
    expect(call.data.text).toBe('t')
  })

  it('未登录：返回 success=false error=未登录，不调云函数', async () => {
    const wx = getWx()
    wx._clearStorage()
    const { uploadCustomVoice } = await import('../../services/custom-voice.service')
    const result = await uploadCustomVoice('n', makeAudioBuffer(8), 't')
    expect(result.success).toBe(false)
    expect(result.error).toBe('未登录')
    expect(wx.cloud.uploadFile).not.toHaveBeenCalled()
    expect(wx.cloud.callFunction).not.toHaveBeenCalled()
  })

  it('业务失败：返回 success=false error=业务错误消息', async () => {
    const wx = getWx()
    vi.spyOn(wx.cloud, 'callFunction').mockImplementation(async () => ({
      result: { code: -1, error: 'quota exceeded' }
    }))
    const { uploadCustomVoice } = await import('../../services/custom-voice.service')
    const result = await uploadCustomVoice('n', makeAudioBuffer(8), 't')
    expect(result.success).toBe(false)
    expect(result.error).toBe('quota exceeded')
  })

  it('callFunction 抛异常：返回 success=false error=上传时遇到问题，请稍后再试', async () => {
    const wx = getWx()
    vi.spyOn(wx.cloud, 'callFunction').mockRejectedValue(new Error('network down'))
    const { uploadCustomVoice } = await import('../../services/custom-voice.service')
    const result = await uploadCustomVoice('n', makeAudioBuffer(8), 't')
    expect(result.success).toBe(false)
    expect(result.error).toBe('上传时遇到问题，请稍后再试')
  })
})
