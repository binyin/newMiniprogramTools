"use strict";
// services/tts/index.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.CustomSiliconFlowTTSProvider = exports.PublicSiliconFlowTTSProvider = exports.SiliconFlowBaseTTSProvider = exports.CloudEdgeTTSProvider = exports.createTTSProvider = exports.BaseTTSProvider = exports.TTSError = void 0;
var types_1 = require("./types");
Object.defineProperty(exports, "TTSError", { enumerable: true, get: function () { return types_1.TTSError; } });
var base_1 = require("./base");
Object.defineProperty(exports, "BaseTTSProvider", { enumerable: true, get: function () { return base_1.BaseTTSProvider; } });
var factory_1 = require("./factory");
Object.defineProperty(exports, "createTTSProvider", { enumerable: true, get: function () { return factory_1.createTTSProvider; } });
var cloud_edge_tts_provider_1 = require("./providers/cloud-edge-tts.provider");
Object.defineProperty(exports, "CloudEdgeTTSProvider", { enumerable: true, get: function () { return cloud_edge_tts_provider_1.CloudEdgeTTSProvider; } });
var siliconflow_base_provider_1 = require("./providers/siliconflow-base.provider");
Object.defineProperty(exports, "SiliconFlowBaseTTSProvider", { enumerable: true, get: function () { return siliconflow_base_provider_1.SiliconFlowBaseTTSProvider; } });
var siliconflow_public_provider_1 = require("./providers/siliconflow-public.provider");
Object.defineProperty(exports, "PublicSiliconFlowTTSProvider", { enumerable: true, get: function () { return siliconflow_public_provider_1.PublicSiliconFlowTTSProvider; } });
var siliconflow_custom_provider_1 = require("./providers/siliconflow-custom.provider");
Object.defineProperty(exports, "CustomSiliconFlowTTSProvider", { enumerable: true, get: function () { return siliconflow_custom_provider_1.CustomSiliconFlowTTSProvider; } });
