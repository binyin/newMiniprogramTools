/**
 * MakeStoryController = 纯门面，Page 层唯一交互点，所有调用直接透传
 *
 * 职责:
 *   1. 存储用户凭证 (openid, token)
 *   2. 所有公开方法直接透传给 StorySessionManager
 *   3. 提供 updateCallbacks 供 Page 层重绑回调
 *
 * 禁止:
 *   - 不得包含任何业务逻辑
 *   - 不得直接与 ASR、LLM、TTS 或音频模块交互
 *
 * 协作方:
 *   - StorySessionManager → 唯一依赖，所有调用透传给它
 *   - IndexLogic → 被它实例化和调用
 */
import { StorySessionManager } from './session-manager'
import { StorySession, SharedSessionData } from './story-session'
import { MakeStoryCallbacks, MakeStoryStatus } from './story.types.js'
export { MakeStoryStatus, MakeStoryCallbacks } from './story.types.js'

export class MakeStoryController {
  private manager: StorySessionManager
  private _openid: string = ''
  private _token: string = ''

  constructor(callbacks: MakeStoryCallbacks) {
    this.manager = new StorySessionManager(callbacks)
  }

  setCredentials(openid: string, token: string): void {
    this._openid = openid
    this._token = token
  }

  updateCallbacks(callbacks: MakeStoryCallbacks): void {
    this.manager.updateCallbacks(callbacks)
  }

  async preload(openid: string, token: string): Promise<void> {
    await this.manager.preload(openid, token)
  }

  getStatus(): MakeStoryStatus {
    return this.manager.getStatus()
  }

  getAudioUrls(): string[] {
    return this.manager.getAudioUrls()
  }

  getIsPlaying(): boolean {
    return this.manager.getIsPlaying()
  }

  getPlayingStoryId(): string | null {
    return this.manager.getPlayingStoryId()
  }

  updateSpeed(speed: number): void {
    this.manager.updateSpeed(speed)
  }

  updateBgmRatio(ratio: number): void {
    this.manager.updateBgmRatio(ratio)
  }

  async start(): Promise<void> {
    await this.manager.startRecording(this._openid, this._token)
  }

  async makeStory(prompt: string, openid?: string, token?: string, options?: { customVoiceUri?: string, type?: 'shared' | 'maked', sharedData?: SharedSessionData }): Promise<void> {
    const oid = openid || this._openid
    const tok = token || this._token
    await this.manager.makeStory(prompt, oid, tok, options)
  }

  getActiveSession(): StorySession | null {
    return this.manager.getActiveSession()
  }

  getLastPrompt(): string | null {
    return this.manager.getLastPrompt()
  }

  getStoredSharePrompt(): string | null {
    return (wx as any).getStorageSync('share_local_prompt') || null
  }

  saveStoredSharePrompt(text: string): void {
    const trimmed = (text || '').trim()
    if (trimmed) {
      (wx as any).setStorageSync('share_local_prompt', trimmed)
      console.log('[Controller]', 'SaveStoredSharePrompt', { textLength: trimmed.length })
    } else {
      (wx as any).removeStorageSync('share_local_prompt')
      console.log('[Controller]', 'ClearStoredSharePrompt', { reason: 'empty_input' })
    }
  }

  stop(): void {
    this.manager.stopRecording()
  }

  cancel(): void {
    this.manager.cancelRecording()
  }

  pause(): void {
    this.manager.pause()
  }

  resume(): void {
    this.manager.resume()
  }

  playStory(story: { audioUrls: string[]; paragraphs?: string[]; storyId?: string }): void {
    this.manager.playStory(story)
  }

  /**
   * 运行时切换角色 (settings 页面调用)
   * 链路: MakeStoryController → StorySessionManager.applyVoiceConfig(roleId) → activeSession.player
   * 行为:
   *   - 解析 roleId 拿 {voice, customVoiceUri}
   *   - 写 storage 持久化
   *   - 有 active session: 暂停 + 原子切 provider + 清 i 之后 + 从 i 重派发
   *   - 无 active session: 仅写 storage, 下次 playStory 生效
   */
  applyVoiceConfig(roleId: string): Promise<void> {
    return this.manager.applyVoiceConfig(roleId)
  }

  destroy(): void {
    this.manager.destroy()
  }
}
