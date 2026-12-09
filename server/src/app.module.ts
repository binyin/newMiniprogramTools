import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModuleRoot } from './common/config/config.module.js';
import { CryptoModule } from './common/crypto/crypto.module.js';
import { DatabaseModule } from './common/database/database.module.js';
import { AuthGuard } from './common/guards/auth.guard.js';
import { LoggerModuleRoot } from './common/logger/logger.module.js';
import { RateLimitModule } from './common/rate-limit/rate-limit.module.js';
import { RedisModule } from './common/redis/redis.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { SystemConfigModule } from './modules/config/config.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { KeysModule } from './modules/keys/keys.module.js';
import { LogsModule } from './modules/logs/logs.module.js';
import { OpsModule } from './modules/ops/ops.module.js';
import { QuotaModule } from './modules/quota/quota.module.js';
import { RedeemModule } from './modules/redeem/redeem.module.js';
import { SharesModule } from './modules/shares/shares.module.js';
import { TtsModule } from './modules/tts/tts.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { VoicesModule } from './modules/voices/voices.module.js';

/**
 * 应用根模块。
 * Task 1 装配配置 + 日志 + 健康检查；Task 2 追加 Redis 与限流；
 * Task 3 追加数据库（TypeORM + 12 张表的 Repository）；
 * Task 4 追加认证（登录、全局鉴权守卫、加密服务）。
 * Task 7 追加密钥下发（LLM / 百度 ASR）；
 * Task 8 追加 Edge TTS 代理；
 * Task 10 追加兑换码端点（`POST /redeem`）。
 * Task 11 追加分享奖励端点（`POST /shares/claim`）。
 * Task 12 追加客户端日志端点（`POST /logs`）。
 * Task 13 追加定时清理任务（北京时间每日 03:00）与管理端 5 个运维端点。
 *
 * 日志器由 @Global() 的 LoggerModuleRoot 提供，业务模块无需 import 即可注入
 * StructuredLogger；根模块自己不再注册 logger provider，避免同一类出现两个实例。
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModuleRoot,
    LoggerModuleRoot,
    DatabaseModule,
    RedisModule,
    RateLimitModule,
    CryptoModule,
    HealthModule,
    AuthModule,
    SystemConfigModule,
    UsersModule,
    QuotaModule,
    KeysModule,
    TtsModule,
    VoicesModule,
    RedeemModule,
    SharesModule,
    LogsModule,
    OpsModule,
    AdminModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
