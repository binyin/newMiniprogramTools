import { Controller, Get } from '@nestjs/common';

/**
 * 健康检查响应体。
 * Task 1 阶段只有 status + uptime（redis 探针 Task 2 补，db 探针 Task 3 补）。
 */
export interface HealthPayload {
  /** 全部探针通过为 'ok'；任一探针失败为 'degraded'（负载均衡探针语义，不返回 500）。 */
  status: 'ok' | 'degraded';
  /** 进程运行时长（秒）。 */
  uptime: number;
}

/**
 * 公开健康检查端点（GET /api/v1/health）。
 * 负载均衡/容器编排用它探活，因此探针失败只降级状态字段，不返回 5xx。
 *
 * Task 2/3 的接缝：HealthController 直接注入 RedisService / DataSource 做探针
 * （二者所在模块均为 @Global()，可直接注入），失败即 'degraded'。
 * 刻意不使用跨模块的探针令牌：同名令牌会被宿主模块自己的 provider 遮蔽，
 * 探针永远不生效而健康检查仍返回 'ok'，探活失真比直接报错更危险。
 */
@Controller('health')
export class HealthController {
  private readonly startedAt = Date.now();

  @Get()
  check(): HealthPayload {
    return { status: 'ok', uptime: this.uptime() };
  }

  private uptime(): number {
    return Math.floor((Date.now() - this.startedAt) / 1000);
  }
}
