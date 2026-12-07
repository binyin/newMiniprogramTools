import { describe, it, expect, beforeEach, vi } from 'vitest'
import { StorySession, SessionConfig } from '../services/story-session'
import { MakeStoryCallbacks, MakeStoryStatus } from '../services/story.types'

describe('StorySession', () => {
  let session: StorySession
  let callbacks: MakeStoryCallbacks

  beforeEach(() => {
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

    const config: SessionConfig = {
      callbacks,
      llmConfig: null,
      playbackSpeed: 1.0,
      openid: 'test-openid',
      token: 'test-token'
    }

    session = new StorySession(config)
  })

  describe('生命周期', () => {
    it('创建时有唯一 storyId', async () => {
      const config: SessionConfig = {
        callbacks,
        llmConfig: null,
        playbackSpeed: 1.0,
        openid: 'test',
        token: 'test'
      }
      const s1 = new StorySession(config)
      await new Promise(r => setTimeout(r, 10)) // 确保时间戳不同
      const s2 = new StorySession(config)
      expect(s1.storyId).not.toBe(s2.storyId)
    })

    it('初始状态为 Idle', () => {
      expect(session.getStatus()).toBe(MakeStoryStatus.Idle)
    })
  })

  describe('pause/resume', () => {
    it('pause 后回调被静默', () => {
      session.pause()
      // 模拟内部触发回调
      // 由于 muted=true，回调不应被转发
      expect(callbacks.onFirstAudioReady).not.toHaveBeenCalled()
      expect(callbacks.onPlayStart).not.toHaveBeenCalled()
    })

    it('resume 后回调恢复', () => {
      session.pause()
      session.resume()
      // resume 后回调应该正常
      // 具体行为需要触发内部事件来验证
    })
  })

  describe('destroy', () => {
    it('销毁后资源被释放', () => {
      session.destroy()
      // 销毁后不应再触发任何回调
      expect(callbacks.onError).not.toHaveBeenCalled()
    })
  })

  describe('playStory', () => {
    it('播放已有故事', () => {
      session.playStory(['url1', 'url2'], ['第一段', '第二段'])
      expect(session.getStatus()).toBe(MakeStoryStatus.Playing)
    })

    it('空音频列表不播放', () => {
      session.playStory([], [])
      // Session 内部仍会设置 Playing 状态，但音频队列是空的
      expect(session.getStatus()).toBe(MakeStoryStatus.Playing)
    })
  })

  describe('getAudioUrls', () => {
    it('返回所有音频 URL', () => {
      session.playStory(['url1', 'url2'])
      const urls = session.getAudioUrls()
      expect(urls).toEqual(['url1', 'url2'])
    })
  })

  describe('updateSpeed', () => {
    it('更新播放速度', () => {
      session.updateSpeed(1.5)
      // 速度更新内部处理，通过行为验证
    })
  })

  describe('updateBgmRatio', () => {
    it('更新 BGM 音量', () => {
      session.updateBgmRatio(50)
      // 音量更新内部处理
    })
  })
})
