import { describe, it, expect, beforeEach } from 'vitest'
import { AudioQueueManager } from '../services/audioQueue.service'

describe('AudioQueueManager', () => {
  let manager: AudioQueueManager
  let callbacks: any

  beforeEach(() => {
    callbacks = {
      onFirstAudioReady: vi.fn(),
      onAudioReady: vi.fn(),
      onPlayStart: vi.fn(),
      onPlayComplete: vi.fn(),
      onTimeUpdate: vi.fn(),
      onAllComplete: vi.fn(),
      onPlayWaiting: vi.fn()
    }
    manager = new AudioQueueManager(callbacks)
  })

  describe('onFirstAudioPlayed 回调', () => {
    it('首段物理播放时触发 onFirstAudioPlayed', () => {
      const onFirstAudioPlayed = vi.fn()
      const m = new AudioQueueManager({ onFirstAudioPlayed })
      m.addItem(0, 'test')
      m.setAudioReady(0, 'https://test.com/0.mp3')
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio.play()
      expect(onFirstAudioPlayed).toHaveBeenCalledTimes(1)
    })

    it('onPlay 多次触发只回调一次（currentIndex=0 去重）', () => {
      const onFirstAudioPlayed = vi.fn()
      const m = new AudioQueueManager({ onFirstAudioPlayed })
      m.addItem(0, 'test')
      m.setAudioReady(0, 'https://test.com/0.mp3')
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio.play()
      bgAudio.play()
      expect(onFirstAudioPlayed).toHaveBeenCalledTimes(1)
    })

    it('currentIndex 推进到 1 后 onPlay 不再触发 onFirstAudioPlayed', () => {
      const onFirstAudioPlayed = vi.fn()
      const m = new AudioQueueManager({ onFirstAudioPlayed })
      m.addItem(0, 'first')
      m.addItem(1, 'second')
      m.setAudioReady(0, 'https://test.com/0.mp3')
      m.setAudioReady(1, 'https://test.com/1.mp3')
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio.play()
      bgAudio._triggerEnded()
      bgAudio.play()
      expect(onFirstAudioPlayed).toHaveBeenCalledTimes(1)
    })
  })

  describe('enabled 开关', () => {
    it('默认 enabled 为 true', () => {
      // enabled 是私有字段，通过行为验证：addItem + setAudioReady 应该触发播放
      manager.addItem(0, 'test text')
      manager.setAudioReady(0, 'https://test.com/audio.mp3')
      
      // enabled=true 时，setAudioReady 应该触发 onFirstAudioReady
      expect(callbacks.onFirstAudioReady).toHaveBeenCalled()
    })

    it('pause 后 setAudioReady 不触发自动播放', () => {
      manager.addItem(0, 'test text')
      manager.setAudioReady(0, 'https://test.com/audio.mp3')
      expect(callbacks.onFirstAudioReady).toHaveBeenCalled()

      // 暂停
      manager.pause()

      // 添加新项并标记就绪
      manager.addItem(1, 'second text')
      manager.setAudioReady(1, 'https://test.com/audio2.mp3')

      // pause 后 enabled=false，setAudioReady 不应触发 playCurrent
      // 验证：手动检查 currentIndex 没有变化（没有开始播放第二项）
      const status = manager.getQueueStatus()
      expect(status.current).toBe(0) // 仍在第一项
    })

    it('resume 后恢复自动播放', () => {
      manager.addItem(0, 'test text')
      manager.setAudioReady(0, 'https://test.com/audio.mp3')
      manager.pause()

      manager.addItem(1, 'second text')
      manager.setAudioReady(1, 'https://test.com/audio2.mp3')

      // resume
      manager.resume()

      // 手动触发 ended 模拟当前段播完
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio._triggerEnded()

      // resume 后应该继续播放下一段
      expect(callbacks.onPlayComplete).toHaveBeenCalled()
    })

    it('pause 后 onAudioEnded 不触发下一段播放', () => {
      manager.addItem(0, 'first')
      manager.addItem(1, 'second')
      manager.setAudioReady(0, 'https://test.com/0.mp3')
      manager.setAudioReady(1, 'https://test.com/1.mp3')

      manager.pause()

      // 触发 ended
      const bgAudio = (wx as any)._getBgAudioManager()
      bgAudio._triggerEnded()

      // pause 后不应自动播放下一段
      // currentIndex 应该增加，但不应触发新的 playCurrent
      const status = manager.getQueueStatus()
      expect(status.current).toBe(1) // currentIndex 增加了
    })

    it('resume 触发 playCurrent (回归:pausedWhilePlaying=false 时 resume 漏调 playCurrent)', () => {
      // 场景: loadStory 填充队列但未开始播放 → pause → resume
      // 之前 bug: resume() 的 else 分支日志说 playCurrent: true 但没调
      manager.loadStory(['https://test.com/0.mp3', 'https://test.com/1.mp3'], ['t0', 't1'])
      manager.pause()  // pausedWhilePlaying = isPlaying = false

      const bgAudio = (wx as any)._getBgAudioManager()
      expect(bgAudio.src).toBe('')  // sanity: 还没开始播放

      manager.resume()

      // 修复后: resume() 内部应调用 playCurrent(),设置 bgAudio.src
      expect(bgAudio.src).toBe('https://test.com/0.mp3')
    })
  })

  describe('addItem', () => {
    it('添加项目到队列', () => {
      manager.addItem(0, 'hello world')
      const status = manager.getQueueStatus()
      expect(status.total).toBe(1)
    })

    it('添加多个项目', () => {
      manager.addItem(0, 'first')
      manager.addItem(1, 'second')
      manager.addItem(2, 'third')
      const status = manager.getQueueStatus()
      expect(status.total).toBe(3)
    })
  })

  describe('setAudioReady', () => {
    it('标记音频就绪', () => {
      manager.addItem(0, 'test')
      manager.setAudioReady(0, 'https://test.com/audio.mp3')
      const status = manager.getQueueStatus()
      expect(status.isPlaying).toBe(true) // Should start playing immediately
      expect(status.ready).toBe(0) // No ready items because the only item is playing
    })

    it('不存在的项目不报错', () => {
      manager.setAudioReady(99, 'https://test.com/audio.mp3')
      const status = manager.getQueueStatus()
      expect(status.ready).toBe(0)
    })
  })

  describe('loadStory', () => {
    it('加载完整故事', () => {
      manager.loadStory(
        ['https://test.com/1.mp3', 'https://test.com/2.mp3'],
        ['第一段', '第二段']
      )
      const status = manager.getQueueStatus()
      expect(status.total).toBe(2)
      expect(status.ready).toBe(2)
    })
  })

  describe('coverImgUrl', () => {
    it('playCurrent 设置 coverImgUrl 为静态 HTTPS URL', () => {
      manager.loadStory(
        ['https://test.com/1.mp3'],
        ['测试段落']
      )
      manager.start()

      const bgAudio = (wx as any)._getBgAudioManager()
      expect(bgAudio.coverImgUrl).toMatch(/^https:\/\/.+cover\/icon\.jpg$/)
    })

    it('仅首段设置 title，避免每段重设触发 iOS 媒体元数据播报', () => {
      const bgAudio = (wx as any)._getBgAudioManager()
      let titleSetCount = 0
      let lastTitle = ''
      Object.defineProperty(bgAudio, 'title', {
        get() { return lastTitle },
        set(v) { titleSetCount++; lastTitle = v },
        configurable: true
      })
      let coverSetCount = 0
      let lastCover = ''
      Object.defineProperty(bgAudio, 'coverImgUrl', {
        get() { return lastCover },
        set(v) { coverSetCount++; lastCover = v },
        configurable: true
      })

      manager.loadStory(
        ['https://test.com/1.mp3', 'https://test.com/2.mp3', 'https://test.com/3.mp3'],
        ['第一段', '第二段', '第三段']
      )
      manager.start()
      expect(titleSetCount).toBe(1)
      expect(coverSetCount).toBe(1)
      expect(lastTitle).toBeTruthy()

      // 模拟段 0 播完，触发段 1
      bgAudio._triggerEnded()
      expect(titleSetCount).toBe(1) // 不再设置
      expect(coverSetCount).toBe(1)

      // 模拟段 1 播完，触发段 2
      bgAudio._triggerEnded()
      expect(titleSetCount).toBe(1)
      expect(coverSetCount).toBe(1)
    })
  })

  describe('getAllAudioUrls', () => {
    it('返回所有音频 URL', () => {
      manager.loadStory(['url1', 'url2', 'url3'])
      const urls = manager.getAllAudioUrls()
      expect(urls).toEqual(['url1', 'url2', 'url3'])
    })
  })

  describe('getItemText', () => {
    it('返回指定索引的文本', () => {
      manager.addItem(0, 'hello')
      manager.addItem(1, 'world')
      expect(manager.getItemText(0)).toBe('hello')
      expect(manager.getItemText(1)).toBe('world')
      expect(manager.getItemText(99)).toBeUndefined()
    })
  })

  describe('reset', () => {
    it('清空队列', () => {
      manager.addItem(0, 'test')
      manager.reset()
      const status = manager.getQueueStatus()
      expect(status.total).toBe(0)
    })
  })
})
