// =============================================================================
// 测试用例 #2: prompt 长度 < 7 字符的拒绝路径
// =============================================================================
//
// 【测试点】（来自测试点清单 P0 #2 + #3 + #4 + #12 + #13 + 部分 #5）
//  验证 StorySessionManager.makeStory(prompt) 在 prompt 文本不满足最低长度
//  要求时的行为，包括：
//   - 输入校验：undefined / null / 空串 / 纯空白 / 临界长度 6 vs 7
//   - 状态副作用：onError 触发、activeSession 不被创建
//   - 自动恢复：仅当 active session 处于 Paused 时才自动 resume
//
// 【被测对象】StorySessionManager.makeStory
//   代码位置：services/session-manager.ts:276-308
//   核心逻辑：
//     const text = (prompt || '').trim()
//     if (textLen < 7) {
//       this.callbacks.onError?.(Messages.asr.tooShort)
//       if (this.activeSession && this.activeSession.getStatus() === Paused) {
//         this.activeSession.resume()
//       }
//       return
//     }
//
// 【为什么重要】
//   这是 makeStory 文字入口的第一道闸门，决定无效输入是否浪费 LLM/TTS 配额。
//   边界条件（trim 行为、6 vs 7、Paused 状态判定）任何一项被破坏都会：
//     1) 误拒合法输入 → 用户体验差
//     2) 误放行短输入 → LLM 调用浪费 + TTS 并发污染
//     3) Paused 状态未恢复 → 用户卡在暂停界面
//
// 【测试策略】
//   - 用 StorySessionManager 直接测试（不通过 controller 包装层）
//   - 通过 vi.fn() 注入可观测的 callbacks
//   - 用 playStory() 制造一个可控制的 active session 来验证 resume 行为
//   - 边界用 '六'.repeat(6) / '七'.repeat(7) 这种字面量避免 magic number
//
// =============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { StorySessionManager } from '../services/session-manager'
import { MakeStoryCallbacks, MakeStoryStatus } from '../services/story.types'
import { Messages } from '../utils/messages'

