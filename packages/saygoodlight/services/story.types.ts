export enum MakeStoryStatus {
  Idle = 'idle',
  Recording = 'recording',
  Generating = 'generating',
  Playing = 'playing',
  Paused = 'paused',
  Complete = 'complete',
  Error = 'error'
}

export interface MakeStoryCallbacks {
  onTextUpdate?: (text: string) => void
  onAsrFinalResult?: (text: string) => void
  onParagraphGenerated?: (paragraph: string, index: number) => void
  onAudioReady?: (audioUrl: string, index: number) => void
  onFirstAudioReady?: () => void
  onPlayStart?: (text: string) => void
  onPlayComplete?: (index: number) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onStoryComplete?: (title: string, audioUrls: string[], storyId: string, paragraphs: string[]) => void
  onAllComplete?: () => void
  onError?: (error: string) => void
  onIgnoredInput?: (text: string) => void
  onStoryInterrupted?: () => void
}
