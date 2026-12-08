import { Controller, Get, Inject } from '@nestjs/common';

/**
 * 健康探针注入令牌。
 * Task 2（Redis）/ Task 3（MySQL）注册探针时用同一个令牌追加，
 * 健康模块本身不依赖 Redis / Database 模块，保持解耦。
 */
export const HEALTH_PROBES = 'HEALTH_PROBES';

/** 健康检查响应体。Task 1 阶段只有 status + uptime（db 探针 Task 3 补，redis 探针 Task 2 补）。 */
export interface HealthPayload {
  /** 全部探针通过为 'ok'；任一探针失败为 'degraded'（负载均衡探针语义，不返回 500）。 */
  status: 'ok' | 'degraded';
  /** 进程运行时长（秒）。 */
  uptime: number;
}

/** 健康探针：由 Task 2（Redis）/ Task 3（MySQL）各自注册实现。 */
export interface HealthProbe {
  /** 返回 true 表示探针通过；抛异常视为失败（失败原因由探针实现自己落日志）。 */
  check(): Promise<boolean>;
}

/**
 * 公开健康检查端点（GET /api/v1/health）。
 * 负载均衡/容器编排用它探活，因此探针失败只降级状态码，不返回 5xx。
 */
@Controller('health')
export class HealthController {
  private readonly startedAt = Date.now();

  /** 探针列表由模块注入，Task 1 无探针，恒为 'ok'。 */
  constructor(@Inject(HEALTH_PROBES) private readonly probes: readonly HealthProbe[]) {}

  @Get()
  async check(): Promise<HealthPayload> {
    const results = await Promise.all(this.probes.map((probe) => this.runProbe(probe)));
    const status = results.every((ok) => ok) ? 'ok' : 'degraded';
    return { status, uptime: this.uptime() };
  }

  /** 探针抛异常也算失败（降级而不是 500）。 */
  private async runProbe(probe: HealthProbe): Promise<boolean> {
    try {
      return await probe.check();
    } catch {
      return false;
    }
  }

  private uptime(): number {
    return Math.floor((Date.now() - this.startedAt) / 1000);
  }
}
