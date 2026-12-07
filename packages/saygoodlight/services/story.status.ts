export enum AsrStatus {
  Init = 'init',
  Start = 'asr_start',
  ChunkUpload = 'asr_chunk_upload',
  ChunkText = 'asr_chunk_text',
  Complete = 'asr_complete'
}

export enum StoryStatus {
  Start = 'story_start',
  Paragraph = 'story_paragraph',
  Complete = 'story_complete'
}

export enum TtsStatus {
  Paragraph = 'tts_paragraph',
  Complete = 'tts_complete'
}

export enum PlayStatus {
  WaitingTts = 'play_waiting_tts',
  StartPlaying = 'play_start',
  Paragraph = 'play_paragraph',
  WaitingData = 'play_waiting_data',
  Complete = 'play_complete'
}

export class StatusLogger {
  private static sessionId: string = ''

  static setSessionId(id: string): void {
    this.sessionId = id
  }

  static getSessionId(): string {
    if (!this.sessionId) {
      this.sessionId = Math.random().toString(36).substring(2, 10)
    }
    return this.sessionId
  }

  static log(fromState: string, toState: string, trigger: string, extra?: string): void {
    const sid = this.getSessionId()
    const ts = Date.now()
    console.log(`[STATUS] ${sid}|${fromState}->${toState}|${trigger}${extra ? `|${extra}` : ''}|${ts}`)
  }

  static asr(fromState: string, toState: AsrStatus, trigger: string, extra?: string): void {
    this.log(fromState, toState, trigger, extra)
  }

  static story(fromState: string, toState: StoryStatus, trigger: string, index?: number, total?: number): void {
    const extra = index !== undefined ? `${index}/${total || '?'}` : undefined
    this.log(fromState, toState, trigger, extra)
  }

  static tts(fromState: string, toState: TtsStatus, trigger: string, index?: number, total?: number): void {
    const extra = index !== undefined ? `${index}/${total || '?'}` : undefined
    this.log(fromState, toState, trigger, extra)
  }

  static play(fromState: string, toState: PlayStatus, trigger: string, index?: number, total?: number, extra?: string): void {
    const idxStr = index !== undefined ? `${index}/${total || '?'}` : ''
    this.log(fromState, toState, trigger, idxStr ? idxStr + (extra ? `,${extra}` : '') : extra)
  }
}