/**
 * createTTSProvider = 工厂函数，根据 config 创建对应 TTS Provider 实例
 *
 * 职责:
 *   1. 根据 provider 类型 (cloud/api) 和 voice 配置创建对应 Provider
 *   2. 注入 FactoryContext (openid, token, getApiKey 等)
 *
 * 禁止:
 *   - 不得持有状态或执行业务逻辑
 *   - 不得管理音频播放或会话生命周期
 *
 * 协作方:
 *   - StoryPlayer → 调用它创建 Provider
 *   - TtsSynthesizer → 间接使用（通过 StoryPlayer 注入）
 */
import { CloudEdgeTTSProvider } from './providers/cloud-edge-tts.provider'
import { CustomSiliconFlowTTSProvider } from './providers/siliconflow-custom.provider'
import { PublicSiliconFlowTTSProvider } from './providers/siliconflow-public.provider'
import type { ITTSProvider } from './interface'
import { TTSError, type TtsProviderType } from './types'

export interface FactoryContext {
  getApiKey: (provider: TtsProviderType) => Promise<string | null>
}

export function createTTSProvider(config: any, ctx: FactoryContext): ITTSProvider {
  if (config.customVoiceUri) {
    return new CustomSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey })
  }
  switch (config.provider) {
    case 'cloud':
      return new CloudEdgeTTSProvider({ getApiKey: ctx.getApiKey })
    case 'api':
      return new PublicSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey })
    default:
      throw new TTSError('cloud', 'INVALID_PARAM', `Unknown provider: ${config.provider}`, false)
  }
}
