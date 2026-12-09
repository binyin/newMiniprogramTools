import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RateLimitModule } from '../../common/rate-limit/rate-limit.module.js';
import { User } from '../users/entities/user.entity.js';
import { CodeAuditLog } from './entities/code-audit-log.entity.js';
import { MembershipHistory } from './entities/membership-history.entity.js';
import { RedeemCode } from './entities/redeem-code.entity.js';
import { RedeemController } from './redeem.controller.js';
import { RedeemService } from './redeem.service.js';

/**
 * 兑换码模块：`POST /redeem` 端点 + 发码服务。
 *
 * 兑换码全局唯一（`redeem_codes` 无 `app_id` 列），按 `code` 查。
 * StructuredLogger 由 @Global() 模块提供，无需 import。
 * 必须在 AppModule 注册，否则端点 404。
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([RedeemCode, User, MembershipHistory, CodeAuditLog]),
    RateLimitModule,
  ],
  controllers: [RedeemController],
  providers: [RedeemService],
  // Task 13 的 AdminService 需要注入 RedeemService 复用发码逻辑（R18）
  exports: [RedeemService],
})
export class RedeemModule {}
