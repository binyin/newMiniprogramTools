"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTTSProvider = createTTSProvider;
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
const cloud_edge_tts_provider_1 = require("./providers/cloud-edge-tts.provider");
const siliconflow_custom_provider_1 = require("./providers/siliconflow-custom.provider");
const siliconflow_public_provider_1 = require("./providers/siliconflow-public.provider");
const types_1 = require("./types");
function createTTSProvider(config, ctx) {
    if (config.customVoiceUri) {
        return new siliconflow_custom_provider_1.CustomSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey });
    }
    switch (config.provider) {
        case 'cloud':
            return new cloud_edge_tts_provider_1.CloudEdgeTTSProvider({ getApiKey: ctx.getApiKey });
        case 'api':
            return new siliconflow_public_provider_1.PublicSiliconFlowTTSProvider({ getApiKey: ctx.getApiKey });
        default:
            throw new types_1.TTSError('cloud', 'INVALID_PARAM', `Unknown provider: ${config.provider}`, false);
    }
}
