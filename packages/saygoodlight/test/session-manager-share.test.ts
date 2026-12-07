import { describe, it, expect, beforeEach, vi } from 'vitest'
import { StorySessionManager } from '../services/session-manager'
import { MakeStoryStatus } from '../services/story.types'
import { setupWxMock, teardownWxMock } from './wx-mock'

describe('SessionManager - 分享音色支持', () => {
  let manager: StorySessionManager

  beforeEach(() => {
    setupWxMock()
    manager = new StorySessionManager({} as any)
    ;(manager as any).openid = 'toOpenid'
    ;(manager as any).token = 'test-token'
  })

  describe('makeStory with customVoiceUri option', () => {
    it('传 customVoiceUri 时, StoryPlayer.currentCustomVoiceUri 应为该 uri', async () => {
      await manager.makeStory('小兔子去外婆家', 'toOpenid', 'test-token', { customVoiceUri: 'speech:share:uri:abc' })
      const session = (manager as any).activeSession
      expect(session).toBeTruthy()
      const player = (session as any).player
      expect(player).toBeTruthy()
      expect(player.currentCustomVoiceUri).toBe('speech:share:uri:abc')
    })

    it('不传 customVoiceUri 时, StoryPlayer.currentCustomVoiceUri 为空', async () => {
      await manager.makeStory('小兔子去外婆家', 'toOpenid', 'test-token')
      const session = (manager as any).activeSession
      expect(session).toBeTruthy()
      const player = (session as any).player
      expect(player.currentCustomVoiceUri).toBeFalsy()
    })

    it('再次 makeStory 时销毁旧 session 并创建新 session', async () => {
      await manager.makeStory('第一个故事非常长的prompt', 'toOpenid', 'test-token', { customVoiceUri: 'speech:share:1' })
      const firstSession = (manager as any).activeSession
      expect(firstSession).toBeTruthy()
      const firstDestroySpy = vi.spyOn(firstSession, 'destroy')

      await manager.makeStory('第二个故事完全不同的prompt', 'toOpenid', 'test-token', { customVoiceUri: 'speech:share:2' })
      const secondSession = (manager as any).activeSession
      expect(secondSession).toBeTruthy()
      expect(secondSession).not.toBe(firstSession)
      expect(firstDestroySpy).toHaveBeenCalled()
    })

    it('改 prompt 不传 customVoiceUri 时, 新 session 走系统音色', async () => {
      await manager.makeStory('第一个故事', 'toOpenid', 'test-token', { customVoiceUri: 'speech:share:1' })
      await manager.makeStory('另一个完全不同的故事', 'toOpenid', 'test-token')
      const session = (manager as any).activeSession
      const player = (session as any).player
      expect(player.currentCustomVoiceUri).toBeFalsy()
    })
  })
})
