import { Module } from '@nestjs/common';
import { RateLimitModule } from '../../common/rate-limit/rate-limit.module.js';
import { EdgeTtsService } from './edge-tts.service.js';
import { TtsController } from './tts.controller.js';

/**
 * Edge TTS 模块：`POST /tts/edge`。
 *
 * 虽然 RateLimitModule 是 @Global()，这里仍显式 import，避免依赖隐式全局注入；
 * StructuredLogger 由 @Global() LoggerModuleRoot 提供，无需 import。
 * 必须在 AppModule 注册，否则端点 404。
 */
@Module({
  imports: [RateLimitModule],
  controllers: [TtsController],
  providers: [EdgeTtsService],
})
export class TtsModule {}
