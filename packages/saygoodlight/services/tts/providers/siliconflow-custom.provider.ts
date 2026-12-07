// services/tts/providers/siliconflow-custom.provider.ts

import { SiliconFlowBaseTTSProvider } from './siliconflow-base.provider'
import type { TTSRequest, VoiceKind } from '../types'

export class CustomSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {
  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'custom'
  }> {
    const voiceUri = req.voice
    const audio = await this.callSiliconflow(req, {
      model: this.model,
      voice: voiceUri,
      input: req.text,
      response_format: 'mp3',
      speed: req.speed ?? 1.0
    })
    return { audio, voiceUsed: voiceUri, voiceKind: 'custom' }
  }
}
