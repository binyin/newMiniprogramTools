// services/tts/providers/siliconflow-public.provider.ts

import { SiliconFlowBaseTTSProvider } from './siliconflow-base.provider'
import type { TTSRequest, VoiceKind } from '../types'

export class PublicSiliconFlowTTSProvider extends SiliconFlowBaseTTSProvider {
  protected async doSynthesize(req: TTSRequest): Promise<{
    audio: ArrayBuffer
    voiceUsed: string
    voiceKind: 'public'
  }> {
    const audio = await this.callSiliconflow(req, {
      model: this.model,
      voice: req.voice,
      input: req.text,
      response_format: 'mp3',
      speed: req.speed ?? 1.0
    })
    return { audio, voiceUsed: req.voice, voiceKind: 'public' }
  }
}
