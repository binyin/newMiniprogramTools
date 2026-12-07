/**
 * ToastHandler = UI 工具，页面 toast/状态文字+自动消失
 *
 * 职责:
 *   1. 管理页面 statusText 的显示与自动清除 (5秒)
 *   2. 提供进度提示、错误提示、生成中动画、内容展示
 *   3. 管理定时器和动画间隔
 *
 * 禁止:
 *   - 不得包含业务逻辑
 *   - 不得管理故事或音频状态
 *   - 不得直接调用服务层 API
 *
 * 协作方:
 *   - IndexLogic → 被它实例化和调用
 *   - Page → 通过 page.setData() 更新视图
 */
export type ToastType = 'progress' | 'error' | 'content' | 'title'

export class ToastHandler {
  private page: any
  private timer: NodeJS.Timeout | null = null
  private animInterval: NodeJS.Timeout | null = null

  constructor(page: any) {
    this.page = page
  }

  showProgress(text: string, duration: number = 5000): void {
    this.clearTimer()
    this.setDisplay({ statusText: text, displayTitle: this.page.data.displayTitle || '' })
    this.startTimer(duration)
  }

  showGenerating(): void {
    this.stopAnim()
    let dots = 1
    const base = '故事生成中'
    this.setDisplay({ statusText: base + '.'.repeat(dots) })
    this.animInterval = setInterval(() => {
      dots = dots >= 6 ? 1 : dots + 1
      this.setDisplay({ statusText: base + '.'.repeat(dots) })
    }, 400)
  }

  showError(text: string, duration: number = 5000): void {
    this.stopAnim()
    this.clearTimer()
    this.setDisplay({ statusText: text, displayTitle: '' })
    this.startTimer(duration)
  }

  showContent(text: string): void {
    this.clearTimer()
    this.setDisplay({ statusText: text })
  }

  showTitle(text: string): void {
    this.setDisplay({ displayTitle: text })
  }

  clear(): void {
    this.stopAnim()
    this.clearTimer()
    this.setDisplay({ statusText: '', displayTitle: '', currentParagraphText: '' })
  }

  clearProgressOnly(): void {
    this.stopAnim()
    this.clearTimer()
    this.setDisplay({ statusText: '' })
  }

  /** 停止所有动画和定时器（含 showGenerating 的 interval） */
  stopAll(): void {
    this.stopAnim()
    this.clearTimer()
  }

  private setDisplay(data: Record<string, string>): void {
    this.page.setData(data)
  }

  private startTimer(duration: number): void {
    this.timer = setTimeout(() => {
      this.clearProgressOnly()
    }, duration)
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private stopAnim(): void {
    if (this.animInterval) {
      clearInterval(this.animInterval)
      this.animInterval = null
    }
  }
}
