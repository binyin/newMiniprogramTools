import { Module } from '@nestjs/common';
import { KeysController } from './keys.controller.js';
import { KeysService } from './keys.service.js';

/**
 * 密钥下发模块：`POST /keys/llm` 与 `POST /keys/asr/baidu`。
 *
 * AppConfig / CryptoService / StructuredLogger 均由 @Global() 模块导出，
 * 这里无需 imports；但必须在 AppModule 注册，否则端点 404。
 */
@Module({
  controllers: [KeysController],
  providers: [KeysService],
})
export class KeysModule {}
