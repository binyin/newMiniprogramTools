// services/tts/types.ts

export type TtsProviderType = 'cloud' | 'siliconflow'

export type VoiceKind = 'public' | 'custom'

export interface TTSRequest {
  text: string
  voice: string
  speed?: number
}

export interface TTSResult {
  audio: ArrayBuffer
  provider: TtsProviderType
  voiceKind: VoiceKind
  voiceUsed: string
  durationMs: number
  bytes: number
  attempt: number
}

export type TTSErrorCode =
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'INVALID_PARAM'
  | 'UNAUTHORIZED'
  | 'QUOTA_EXCEEDED'
  | 'UNKNOWN'

export class TTSError extends Error {
  constructor(
    public provider: TtsProviderType,
    public code: TTSErrorCode,
    message: string,
    public retryable: boolean,
    public httpStatus?: number,
    public cause?: unknown
  ) {
    super(message)
    this.name = 'TTSError'
  }
}