describe('StorySessionManager.makeStory - 短文本拒绝路径', () => {
  let manager: StorySessionManager
  let callbacks: MakeStoryCallbacks

  // 每个 case 前重建 manager 和 callbacks，保证隔离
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
    manager = new StorySessionManager(callbacks)
  })

  // ---------------------------------------------------------------------------
  // 分组 1: 输入校验 - 无效输入不触发业务
  // ---------------------------------------------------------------------------
  describe('无效输入: 不应进入业务流', () => {

    it('prompt = undefined: 走 tooShort 路径', async () => {
      // 验证：JS 调用时漏传第二个参数（语音按钮回调失败时可能发生）
      await manager.makeStory(undefined as any)
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('prompt = null: 走 tooShort 路径', async () => {
      // 验证：API 上游误传 null（分享链接解码失败、URL 拼接异常等）
      await manager.makeStory(null as any)
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('prompt = 空字符串: 走 tooShort 路径', async () => {
      // 验证：分享 query 中 p= 空值、用户输入清空后提交
      await manager.makeStory('')
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('prompt = 纯空白: trim 后走 tooShort', async () => {
      // 验证：用户复制粘贴了带空格的"小兔子   "，trim 后实际长度 0
      // 关键：必须 trim 后再判长度，否则"   " 长度 3 会被放行到业务流
      await manager.makeStory('     ')
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
    })

    it('prompt = 6 字 (临界下界): 走 tooShort', async () => {
      // 验证：阈值是 < 7，6 字必须拒绝
      const prompt = '一二三四五六'  // 正好 6 字
      expect(prompt.length).toBe(6)
      await manager.makeStory(prompt)
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
    })

    it('prompt = 7 字 (临界上界): 不触发 tooShort', async () => {
      // 验证：阈值是 < 7（不是 <= 6），7 字必须放行进入业务流
      // 关键断言：onError 不应被调用 with Messages.asr.tooShort
      const prompt = '一二三四五六七'  // 正好 7 字
      expect(prompt.length).toBe(7)
      await manager.makeStory(prompt, 'oid', 'tok')
      expect(callbacks.onError).not.toHaveBeenCalledWith(Messages.asr.tooShort)
    })
  })

  // ---------------------------------------------------------------------------
  // 分组 2: trim 行为 - 前后空白不影响长度判断
  // ---------------------------------------------------------------------------
  describe('trim 行为: 前后空白不应被计入长度', () => {

    it('6 字 + 前后空白: trim 后 6 字, 走 tooShort', async () => {
      // 用户可能输入 "  一二三四五六  "，trim 后仍只有 6 字
      // 关键：原始 .length 是 10，但代码用 trim().length 判断
      const prompt = '  一二三四五六  '
      expect(prompt.length).toBe(10)  // 原始长度
      await manager.makeStory(prompt)
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
    })

    it('7 字 + 前后空白: trim 后 7 字, 不触发 tooShort', async () => {
      // "  一二三四五六七  " 原始 11 字，trim 后 7 字，应放行
      const prompt = '  一二三四五六七  '
      expect(prompt.length).toBe(11)  // 原始长度
      await manager.makeStory(prompt, 'oid', 'tok')
      expect(callbacks.onError).not.toHaveBeenCalledWith(Messages.asr.tooShort)
    })
  })

  // ---------------------------------------------------------------------------
  // 分组 3: activeSession 副作用
  // ---------------------------------------------------------------------------
  describe('副作用: 拒绝时不应创建新 session', () => {

    it('拒绝后 activeSession 数量保持为 0', async () => {
      // 验证：拒绝路径在 line 287 `return`，没有走到 startSessionFromPrompt
      // 不会泄漏一个空 session 占用内存
      await manager.makeStory('太短')
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
      // 二次断言：再调用 makeStory(7字) 能正常进入业务流
      // （如果前一次误创建了 session，这次行为会被影响）
      await manager.makeStory('一二三四五六七')
      expect(manager.getStatus()).not.toBe(MakeStoryStatus.Idle)
    })

    it('拒绝时 onError 只被调用一次', async () => {
      // 验证：拒绝路径只调用一次 onError，没有意外触发多次
      await manager.makeStory('太短')
      expect(callbacks.onError).toHaveBeenCalledTimes(1)
    })

    it('拒绝路径不会触发 onStoryInterrupted', async () => {
      // 关键区分：onStoryInterrupted 是在 onValidInputInternal 里
      // （即"有效输入打断旧 session"时）才触发的
      // 短输入被拒绝时不应打断任何东西
      callbacks.onStoryInterrupted = vi.fn()
      await manager.makeStory('太短')
      expect(callbacks.onStoryInterrupted).not.toHaveBeenCalled()
    })
  })

  // ---------------------------------------------------------------------------
  // 分组 4: 自动 resume 行为 - 仅 Paused 状态触发
  // ---------------------------------------------------------------------------
  describe('自动 resume: 仅当 active session 处于 Paused 时', () => {

    it('Idle 状态时拒绝: 不触发任何 resume', async () => {
      // 初始 Idle，没有 active session
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
      await manager.makeStory('太短')
      // 只报错，状态保持 Idle
      expect(manager.getStatus()).toBe(MakeStoryStatus.Idle)
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
    })

    it('Playing 状态时拒绝: 错误后保持 Playing', async () => {
      // 制造一个 Playing session
      await manager.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'] })
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)
      await manager.makeStory('太短')
      // Playing 状态下不应 resume（只有 Paused 才恢复，避免误操作）
      // 这里通过 manager.pause() 后再观察状态会更直接
      // 当前的 Playing 状态应保持不变
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
    })

    it('Paused 状态时拒绝: 自动 resume 回 Playing', async () => {
      // 制造 Paused 场景: playStory → pause
      await manager.playStory({ audioUrls: ['url1'], paragraphs: ['第一段'] })
      manager.pause()
      expect(manager.getStatus()).toBe(MakeStoryStatus.Paused)
      // 此时用户点错了文字入口（输入了"太短"），应自动恢复播放
      await manager.makeStory('太短')
      // 关键断言：状态自动从 Paused 回到 Playing
      expect(manager.getStatus()).toBe(MakeStoryStatus.Playing)
      // 仍然要报错，让用户知道输入被拒
      expect(callbacks.onError).toHaveBeenCalledWith(Messages.asr.tooShort)
    })
  })

  // ---------------------------------------------------------------------------
  // 分组 5: 错误消息内容
  // ---------------------------------------------------------------------------
  describe('错误消息内容', () => {

    it('错误消息必须是 Messages.asr.tooShort', async () => {
      // 防止文案被无意修改（用户面向文案应走 Messages 集中管理）
      await manager.makeStory('太短')
      expect(callbacks.onError).toHaveBeenCalledWith('太短，请再说一遍')
    })
  })
})
