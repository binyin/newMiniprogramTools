/**
 * custom-voice.service.test.ts（Task 17 / R193 / R195 / R196）
 *
 * 覆盖 services/custom-voice.service.ts 的 HTTP 迁移：
 *   - list    → GET  /api/v1/voices
 *   - upload  → wx.uploadFile POST /api/v1/voices（multipart: file + formData name/text）
 *   - delete  → DELETE /api/v1/voices/:id
 *   - shared  → GET /api/v1/voices/shared/:id?fromOpenid=
 *   - preheatVoice 已删除
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { configureHttpClient } = require('../../services/http-client.js')
const { authSession } = require('../../runtime/auth.js')
const { state } = require('../../runtime/state.js')
const { APP_ID } = require('../../runtime/config.js')
const service = require('../../services/custom-voice.service.js')

function getWx() {
  return (globalThis as any).wx
}

function makeAudioBuffer(byteLength = 8): ArrayBuffer {
  const buf = new ArrayBuffer(byteLength)
  const view = new Uint8Array(buf)
  for (let i = 0; i < byteLength; i++) view[i] = i
  return buf
}

function mockRequest(responder: (opts: any) => any) {
  const fn = vi.fn((opts: any) => {
    opts.success({ statusCode: 200, header: {}, ...responder(opts) })
  })
  getWx().request = fn
  return fn
}

function mockUpload(responder: (opts: any) => any) {
  const fn = vi.fn((opts: any) => {
    const res = responder(opts)
    opts.success({ statusCode: 200, data: '', ...res })
  })
  getWx().uploadFile = fn
  return fn
}

beforeEach(() => {
  state.authToken = 'mock-token'
  configureHttpClient({ baseUrl: 'https://api.test', appId: 'wx-app', session: authSession })
  const wx = getWx()
  wx._clearStorage()
})

describe('loadCustomVoicesWithLimit', () => {
  it('GET /api/v1/voices，读取 res.voices（字段 siliconflow_uri 保持）', async () => {
    const request = mockRequest(() => ({
      data: {
        code: 0,
        voices: [{ id: 'v1', name: '角色一', siliconflow_uri: 'speech:vf1', created_at: '2026-01-01' }],
        current: 1,
        limit: 5
      }
    }))

    const result = await service.loadCustomVoicesWithLimit()

    expect(result.voices).toHaveLength(1)
    expect(result.voices[0].siliconflow_uri).toBe('speech:vf1')
    expect(request.mock.calls[0][0].url).toBe('https://api.test/api/v1/voices')
  })
})

describe('uploadCustomVoice', () => {
  it('wx.uploadFile 直传 /api/v1/voices：header + formData + file 字段', async () => {
    const upload = mockUpload(() => ({
      statusCode: 200,
      data: JSON.stringify({ code: 0, voiceUri: 'speech:vf1', id: 'v1', name: 'n', preview_text: 't' })
    }))
    const fsm = getWx().getFileSystemManager()
    const unlinkSpy = vi.spyOn(fsm, 'unlink')

    const result = await service.uploadCustomVoice('n', makeAudioBuffer(8), 't')

    expect(result).toEqual({ success: true, voiceUri: 'speech:vf1' })
    const opts = upload.mock.calls[0][0]
    expect(opts.url).toBe('https://api.test/api/v1/voices')
    expect(opts.name).toBe('file')
    expect(opts.formData).toEqual({ name: 'n', text: 't' })
    expect(opts.header['X-App-Id']).toBe(APP_ID)
    expect(opts.header.Authorization).toBe('Bearer mock-token')
    expect(unlinkSpy).toHaveBeenCalled()
  })

  it('401 时调 authSession.refresh() 后只重试一次', async () => {
    const refresh = vi.spyOn(authSession, 'refresh').mockResolvedValue('new-token')
    const upload = mockUpload((opts) => {
      if (opts.header.Authorization === 'Bearer mock-token') {
        return { statusCode: 401, data: JSON.stringify({ code: 401 }) }
      }
      return { statusCode: 200, data: JSON.stringify({ code: 0, voiceUri: 'speech:vf2' }) }
    })

    const result = await service.uploadCustomVoice('n', makeAudioBuffer(8), 't')

    expect(result).toEqual({ success: true, voiceUri: 'speech:vf2' })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][0].header.Authorization).toBe('Bearer new-token')
  })

  it('未登录：success=false error=未登录，不调 uploadFile', async () => {
    state.authToken = null
    getWx()._clearStorage()
    const upload = mockUpload(() => ({ statusCode: 200, data: '{}' }))

    const result = await service.uploadCustomVoice('n', makeAudioBuffer(8), 't')

    expect(result).toEqual({ success: false, error: '未登录' })
    expect(upload).not.toHaveBeenCalled()
  })

  it('业务失败：读 body.error', async () => {
    mockUpload(() => ({ statusCode: 200, data: JSON.stringify({ code: -1, error: 'quota exceeded' }) }))
    const result = await service.uploadCustomVoice('n', makeAudioBuffer(8), 't')
    expect(result).toEqual({ success: false, error: 'quota exceeded' })
  })

  it('uploadFile 抛异常：返回通用错误文案', async () => {
    const wx = getWx()
    wx.uploadFile = vi.fn((opts: any) => opts.fail({ errMsg: 'network down' }))
    const result = await service.uploadCustomVoice('n', makeAudioBuffer(8), 't')
    expect(result).toEqual({ success: false, error: '上传时遇到问题，请稍后再试' })
  })
})

describe('deleteCustomVoice', () => {
  it('DELETE /api/v1/voices/:id，服务端 200 + code 0 即成功', async () => {
    const request = mockRequest(() => ({ statusCode: 200, data: { code: 0 } }))

    const result = await service.deleteCustomVoice('v1')

    expect(result).toEqual({ success: true })
    const opts = request.mock.calls[0][0]
    expect(opts.method).toBe('DELETE')
    expect(opts.url).toBe('https://api.test/api/v1/voices/v1')
  })
})

describe('resolveSharedVoice', () => {
  it('GET /api/v1/voices/shared/:voiceId?fromOpenid=，读取 res.voiceUri', async () => {
    const request = mockRequest(() => ({
      data: { code: 0, name: '分享角色', voiceUri: 'speech:shared' }
    }))

    const result = await service.resolveSharedVoice('ou_from', 'voice_1')

    expect(result).toEqual({ code: 0, name: '分享角色', voiceUri: 'speech:shared' })
    expect(request.mock.calls[0][0].url).toBe(
      'https://api.test/api/v1/voices/shared/voice_1?fromOpenid=ou_from'
    )
  })
})

describe('preheatVoice', () => {
  it('已删除（HTTP 下无需云函数预热）', () => {
    expect(service.preheatVoice).toBeUndefined()
  })
})
