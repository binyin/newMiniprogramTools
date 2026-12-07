import { describe, it, expect, beforeEach, vi } from 'vitest'
import { MakeStoryController } from '../services/makestory.controller'
import { MakeStoryStatus } from '../services/story.types'
import { StorySessionManager } from '../services/session-manager'

describe('MakeStoryController', () => {
  let controller: MakeStoryController

  beforeEach(() => {
    controller = new MakeStoryController({})
    controller.setCredentials('test-openid', 'test-token')
  })

  describe('makeStory', () => {
    it('文字<7字: 拒绝并不创建 session', async () => {
      await controller.makeStory('太短')
      expect(controller.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('文字>=7字: 创建 session 并缓存', async () => {
      await controller.makeStory('小兔子冒险记全文')
      expect(controller.getStatus()).not.toBe(MakeStoryStatus.Idle)
    })
  })

  describe('applyVoiceConfig', () => {
    it('透调 session-manager.applyVoiceConfig(roleId) 并返 Promise<void>', async () => {
      const spy = vi.spyOn(StorySessionManager.prototype as any, 'applyVoiceConfig')
        .mockResolvedValue(undefined)
      await controller.applyVoiceConfig('xiaonuo')
      expect(spy).toHaveBeenCalledWith('xiaonuo')
    })

    it('session-manager 抛错时 Promise reject (供 UI catch 显示失败 Toast)', async () => {
      vi.spyOn(StorySessionManager.prototype as any, 'applyVoiceConfig')
        .mockRejectedValue(new Error('custom voice not found'))
      await expect(controller.applyVoiceConfig('custom_broken')).rejects.toThrow('custom voice not found')
    })
  })
})
