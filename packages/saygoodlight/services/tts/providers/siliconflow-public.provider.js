"use strict";
// services/tts/providers/siliconflow-public.provider.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.PublicSiliconFlowTTSProvider = void 0;
const siliconflow_base_provider_1 = require("./siliconflow-base.provider");
class PublicSiliconFlowTTSProvider extends siliconflow_base_provider_1.SiliconFlowBaseTTSProvider {
    async doSynthesize(req) {
        const audio = await this.callSiliconflow(req, {
            model: this.model,
            voice: req.voice,
            input: req.text,
            response_format: 'mp3',
            speed: req.speed ?? 1.0
        });
        return { audio, voiceUsed: req.voice, voiceKind: 'public' };
    }
}
exports.PublicSiliconFlowTTSProvider = PublicSiliconFlowTTSProvider;
