// services/tts/index.ts

export { TTSError } from './types'
export type { TtsProviderType, VoiceKind, TTSRequest, TTSResult, TTSErrorCode } from './types'
export type { ITTSProvider } from './interface'
export { BaseTTSProvider, type TTSProviderDeps } from './base'
export { createTTSProvider, type FactoryContext } from './factory'
export { CloudEdgeTTSProvider } from './providers/cloud-edge-tts.provider'
export { SiliconFlowBaseTTSProvider } from './providers/siliconflow-base.provider'
export { PublicSiliconFlowTTSProvider } from './providers/siliconflow-public.provider'
export { CustomSiliconFlowTTSProvider } from './providers/siliconflow-custom.provider'
