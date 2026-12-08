import { Inject, Injectable } from '@nestjs/common';
import { StructuredLogger, type LogFields } from '../logger/structured-logger.js';
import { REDIS_LIKE, type RedisLike } from '../redis/redis.service.js';

/** 限流检查结果。 */
export interface RateLimitResult {
  /** 是否放行。 */
  allowed: boolean;
  /** 被拒时建议的等待秒数（放行时为 0）。 */
  retryAfter: number;
  /** 本窗口内剩余可放行次数。 */
  remaining: number;
}

/** 限流参数。 */
export interface RateLimitOptions {
  /** 应用 id（多 app 隔离）。 */
  appId: string;
  /** 限流场景，如 auth/login、redeem、tts/edge。 */
  scope: string;
  /** 限流对象标识，如 ip:1.2.3.4、openid:xxx。 */
  id: string;
  /** 窗口内允许的最大次数。 */
  limit: number;
  /** 计数窗口长度（秒）。 */
  windowSeconds: number;
  /** 超限后的锁定时长（秒），缺省等于窗口长度。 */
  lockSeconds?: number;
}

/** 计数键：rl:{appId}:{scope}:{id}（spec §6.10）。 */
export function buildCountKey(appId: string, scope: string, id: string): string {
  return `rl:${appId}:${scope}:${id}`;
}

/** 锁定键：rl:lock:{appId}:{scope}:{id}（spec §6.10）。 */
export function buildLockKey(appId: string, scope: string, id: string): string {
  return `rl:lock:${appId}:${scope}:${id}`;
}

/**
 * 限流服务（spec §4.6）：Redis 原子计数 + 超限锁定。
 *
 * 语义：
 * 1. 命中锁定键 → 直接拒绝，retryAfter 为锁定剩余秒数；
 * 2. 否则 INCR 计数键，返回 1 时开窗（EXPIRE 窗口秒数）；
 * 3. 计数超限 → 写锁定键，拒绝并提示等待 lockSeconds；
 * 4. 未超限 → 放行，remaining 为窗口内剩余额度。
 */
@Injectable()
export class RateLimitService {
  constructor(
    @Inject(REDIS_LIKE) private readonly redis: RedisLike,
    private readonly logger: StructuredLogger,
  ) {}

  async check(opts: RateLimitOptions): Promise<RateLimitResult> {
    const { appId, scope, id, limit, windowSeconds } = opts;
    const lockSeconds = opts.lockSeconds ?? windowSeconds;
    const countKey = buildCountKey(appId, scope, id);
    const lockKey = buildLockKey(appId, scope, id);
    const context: LogFields = { scope, id, limit, windowSeconds, lockSeconds };
    try {
      const locked = await this.redis.get(lockKey);
      if (locked !== null) {
        const remain = Math.max(await this.redis.ttl(lockKey), 0);
        return this.deny('locked', appId, context, remain);
      }
      const count = await this.redis.incr(countKey);
      if (count === 1) {
        // 首个请求开窗。INCR 与 EXPIRE 非原子：进程若恰好死在两步之间，
        // 计数键会没有 TTL 而长期滞留，这是 INCR+EXPIRE 方案的固有取舍。
        await this.redis.expire(countKey, windowSeconds);
      }
      if (count > limit) {
        await this.redis.set(lockKey, '1', lockSeconds);
        return this.deny('exceeded', appId, context, lockSeconds);
      }
      const result: RateLimitResult = { allowed: true, retryAfter: 0, remaining: limit - count };
      this.logger.info({ where: 'rate-limit.check', what: 'allowed', context, result, appId });
      return result;
    } catch (error) {
      this.logger.error({ where: 'rate-limit.check', what: 'failed', context, error, appId });
      throw error;
    }
  }

  /** 拒绝分支：统一记 warn 日志并返回结果。 */
  private deny(
    reason: string,
    appId: string,
    context: LogFields,
    retryAfter: number,
  ): RateLimitResult {
    const result: RateLimitResult = { allowed: false, retryAfter, remaining: 0 };
    this.logger.warn({ where: 'rate-limit.check', what: reason, context, result, appId });
    return result;
  }
}
