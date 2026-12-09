import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemConfigModule } from '../config/config.module.js';
import { User } from '../users/entities/user.entity.js';
import { ShareRecord } from './entities/share-record.entity.js';
import { SharesController } from './shares.controller.js';
import { SharesService } from './shares.service.js';

/**
 * 分享奖励模块：`POST /shares/claim` 端点。
 *
 * 防重放依赖 `share_records` 的 `(app_id, share_id)` 唯一索引；
 * bonus 从 system_config 读取，故 import SystemConfigModule。
 * StructuredLogger 由 @Global() 模块提供，无需 import。
 * 必须在 AppModule 注册，否则端点 404。
 */
@Module({
  imports: [TypeOrmModule.forFeature([ShareRecord, User]), SystemConfigModule],
  controllers: [SharesController],
  providers: [SharesService],
})
export class SharesModule {}
