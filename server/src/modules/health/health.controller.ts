import { Controller, Get } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Public } from '../../common/decorators/public.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RedisService } from '../../common/redis/redis.service.js';

/** Redis 探针超时（毫秒）：Redis 挂掉时 ioredis 会重连，探针不能被拖死。 */
const REDIS_PROBE_TIMEOUT_MS = 2000;

/** DB 探针超时（毫秒）：mysql2 连接/查询可能挂起，探针不能被拖死。 */
const DB_PROBE_TIMEOUT_MS = 2000;

/** 超时标记：与 PING 的正常返回值区分开。 */
const PROBE_TIMEOUT = Symbol('probe_timeout');

/**
 * 健康检查响应体。
 * status 全探针通过为 'ok'，任一探针失败为 'degraded'；
 * redis 是 Redis 探针结果，db 是 MySQL 探针结果。
 */
export interface HealthPayload {
  /** 全部探针通过为 'ok'；任一探针失败为 'degraded'（负载均衡探针语义，不返回 500）。 */
  status: 'ok' | 'degraded';
  /** MySQL 探针结果。 */
  db: 'ok' | 'error';
  /** Redis 探针结果。 */
  redis: 'ok' | 'error';
  /** 进程运行时长（秒）。 */
  uptime: number;
}

/**
 * 公开健康检查端点（GET /api/v1/health）。
 * 负载均衡/容器编排用它探活，因此探针失败只降级状态字段，不返回 5xx。
 *
 * HealthController 直接注入 RedisService / DataSource 做探针
 * （二者所在模块均为 @Global()，可直接注入），失败即 'degraded'。
 * 刻意不使用跨模块的探针令牌：同名令牌会被宿主模块自己的 provider 遮蔽，
 * 探针永远不生效而健康检查仍返回 'ok'，探活失真比直接报错更危险。
 */
@Public()
@Controller('health')
export class HealthController {
  private readonly startedAt = Date.now();

  constructor(
    private readonly redis: RedisService,
    private readonly dataSource: DataSource,
    private readonly logger: StructuredLogger,
  ) {}

  @Get()
  async check(): Promise<HealthPayload> {
    const [db, redis] = await Promise.all([this.probeDb(), this.probeRedis()]);
    return {
      status: db === 'ok' && redis === 'ok' ? 'ok' : 'degraded',
      db,
      redis,
      uptime: this.uptime(),
    };
  }

  private uptime(): number {
    return Math.floor((Date.now() - this.startedAt) / 1000);
  }

  /**
   * MySQL 探针：`SELECT 1` 能返回即 'ok'。
   *
   * 超时保护是必须的：连接池耗尽或网络挂住时查询会一直挂着，
   * 健康检查端点不能被拖死；超时即判失败。
   * 探针失败只降级状态字段，绝不抛 5xx。
   */
  private async probeDb(): Promise<'ok' | 'error'> {
    try {
      const query = this.dataSource.query('SELECT 1');
      // 竞速超时后查询仍可能 reject，兜底吞掉避免未处理拒绝
      query.catch(() => undefined);
      const result = await withTimeout(query, DB_PROBE_TIMEOUT_MS);
      if (result === PROBE_TIMEOUT) {
        this.logger.warn({
          where: 'health.check',
          what: 'db_probe_timeout',
          context: { timeoutMs: DB_PROBE_TIMEOUT_MS },
        });
        return 'error';
      }
      return 'ok';
    } catch (error) {
      this.logger.error({ where: 'health.check', what: 'db_probe_failed', context: {}, error });
      return 'error';
    }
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
