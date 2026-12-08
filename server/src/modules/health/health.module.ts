import { Module } from '@nestjs/common';
import { HEALTH_PROBES, HealthController, type HealthProbe } from './health.controller.js';

/**
 * 健康检查模块（公开端点 GET /api/v1/health）。
 * 探针由 Task 2（Redis）/ Task 3（MySQL）以同名令牌追加，
 * 本模块不 import Redis / Database 模块。
 */
@Module({
  controllers: [HealthController],
  providers: [{ provide: HEALTH_PROBES, useValue: [] as HealthProbe[] }],
  exports: [HEALTH_PROBES],
})
export class HealthModule {}
