"use strict";
// services/tts/providers/siliconflow-custom.provider.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.CustomSiliconFlowTTSProvider = void 0;
const siliconflow_base_provider_1 = require("./siliconflow-base.provider");
class CustomSiliconFlowTTSProvider extends siliconflow_base_provider_1.SiliconFlowBaseTTSProvider {
    async doSynthesize(req) {
        const voiceUri = req.voice;
        const audio = await this.callSiliconflow(req, {
            model: this.model,
            voice: voiceUri,
            input: req.text,
            response_format: 'mp3',
            speed: req.speed ?? 1.0
        });
        return { audio, voiceUsed: voiceUri, voiceKind: 'custom' };
    }
}
exports.CustomSiliconFlowTTSProvider = CustomSiliconFlowTTSProvider;
