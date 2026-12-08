import { Controller, Get } from '@nestjs/common';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RedisService } from '../../common/redis/redis.service.js';

/** Redis 探针超时（毫秒）：Redis 挂掉时 ioredis 会重连，探针不能被拖死。 */
const REDIS_PROBE_TIMEOUT_MS = 2000;

/** 超时标记：与 PING 的正常返回值区分开。 */
const PROBE_TIMEOUT = Symbol('probe_timeout');

/**
 * 健康检查响应体。
 * status 全探针通过为 'ok'，任一探针失败为 'degraded'；
 * redis 是 Task 2 的 Redis 探针结果，db 探针 Task 3 补。
 */
export interface HealthPayload {
  /** 全部探针通过为 'ok'；任一探针失败为 'degraded'（负载均衡探针语义，不返回 500）。 */
  status: 'ok' | 'degraded';
  /** Redis 探针结果。 */
  redis: 'ok' | 'error';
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

  constructor(
    private readonly redis: RedisService,
    private readonly logger: StructuredLogger,
  ) {}

  @Get()
  async check(): Promise<HealthPayload> {
    const redis = await this.probeRedis();
    return {
      status: redis === 'ok' ? 'ok' : 'degraded',
      redis,
      uptime: this.uptime(),
    };
  }

  private uptime(): number {
    return Math.floor((Date.now() - this.startedAt) / 1000);
  }

  /**
   * Redis 探针：PING 返回 PONG 即 'ok'。
   *
   * 超时保护是必须的：lazyConnect + maxRetriesPerRequest=2 时 Redis 挂掉会让 PING
   * 一直挂着重试，健康检查端点不能被拖死；超时即判失败。
   * 探针失败只降级状态字段，绝不抛 5xx。
   */
  private async probeRedis(): Promise<'ok' | 'error'> {
    try {
      const ping = this.redis.getClient().ping();
      // 竞速超时后 PING 仍可能 reject，兜底吞掉避免未处理拒绝
      ping.catch(() => undefined);
      const reply = await withTimeout(ping, REDIS_PROBE_TIMEOUT_MS);
      if (reply === PROBE_TIMEOUT) {
        this.logger.warn({
          where: 'health.check',
          what: 'redis_probe_timeout',
          context: { timeoutMs: REDIS_PROBE_TIMEOUT_MS },
        });
        return 'error';
      }
      return reply === 'PONG' ? 'ok' : 'error';
    } catch (error) {
      this.logger.error({ where: 'health.check', what: 'redis_probe_failed', context: {}, error });
      return 'error';
    }
  }
}

/** 给 promise 加超时；超时返回 PROBE_TIMEOUT 标记（竞速结束后清理定时器）。 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof PROBE_TIMEOUT> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<typeof PROBE_TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(PROBE_TIMEOUT), ms);
  });
  return Promise.race<T | typeof PROBE_TIMEOUT>([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
