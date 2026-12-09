import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemConfigModule } from '../config/config.module.js';
import { User } from '../users/entities/user.entity.js';
import { DailyUsage } from './entities/daily-usage.entity.js';
import { QuotaController } from './quota.controller.js';
import { QuotaService } from './quota.service.js';

/**
 * 额度模块：`POST /quota/consume`。
 *
 * SystemConfigModule 非 @Global，必须显式 import 才能注入 ConfigService。
 */
@Module({
  imports: [TypeOrmModule.forFeature([User, DailyUsage]), SystemConfigModule],
  controllers: [QuotaController],
  providers: [QuotaService],
})
export class QuotaModule {}
