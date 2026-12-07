import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/voice-manager/index.js'
import { getMock } from '../setup'

let collection: any
let openApi: any
let fetchMock: any

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  openApi = mock.openApi
  fetchMock = mock.fetch
})

describe('voice-manager', () => {
  describe('参数校验', () => {
    it('缺少 openid 时返回 -1', async () => {
      const result = await mod.main({ token: 'test-token', action: 'listVoices' }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('参数缺失')
    })

    it('缺少 token 时返回 -1', async () => {
      const result = await mod.main({ openid: 'test-openid', action: 'listVoices' }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('参数缺失')
    })

    it('未知 action 时返回 -1', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'unknown' }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('未知操作')
    })

    it('preheat action 不打 SF/DB，返回 code=0 + preheated=true + 走完 base64 序列化', async () => {
      let sfCalled = false
      let dbWriteCalled = false
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.add = vi.fn(async () => { dbWriteCalled = true; return { _id: 'should-not-write' } })
      globalThis.fetch = async () => {
        sfCalled = true
        return {
          ok: true, status: 200, text: async () => '',
          json: async () => ({ uri: 'siliconflow://voice/should-not-call' })
        }
      }
      const result: any = await mod.main({ openid: 'oPreheat1aaaa', token: 'test-token', action: 'preheat' }, {})
      expect(result.code).toBe(0)
      expect(result.preheated).toBe(true)
      expect(result.ms).toBeGreaterThanOrEqual(0)
      expect(sfCalled).toBe(false)
      expect(dbWriteCalled).toBe(false)
    })
  })

  describe('token 验证', () => {
    it('token 无效时返回 -2', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({ openid: 'test-openid', token: 'invalid-token', action: 'listVoices' }, {})
      expect(result.code).toBe(-2)
      expect(result.error).toBe('token invalid')
    })
  })

  describe('uploadVoice', () => {
    it('缺少必要参数时返回 -1', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'uploadVoice', name: 'test_voice'
      }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('参数缺失')
    })

    it('API密钥未配置时返回 -1', async () => {
      process.env.SILICON_FLOW_API_KEY = ''
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [] })
      collection.count = async () => ({ total: 1 })  // 已同意
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'uploadVoice',
        name: 'test_voice', audioBase64: 'base64data', text: 'preview text'
      }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('上传音色失败')
    })

    it('上传成功并保存记录', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sk-test-key'
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      collection.count = async () => ({ total: 1 })  // 已同意
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({ uri: 'siliconflow://voice/123' })
      })
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'uploadVoice',
        name: 'my-voice', audioBase64: 'base64data', text: 'preview text'
      }, {})
      expect(result.code).toBe(0)
      expect(result.voiceUri).toBe('siliconflow://voice/123')
      expect(result.name).toBe('my-voice')
    })

    it('API调用失败时返回 -1', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sk-test-key'
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      collection.count = async () => ({ total: 1 })  // 已同意
      globalThis.fetch = async () => { throw new Error('API error') }
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'uploadVoice',
        name: 'test_voice', audioBase64: 'base64data', text: 'preview text'
      }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('上传音色失败')
    })

    it('name超长时拒绝（防御性）', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const tooLongName = '一二三四五六七八九十' // 10个汉字
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'uploadVoice',
        name: tooLongName, audioBase64: 'base64data', text: 'preview text'
      }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toContain('最多')
    })

    it('中文name生成合规customName', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sk-test-key'
      let capturedBody: any = null
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      collection.count = async () => ({ total: 1 })  // 已同意
      globalThis.fetch = async (_url: any, init: any) => {
        capturedBody = JSON.parse(init.body)
        return {
          ok: true, status: 200, text: async () => '',
          json: async () => ({ uri: 'siliconflow://voice/123' })
        }
      }
      const result = await mod.main({
        openid: 'oWK9j3cRlgAexr-LDkOxU9p97ey4', token: 'test-token', action: 'uploadVoice',
        name: '贝塔11', audioBase64: 'base64data', text: 'preview text'
      }, {})
      expect(result.code).toBe(0)
      // customName 不应直接是中文
      expect(capturedBody.customName).toMatch(/^[a-zA-Z0-9_-]+$/)
      expect(capturedBody.customName).toMatch(/^oWK9j3cRlg_/)
    })

    it('mp3 data URI 走通 uploadVoice（直接转发，不做服务端处理）', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sk-test-key'
      let sfCalled = false
      let sfAudioReceived = ''
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      collection.count = async () => ({ total: 1 })
      collection.add = async () => ({ _id: 'role-1' })
      globalThis.fetch = (async (_url: any, opts: any) => {
        sfCalled = true
        sfAudioReceived = JSON.parse(opts.body).audio
        return {
          ok: true, status: 200, text: async () => '',
          json: async () => ({ uri: 'siliconflow://voice/regression' })
        }
      }) as any
      const fakeMp3Base64 = Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000fake-mp3-bytes').toString('base64')
      const mp3DataUri = 'data:audio/mp3;base64,' + fakeMp3Base64
      const result = await mod.main({
        openid: 'oMp3Regress1', token: 'test-token', action: 'uploadVoice',
        name: 'regress', audioBase64: mp3DataUri, text: 'preview text'
      }, {})
      expect(result.code).toBe(0)
      expect(sfCalled).toBe(true)
      expect(sfAudioReceived).toBe(mp3DataUri) // 原样转发
    })

    it('audioFileID 路径：从云存储下载后转 base64 上传', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sk-test-key'
      let sfAudioReceived = ''
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      collection.count = async () => ({ total: 1 })
      collection.add = async () => ({ _id: 'role-fid' })
      // mock cloud.downloadFile
      const { getMock } = await import('../setup')
      const mockCloud = getMock().cloud
      mockCloud.downloadFile = async () => ({
        fileContent: Buffer.from('fake-mp3-bytes')
      })
      mockCloud.deleteFile = async () => ({ fileList: [] })
      globalThis.fetch = (async (_url: any, opts: any) => {
        sfAudioReceived = JSON.parse(opts.body).audio
        return {
          ok: true, status: 200, text: async () => '',
          json: async () => ({ uri: 'siliconflow://voice/fid-test' })
        }
      }) as any
      const expectedBase64 = Buffer.from('fake-mp3-bytes').toString('base64')
      const result = await mod.main({
        openid: 'oFileIDTest1', token: 'test-token', action: 'uploadVoice',
        name: 'fileid-test', audioFileID: 'cloud://env-xxx/voice-uploads/oFileIDTest1/test.mp3', text: 'preview text'
      }, {})
      expect(result.code).toBe(0)
      expect(result.voiceUri).toBe('siliconflow://voice/fid-test')
      expect(sfAudioReceived).toBe(`data:audio/mp3;base64,${expectedBase64}`)
    })

    it('裸 base64 自动拼 mp3 data URI 前缀', async () => {
      process.env.SILICON_FLOW_API_KEY = 'sk-test-key'
      let sfAudioReceived = ''
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      collection.count = async () => ({ total: 1 })
      collection.add = async () => ({ _id: 'role-2' })
      globalThis.fetch = (async (_url: any, opts: any) => {
        sfAudioReceived = JSON.parse(opts.body).audio
        return {
          ok: true, status: 200, text: async () => '',
          json: async () => ({ uri: 'siliconflow://voice/prefix' })
        }
      }) as any
      const bareBase64 = Buffer.from('fake-mp3-bytes').toString('base64')
      const result = await mod.main({
        openid: 'oMp3Prefix1', token: 'test-token', action: 'uploadVoice',
        name: 'prefix', audioBase64: bareBase64, text: 'preview text'
      }, {})
      expect(result.code).toBe(0)
      expect(sfAudioReceived).toBe(`data:audio/mp3;base64,${bareBase64}`)
    })
  })

  describe('listVoices', () => {
    it('返回用户所有自定义角色', async () => {
      const future = new Date(Date.now() + 86400000)
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({
          data: [
            { _id: 'voice1', name: 'Voice 1', siliconflow_uri: 'uri1', created_at: future },
            { _id: 'voice2', name: 'Voice 2', siliconflow_uri: 'uri2', created_at: future }
          ]
        })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'listVoices' }, {})
      expect(result.code).toBe(0)
      expect(result.voices).toHaveLength(2)
      expect(result.voices[0].name).toBe('Voice 1')
    })

    it('无角色时返回空数组', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [] })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'listVoices' }, {})
      expect(result.code).toBe(0)
      expect(result.voices).toHaveLength(0)
    })
  })

  describe('deleteVoice', () => {
    it('缺少 voiceId 时返回 -1', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'deleteVoice' }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('参数缺失')
    })

    it('角色不存在时返回 -1', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [] })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'deleteVoice', voiceId: 'nonexistent' }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('角色不存在')
    })

    it('删除成功并物理删除记录', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ _id: 'voice1', siliconflow_uri: 'uri1', name: 'Test Voice' }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      openApi.request = async () => ({})
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'deleteVoice', voiceId: 'voice1' }, {})
      expect(result.code).toBe(0)
      expect(result.deleted).toBe(true)
    })

    it('API调用失败时仍物理删除记录', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ _id: 'voice2', siliconflow_uri: 'uri2', name: 'Voice 2' }] })
        .mockResolvedValueOnce({ data: [{ value: 'api-key-123' }] })
      openApi.request = async () => { throw new Error('API error') }
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'deleteVoice', voiceId: 'voice2' }, {})
      expect(result.code).toBe(0)
      expect(result.deleted).toBe(true)
    })
  })

  describe('checkConsent', () => {
    it('用户已同意时返回 hasConsent=true', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.count = async () => ({ total: 1 })
      const result = await mod.main({ openid: 'user-consented', token: 'test-token', action: 'checkConsent' }, {})
      expect(result.code).toBe(0)
      expect(result.hasConsent).toBe(true)
    })

    it('用户未同意时返回 hasConsent=false', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.count = async () => ({ total: 0 })
      const result = await mod.main({ openid: 'user-no-consent', token: 'test-token', action: 'checkConsent' }, {})
      expect(result.code).toBe(0)
      expect(result.hasConsent).toBe(false)
    })
  })

  describe('recordConsent', () => {
    it('记录成功时返回 code=0', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.count = async () => ({ total: 0 })
      collection.add = async () => ({ _id: 'consent-123' })
      const result = await mod.main({ openid: 'user-new', token: 'test-token', action: 'recordConsent' }, {})
      expect(result.code).toBe(0)
      expect(result.recorded).toBe(true)
    })

    it('同意记录已存在时不会重复创建', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.count = async () => ({ total: 1 })
      const result = await mod.main({ openid: 'user-existing', token: 'test-token', action: 'recordConsent' }, {})
      expect(result.code).toBe(0)
      expect(result.recorded).toBe(true)
    })
  })

  describe('uploadVoice consent 拦截', () => {
    it.skip('未同意用户上传音色时应被拒绝', async () => {
      // 本地方案：同意状态只存本地缓存，云函数不校验
    })
  })

  describe('历史数据兼容性', () => {
    it.skip('checkConsent 应正确处理历史角色', async () => {
      // 本地方案：不再使用云函数校验
    })
  })

  describe('listMyShares', () => {
    it('应返回 from_openid 匹配且按 created_at desc 的 share_records', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const fakeRecords = [
        { _id: 's2', from_openid: 'user-a', to_openid: 'user-b', prompt: 'p2', voice_uri: 'v2', created_at: new Date('2026-01-02') },
        { _id: 's1', from_openid: 'user-a', to_openid: 'user-c', prompt: 'p1', voice_uri: null, created_at: new Date('2026-01-01') }
      ]
      const db = getMock().db
      db.collection = (name: string) => {
        if (name === 'share_records') {
          return {
            where: () => ({
              orderBy: () => ({
                skip: () => ({
                  limit: () => ({ get: async () => ({ data: fakeRecords }) })
                })
              })
            })
          }
        }
        return collection
      }
      const result = await mod.main({ openid: 'user-a', token: 'test-token', action: 'listMyShares' }, {})
      expect(result.code).toBe(0)
      expect(result.shares.length).toBe(2)
      expect(result.shares[0].shareId).toBe('s2')
      expect(result.shares[1].shareId).toBe('s1')
      expect(result.shares[0].voiceUri).toBe('v2')
    })
  })

  describe('saveSharedVoice', () => {
    it('缺少参数时返回 -1', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'saveSharedVoice', voiceUri: 'uri1' }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('参数缺失')
    })

    it('已存在相同声音时返回 already_exists', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.count = vi.fn()
        .mockResolvedValueOnce({ total: 1 })  // existing voice
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'saveSharedVoice',
        voiceUri: 'uri1', fromOpenid: 'from-user'
      }, {})
      expect(result.code).toBe(0)
      expect(result.saved).toBe(false)
      expect(result.reason).toBe('already_exists')
    })

    it('配额满时返回 quota_exceeded', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      collection.count = vi.fn()
        .mockResolvedValueOnce({ total: 0 })  // no existing voice
        .mockResolvedValueOnce({ total: 5 })  // quota full
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'saveSharedVoice',
        voiceUri: 'uri1', fromOpenid: 'from-user'
      }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('quota_exceeded')
    })

    it('源声音不存在时返回 voice_not_found', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })  // token
        .mockResolvedValueOnce({ data: [] })  // system_config (loadCustomRoleLimit) → fallback default=5
        .mockResolvedValueOnce({ data: [] })  // source voice not found
      collection.count = vi.fn()
        .mockResolvedValueOnce({ total: 0 })  // no existing voice
        .mockResolvedValueOnce({ total: 1 })  // quota ok
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'saveSharedVoice',
        voiceUri: 'uri1', fromOpenid: 'from-user'
      }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('voice_not_found')
    })

    it('保存成功时返回 saved=true', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })  // token
        .mockResolvedValueOnce({ data: [] })  // system_config (loadCustomRoleLimit) → fallback default=5
        .mockResolvedValueOnce({ data: [{ name: 'Test Voice', siliconflow_uri: 'uri1' }] })  // source voice found
      collection.count = vi.fn()
        .mockResolvedValueOnce({ total: 0 })  // no existing voice
        .mockResolvedValueOnce({ total: 1 })  // quota ok
      collection.add = async () => ({ _id: 'new-voice' })
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'saveSharedVoice',
        voiceUri: 'uri1', fromOpenid: 'from-user'
      }, {})
      expect(result.code).toBe(0)
      expect(result.saved).toBe(true)
    })
  })

  describe('音频处理函数', () => {
    it('mp3 直传：不做服务端 trim/fade/编码', () => {
      const { _test } = mod as any
      expect(typeof _test.uploadVoiceForTest).toBe('function')
      // mp3 录音方案下，服务端不做任何音频处理，原样转发给 SF
    })
  })

  describe('resolveSharedVoice', () => {
    const VALID_VOICE_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
    const FROM_OPENID = 'fromOpenid12345678901234'

    it('缺少 fromOpenid 或 voiceId 应返回 -1', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'resolveSharedVoice', voiceId: VALID_VOICE_ID }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('参数缺失')

      const r2 = await mod.main({ openid: 'test-openid', token: 'test-token', action: 'resolveSharedVoice', fromOpenid: FROM_OPENID }, {})
      expect(r2.code).toBe(-1)
    })

    it('voiceId 不是 24 位 hex 应返回 -4', async () => {
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'resolveSharedVoice',
        fromOpenid: FROM_OPENID, voiceId: 'not-valid-id'
      }, {})
      expect(result.code).toBe(-4)
      expect(result.error).toBe('voiceId 格式错误')
    })

    it('token 无效应返回 -2', async () => {
      collection.get = async () => ({ data: [] })
      const result = await mod.main({
        openid: 'test-openid', token: 'invalid-token', action: 'resolveSharedVoice',
        fromOpenid: FROM_OPENID, voiceId: VALID_VOICE_ID
      }, {})
      expect(result.code).toBe(-2)
    })

    it('音色不存在应返回 -3 voice_not_found', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [] })
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'resolveSharedVoice',
        fromOpenid: FROM_OPENID, voiceId: VALID_VOICE_ID
      }, {})
      expect(result.code).toBe(-3)
      expect(result.error).toBe('voice_not_found')
    })

    it('成功时应返回 name + voiceUri', async () => {
      collection.get = vi.fn()
        .mockResolvedValueOnce({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
        .mockResolvedValueOnce({ data: [{ _id: VALID_VOICE_ID, name: '妈妈的声音', siliconflow_uri: 'speech:test:uri' }] })
      const result = await mod.main({
        openid: 'test-openid', token: 'test-token', action: 'resolveSharedVoice',
        fromOpenid: FROM_OPENID, voiceId: VALID_VOICE_ID
      }, {})
      expect(result.code).toBe(0)
      expect(result.name).toBe('妈妈的声音')
      expect(result.voiceUri).toBe('speech:test:uri')
    })
  })

  describe('listMyShares - voiceName join', () => {
    it('share_records.voice_id 匹配时返回 voiceName', async () => {
      const VALID_VOICE_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
      const fakeRecords = [
        { _id: 's1', from_openid: 'user-a', to_openid: 'user-b', prompt: 'p', voice_uri: 'v', voice_id: VALID_VOICE_ID, created_at: new Date('2026-01-01') }
      ]
      const fakeVoice = [{ _id: VALID_VOICE_ID, name: '妈妈的声音' }]
      let voiceQueryCount = 0
      const db = getMock().db
      db.collection = (name: string) => {
        if (name === 'share_records') {
          return {
            where: () => ({
              orderBy: () => ({
                skip: () => ({
                  limit: () => ({ get: async () => ({ data: fakeRecords }) })
                })
              })
            })
          }
        }
        if (name === 'custom_voice_roles') {
          voiceQueryCount++
          const c = collection
          c.get = async () => ({ data: fakeVoice })
          return c
        }
        return collection
      }
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'user-a', token: 'test-token', action: 'listMyShares' }, {})
      expect(result.code).toBe(0)
      expect(result.shares[0].voiceId).toBe(VALID_VOICE_ID)
      expect(result.shares[0].voiceName).toBe('妈妈的声音')
      expect(voiceQueryCount).toBeGreaterThan(0)
    })

    it('share_records.voice_id 已删除时 voiceName 为 null', async () => {
      const fakeRecords = [
        { _id: 's1', from_openid: 'user-a', to_openid: 'user-b', prompt: 'p', voice_uri: 'v', voice_id: 'deletedvoiceid12345abcde', created_at: new Date('2026-01-01') }
      ]
      const db = getMock().db
      db.collection = (name: string) => {
        if (name === 'share_records') {
          return {
            where: () => ({
              orderBy: () => ({
                skip: () => ({
                  limit: () => ({ get: async () => ({ data: fakeRecords }) })
                })
              })
            })
          }
        }
        if (name === 'custom_voice_roles') {
          collection.get = async () => ({ data: [] })
          return collection
        }
        return collection
      }
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'user-a', token: 'test-token', action: 'listMyShares' }, {})
      expect(result.code).toBe(0)
      expect(result.shares[0].voiceId).toBe('deletedvoiceid12345abcde')
      expect(result.shares[0].voiceName).toBe(null)
    })

    it('voice_id 为 null 时 voiceId/voiceName 都为 null', async () => {
      const fakeRecords = [
        { _id: 's1', from_openid: 'user-a', to_openid: 'user-b', prompt: 'p', voice_uri: 'v', voice_id: null, created_at: new Date('2026-01-01') }
      ]
      const db = getMock().db
      db.collection = (name: string) => {
        if (name === 'share_records') {
          return {
            where: () => ({
              orderBy: () => ({
                skip: () => ({
                  limit: () => ({ get: async () => ({ data: fakeRecords }) })
                })
              })
            })
          }
        }
        return collection
      }
      collection.get = async () => ({ data: [{ token: 'test-token', is_active: true, expires: Date.now() + 100000 }] })
      const result = await mod.main({ openid: 'user-a', token: 'test-token', action: 'listMyShares' }, {})
      expect(result.code).toBe(0)
      expect(result.shares[0].voiceId).toBe(null)
      expect(result.shares[0].voiceName).toBe(null)
    })
  })
})
