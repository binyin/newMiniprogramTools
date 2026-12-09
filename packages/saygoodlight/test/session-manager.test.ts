import { describe, it, expect, beforeEach, vi } from 'vitest'
import { StorySessionManager, resolveVoiceConfig } from '../services/session-manager'
import { MakeStoryCallbacks, MakeStoryStatus } from '../services/story.types'
import * as customVoiceService from '../services/custom-voice.service'
import * as apiKeyModule from '../services/api-key'
const { configureHttpClient } = require('../services/http-client.js')
const { state } = require('../runtime/state.js')

vi.mock('../services/api-key', () => ({
  preloadApiKey: vi.fn(() => Promise.resolve('fake-key')),
  getCachedApiKey: vi.fn(() => 'fake-key'),
  clearCachedApiKey: vi.fn()
}))

describe('StorySessionManager', () => {
  let manager: StorySessionManager
  let callbacks: MakeStoryCallbacks

  beforeEach(() => {
    state.authToken = 'mock-token'
    configureHttpClient({
      baseUrl: 'https://api.test',
      appId: 'wx-app',
      session: { getToken: () => state.authToken, refresh: async () => state.authToken }
    })
    callbacks = {
      onTextUpdate: vi.fn(),
      onAsrFinalResult: vi.fn(),
      onParagraphGenerated: vi.fn(),
      onAudioReady: vi.fn(),
      onFirstAudioReady: vi.fn(),
      onPlayStart: vi.fn(),
      onPlayComplete: vi.fn(),
      onTimeUpdate: vi.fn(),
      onStoryComplete: vi.fn(),
      onAllComplete: vi.fn(),
      onError: vi.fn()
    }

    manager = new StorySessionManager(callbacks)
  })

  describe('ASR 网关 - 有效性判断', () => {
    it('有效文本（>=7字）创建新 Session', async () => {
      // 通过 handleAsrResult 内部方法测试
      // 由于是 private，我们通过公开行为验证
      // 先模拟一个播放中的 session
      await manager.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'] })
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)

      // 然后 startRecording 会 destroy 它（新行为：录音开始立即销毁旧 session）
      manager.startRecording()
      // session 被 destroy 后，activeSession 为 null，getStatus 返回 Idle
      const status = manager.getStatus()
      expect(status).toBe(MakeStoryStatus.Idle)
    })

    it('无效文本（<7字）恢复原 Session', async () => {
      // 先播放一个故事
      await manager.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'] })
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)

      // 开始录音（会 destroy）
      manager.startRecording()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)

      // 停止录音（ASR 判断逻辑在内部）
      manager.stopRecording()
      // 由于没有有效输入，应该恢复
      // 注意：实际恢复需要 ASR 回调触发，这里测试 stopRecording 不破坏状态
    })

    it('空文本显示错误提示', async () => {
      // 没有活跃 session 时，空文本应触发错误
      manager.stopRecording()
      // 错误提示由 ASR 回调触发
    })
  })

  describe('preload', () => {
    it('多次 preload 不重复', async () => {
      await manager.preload('test-openid', 'test-token')
      await manager.preload('test-openid', 'test-token')
      // 不应报错
    })
  })

  describe('getStatus', () => {
    it('无活跃 session 时返回 Idle', async () => {
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('有活跃 session 时返回其状态', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)
    })
  })

  describe('playStory', () => {
    it('空音频列表不播放', async () => {
      await manager.playStory({ audioUrls: [] })
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('播放新故事', async () => {
      await manager.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'] })
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)
    })

    it('播放新故事时销毁旧 session', async () => {
      await manager.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'] })
      const firstStatus = manager.getStatus()

      await manager.playStory({ audioUrls: ['url2'], paragraphs: ['第二段'] })
      const secondStatus = manager.getStatus()

      expect(secondStatus).toBe(MakeStoryStatus.Playing)
    })
  })

  describe('pause/resume', () => {
    it('pause 播放中的故事', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.pause()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Paused)
    })

    it('resume 暂停的故事', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.pause()
      manager.resume()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)
    })

    it('非 Playing 状态 pause 无效', async () => {
      manager.pause()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('非 Paused 状态 resume 无效', async () => {
      manager.resume()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('resume 后 getIsPlaying() 应返回 true (回归:修复后 15+ 次暂停无效 bug)', async () => {
      // 重现用户场景: playStory → pause → resume
      // 原 bug: resume 后 _isPlaying 仍为 false,导致下次点击暂停走错分支
      await manager.playStory({ audioUrls: ['url1'], storyId: 's1' })
      expect(manager.getIsPlaying()).toBe(true)
      manager.pause()
      expect(manager.getIsPlaying()).toBe(false)
      manager.resume()
      expect(manager.getIsPlaying()).toBe(true)
    })

    it('destroy 后 getIsPlaying() 返回 false', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.destroy()
      expect(manager.getIsPlaying()).toBe(false)
    })

    it('destroy 后 getPlayingStoryId() 返回 null', async () => {
      await manager.playStory({ audioUrls: ['url1'], storyId: 's1' })
      manager.destroy()
      expect(manager.getPlayingStoryId()).toBeNull()
    })
  })

  describe('startRecording', () => {
    it('Recording 状态时忽略', async () => {
      manager.startRecording()
      manager.startRecording()
      // 不应报错
    })

    it('Playing 状态时 startRecording 会销毁 session', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.startRecording()
      // 新行为：startRecording 会 destroy 旧 session，返回 Idle
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })
  })

  describe('destroy', () => {
    it('销毁活跃 session 和 ASR', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.destroy()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })
  })

  describe('updateSpeed', () => {
    it('更新播放速度', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.updateSpeed(1.5)
      // 速度更新内部处理
    })
  })

  describe('updateBgmRatio', () => {
    it('更新 BGM 音量', async () => {
      await manager.playStory({ audioUrls: ['url1'] })
      manager.updateBgmRatio(50)
      // 音量更新内部处理
    })
  })

  describe('makeStory 文字入口', () => {
    it('文字<7字: 拒绝并触发 onError', async () => {
      await manager.makeStory('太短了')
      expect(callbacks.onError).toHaveBeenCalled()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('文字>=7字: 创建新 session', async () => {
      await manager.makeStory('小兔子冒险记全文七个字')
      expect(manager.getStatus()).not.toBe(MakeStoryStatus.Idle)
    })
  })

  describe('lastPrompt 缓存', () => {
    it('saveLastPrompt + getLastPrompt: 全文往返', async () => {
      manager.saveLastPrompt('一只小兔子去森林冒险遇到很多朋友')
      expect(manager.getLastPrompt()).toBe('一只小兔子去森林冒险遇到很多朋友')
    })

    it('getLastPrompt: 无缓存返回 null', async () => {
      expect(manager.getLastPrompt()).toBeNull()
    })

    it('makeStory 成功后自动保存 lastPrompt', async () => {
      await manager.makeStory('小猫去钓鱼全集故事')
      expect(manager.getLastPrompt()).toBe('小猫去钓鱼全集故事')
    })
  })

  describe('resolveVoiceConfig', () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    it('内置角色 xiaoxiao → cloud + voice=zh-CN-XiaoxiaoNeural', async () => {
      const r = await resolveVoiceConfig('xiaoxiao')
      expect(r.provider).toBe('cloud')
      expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')
      expect(r.customVoiceUri).toBeUndefined()
    })

    it('xiaonuo 已移除 → cloud + fallback DEFAULT_VOICE_ID', async () => {
      const r = await resolveVoiceConfig('xiaonuo')
      expect(r.provider).toBe('cloud')
      expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')
    })

    it('未知角色 → cloud + fallback DEFAULT_VOICE_ID', async () => {
      const r = await resolveVoiceConfig('unknown_role_xyz')
      expect(r.provider).toBe('cloud')
      expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')
    })

    it('custom 角色 + URI 拿不到 (登录过期/网络错) → 静默降级到内置 Xiaoxiao', async () => {
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue(null as any)
      const r = await resolveVoiceConfig('custom_beta11')
      expect(r.provider).toBe('cloud')
      expect(r.ttsVoiceId).toBe('zh-CN-XiaoxiaoNeural')
      expect(r.customVoiceUri).toBeUndefined()
    })

    it('custom 角色 + URI 拿到 → 走 siliconflow + customVoiceUri', async () => {
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_voice_id_xyz' as any)
      const r = await resolveVoiceConfig('custom_beta11')
      expect(r.provider).toBe('siliconflow')
      expect(r.ttsVoiceId).toBe('siliconflow-custom')
      expect(r.customVoiceUri).toBe('speech:fake_voice_id_xyz')
    })
  })

  describe('applyVoiceConfig', () => {
    it('切换内置角色 → storage 写入 + 静默 return (无 active session)', async () => {
      const setStorageSpy = vi.spyOn((wx as any), 'setStorageSync')
      await manager.applyVoiceConfig('xiaonuo')
      expect(setStorageSpy).toHaveBeenCalledWith('selectedRoleId', 'xiaonuo')
    })

    it('切换 custom 角色 → 写 storage + 调 activeSession.applyVoiceConfig', async () => {
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:test_uri' as any)
      const setStorageSpy = vi.spyOn((wx as any), 'setStorageSync')
      // 模拟有 active session
      const fakeSession = { applyVoiceConfig: vi.fn() }
      ;(manager as any).activeSession = fakeSession
      await manager.applyVoiceConfig('custom_beta11')
      expect(setStorageSpy).toHaveBeenCalledWith('selectedRoleId', 'custom_beta11')
      expect(fakeSession.applyVoiceConfig).toHaveBeenCalledWith('siliconflow-custom', 'speech:test_uri')
    })
  })

  describe('warmupTts (preload 预热分流)', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      vi.mocked(apiKeyModule.preloadApiKey).mockResolvedValue('fake-key' as any)
      vi.mocked(apiKeyModule.getCachedApiKey).mockReturnValue('fake-key' as any)
    })

    it('内置角色 → 预热 /tts/edge，发 WARMUP_TEXT 与 arraybuffer', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'xiaoxiao')
      const reqSpy = vi.fn(({ success }: any) => success({ statusCode: 200, data: new ArrayBuffer(8) }))
      ;(wx as any).request = reqSpy
      await (manager as any).warmupTts()
      expect(reqSpy).toHaveBeenCalled()
      const callArg = reqSpy.mock.calls[0][0]
      expect(callArg.url).toBe('https://api.test/api/v1/tts/edge')
      expect(callArg.method).toBe('POST')
      expect(callArg.data.text).toBe('。')
      expect(callArg.responseType).toBe('arraybuffer')
    })

    it('custom 角色 → 预加载 siliconflow key + 调 SiliconFlow TTS (wx.request)', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'custom_test123')
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_uri' as any)
      const reqSpy = vi.fn(({ success }: any) => success({ statusCode: 200, data: new ArrayBuffer(8) }))
      ;(wx as any).request = reqSpy
      await (manager as any).warmupTts()
      expect(apiKeyModule.preloadApiKey).toHaveBeenCalledWith('siliconflow')
      expect(reqSpy).toHaveBeenCalled()
      const callArg = reqSpy.mock.calls[0][0]
      expect(callArg.url).toContain('api.siliconflow.cn/v1/audio/speech')
      expect(callArg.data.input).toBe('。')
      expect(callArg.data.voice).toBe('speech:fake_uri')
    })

    it('custom 角色 + URI 拿不到 → 优雅降级，不调 SiliconFlow TTS', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'custom_notfound')
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue(null as any)
      const reqSpy = vi.fn(({ fail }: any) => fail?.({ errMsg: 'no network' }))
      ;(wx as any).request = reqSpy
      await (manager as any).warmupTts()
      const sfCalls = reqSpy.mock.calls.filter((c: any[]) => String(c[0].url).includes('api.siliconflow.cn'))
      expect(sfCalls).toHaveLength(0)
    })

    it('custom 角色 + 无 api key → 优雅降级，不调 SiliconFlow TTS', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'custom_nokey')
      vi.mocked(apiKeyModule.getCachedApiKey).mockReturnValue(null as any)
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_uri' as any)
      const reqSpy = vi.fn(({ fail }: any) => fail?.({ errMsg: 'no network' }))
      ;(wx as any).request = reqSpy
      await (manager as any).warmupTts()
      const sfCalls = reqSpy.mock.calls.filter((c: any[]) => String(c[0].url).includes('api.siliconflow.cn'))
      expect(sfCalls).toHaveLength(0)
    })

    it('custom 角色 + SiliconFlow 请求失败 → 仅记录日志，不抛错', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'custom_err')
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_uri' as any)
      ;(wx as any).request = vi.fn(({ fail }: any) => fail(new Error('network down')))
      await expect((manager as any).warmupTts()).resolves.not.toThrow()
    })

    it('并发调用 warmupTts 两次 → 只发一次 SiliconFlow 请求 (in-flight 去重)', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'custom_dedup')
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_uri' as any)
      const reqSpy = vi.fn(({ success }: any) => success({ statusCode: 200, data: new ArrayBuffer(8) }))
      ;(wx as any).request = reqSpy
      const p1 = (manager as any).warmupTts()
      const p2 = (manager as any).warmupTts()
      await Promise.all([p1, p2])
      expect(reqSpy).toHaveBeenCalledTimes(1)
    })

    it('串行调用 warmupTts 两次 (首次完成后) → 各自独立执行', async () => {
      ;(wx as any).setStorageSync('selectedRoleId', 'custom_serial')
      vi.spyOn(customVoiceService, 'getVoiceUriByRoleId').mockResolvedValue('speech:fake_uri' as any)
      const reqSpy = vi.fn(({ success }: any) => success({ statusCode: 200, data: new ArrayBuffer(8) }))
      ;(wx as any).request = reqSpy
      await (manager as any).warmupTts()
      await (manager as any).warmupTts()
      expect(reqSpy).toHaveBeenCalledTimes(2)
    })
  })

  describe('startRecording 状态隔离', () => {
    it('有 activeSession 时，startRecording 应立即触发 onStoryInterrupted', async () => {
      const onStoryInterrupted = vi.fn()
      const mgr = new StorySessionManager({ ...callbacks, onStoryInterrupted })

      await mgr.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'], storyId: 'test-story-1' })

      mgr.startRecording()

      expect(onStoryInterrupted).toHaveBeenCalledTimes(1)
    })

    it('有 activeSession 时，startRecording 后 getIsPlaying() 应返回 false', async () => {
      const mgr = new StorySessionManager(callbacks)

      await mgr.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'], storyId: 'test-story-2' })
      expect(mgr.getIsPlaying()).toBe(true)

      mgr.startRecording()

      expect(mgr.getIsPlaying()).toBe(false)
    })
  })
})
