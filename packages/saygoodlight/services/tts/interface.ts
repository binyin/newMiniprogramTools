// services/tts/interface.ts

import type { TTSRequest, TTSResult, TtsProviderType } from './types'

export interface ITTSProvider {
  readonly name: TtsProviderType
  synthesize(req: TTSRequest): Promise<TTSResult>
}
