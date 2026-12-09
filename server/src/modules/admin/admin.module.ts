import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminGuard } from '../../common/guards/admin.guard.js';
import { SystemConfigModule } from '../config/config.module.js';
import { ClientLog } from '../logs/entities/client-log.entity.js';
import { RedeemCode } from '../redeem/entities/redeem-code.entity.js';
import { RedeemModule } from '../redeem/redeem.module.js';
import { User } from '../users/entities/user.entity.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

/**
 * 管理端模块：5 个 `X-Admin-Token` 保护下的运维端点。
 *
 * `AdminGuard` 显式放进 providers，`UseGuards(AdminGuard)` 才能解析它的
 * `AppConfig` + `CryptoService` 依赖（两者由 @Global() 模块提供）。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ClientLog, User, RedeemCode]),
    SystemConfigModule,
    RedeemModule,
  ],
  controllers: [AdminController],
  providers: [AdminService, AdminGuard],
})
export class AdminModule {}
