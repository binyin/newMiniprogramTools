import { Global, Module } from '@nestjs/common';
import { LoggerModuleRoot } from '../logger/logger.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { RateLimitService } from './rate-limit.service.js';

/**
 * 限流模块：Redis 原子计数限流服务。
 *
 * @Global()：业务模块（登录 / 兑换码 / TTS）只 import 自己的领域模块，
 * 限流作为基础部件全容器可见，语义与 LoggerModuleRoot 一致。
 */
@Global()
@Module({
  imports: [RedisModule, LoggerModuleRoot],
  providers: [RateLimitService],
  exports: [RateLimitService],
})
export class RateLimitModule {}
