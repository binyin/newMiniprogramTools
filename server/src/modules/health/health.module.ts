import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';

/**
 * 健康检查模块（公开端点 GET /api/v1/health）。
 * 不注册跨模块探针令牌：Task 2/3 由 HealthController 直接注入 RedisService / DataSource。
 */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
