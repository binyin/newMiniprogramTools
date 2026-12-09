import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemConfigModule } from '../config/config.module.js';
import { SystemConfig } from '../config/entities/system-config.entity.js';
import { User } from '../users/entities/user.entity.js';
import { CustomVoiceRole } from './entities/custom-voice-role.entity.js';
import { VoiceAuditLog } from './entities/voice-audit-log.entity.js';
import { VoiceConsent } from './entities/voice-consent.entity.js';
import { SiliconflowVoiceService } from './siliconflow-voice.service.js';
import { VoicesController } from './voices.controller.js';
import { VoicesService } from './voices.service.js';

/**
 * 音色模块：`/voices` 端点组。
 *
 * ConfigService 由 SystemConfigModule 导出（读 `custom_role_limit`）；
 * AppConfig / StructuredLogger 由 @Global() 模块提供，无需 import。
 * 必须在 AppModule 注册，否则端点 404。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([CustomVoiceRole, VoiceConsent, VoiceAuditLog, SystemConfig, User]),
    SystemConfigModule,
  ],
  controllers: [VoicesController],
  providers: [VoicesService, SiliconflowVoiceService],
})
export class VoicesModule {}
