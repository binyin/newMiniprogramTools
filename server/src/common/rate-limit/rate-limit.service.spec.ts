import { describe, expect, it } from 'vitest';
import { StructuredLogger } from '../logger/structured-logger.js';
import type { RedisLike } from '../redis/redis.service.js';
import { RateLimitService } from './rate-limit.service.js';

const APP_ID = 'wx_test_app';

/** 假 Redis 里的一个键值对；expireAt 为 null 表示没有过期时间。 */
interface FakeEntry {
  value: string;
  expireAt: number | null;
}

/**
 * 内存假 Redis：只实现限流用到的 6 个方法。
 * 用 expireAt 时间戳模拟 TTL 过期（读取时判定并顺手清理），
 * 因此本测试不依赖真实 Redis，也不受 Docker / 网络影响。
 */
class FakeRedis implements RedisLike {
  readonly store = new Map<string, FakeEntry>();

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.store.set(key, { value, expireAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async incr(key: string): Promise<number> {
    const entry = this.live(key);
    const next = (entry ? Number(entry.value) : 0) + 1;
    this.store.set(key, { value: String(next), expireAt: entry?.expireAt ?? null });
    return next;
  }

  async expire(key: string, seconds: number): Promise<void> {
    const entry = this.live(key);
    if (entry) this.store.set(key, { value: entry.value, expireAt: Date.now() + seconds * 1000 });
  }

  async ttl(key: string): Promise<number> {
    const entry = this.live(key);
    if (!entry) return -2;
    if (entry.expireAt === null) return -1;
    // 与 Redis 一致：剩余毫秒四舍五入到秒
    return Math.max(0, Math.floor((entry.expireAt - Date.now() + 500) / 1000));
  }

  /** 取存活条目；已过期的键视为不存在并顺手删除。 */
  private live(key: string): FakeEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expireAt !== null && entry.expireAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }
}

/** 静默日志器：测试输出保持干净。 */
function silentLogger(): StructuredLogger {
  return new StructuredLogger({ component: 'rate-limit-test' }, 'error', () => {});
}

function createService(redis: FakeRedis): RateLimitService {
  return new RateLimitService(redis, silentLogger());
}

describe('限流服务（Redis 原子计数 + 超限锁定）', () => {
  it('窗口内前 limit 次放行，第 limit+1 次被拒且带重试秒数', async () => {
    const redis = new FakeRedis();
    const service = createService(redis);
    const opts = { appId: APP_ID, scope: 'redeem', id: 'ip:1.2.3.4', limit: 5, windowSeconds: 60 };

    for (let i = 1; i <= 5; i += 1) {
      const result = await service.check(opts);
      expect(result.allowed, `第 ${i} 次应放行`).toBe(true);
      expect(result.remaining, `第 ${i} 次剩余额度`).toBe(5 - i);
      expect(result.retryAfter).toBe(0);
    }

    const blocked = await service.check(opts);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.remaining).toBe(0);
  });

  it('超限后写入锁定键，其 TTL 约等于 lockSeconds', async () => {
    const redis = new FakeRedis();
    const service = createService(redis);
    const opts = {
      appId: APP_ID,
      scope: 'redeem',
      id: 'ip:1.2.3.4',
      limit: 1,
      windowSeconds: 60,
      lockSeconds: 600,
    };

    await service.check(opts);
    const blocked = await service.check(opts);
    expect(blocked.allowed).toBe(false);

    const lockKey = `rl:lock:${APP_ID}:redeem:ip:1.2.3.4`;
    expect(redis.store.has(lockKey)).toBe(true);
    const lockTtl = await redis.ttl(lockKey);
    expect(lockTtl).toBeGreaterThanOrEqual(599);
    expect(lockTtl).toBeLessThanOrEqual(600);
  });

  it('锁定期内再次请求直接拒绝，retryAfter 等于锁定剩余秒数', async () => {
    const redis = new FakeRedis();
    const service = createService(redis);
    const opts = {
      appId: APP_ID,
      scope: 'redeem',
      id: 'ip:1.2.3.4',
      limit: 1,
      windowSeconds: 60,
      lockSeconds: 600,
    };

    await service.check(opts);
    await service.check(opts);

    const lockKey = `rl:lock:${APP_ID}:redeem:ip:1.2.3.4`;
    const expected = await redis.ttl(lockKey);
    const during = await service.check(opts);
    expect(during.allowed).toBe(false);
    expect(during.remaining).toBe(0);
    expect(during.retryAfter).toBe(expected);
    expect(during.retryAfter).toBeGreaterThan(0);
  });

  it('键名固定为 rl:{appId}:{scope}:{id} 与 rl:lock:{appId}:{scope}:{id}', async () => {
    const redis = new FakeRedis();
    const service = createService(redis);

    await service.check({
      appId: APP_ID,
      scope: 'auth/login',
      id: 'ip:10.0.0.1',
      limit: 1,
      windowSeconds: 60,
      lockSeconds: 600,
    });
    await service.check({
      appId: APP_ID,
      scope: 'auth/login',
      id: 'ip:10.0.0.1',
      limit: 1,
      windowSeconds: 60,
      lockSeconds: 600,
    });

    expect([...redis.store.keys()].sort()).toEqual([
      `rl:lock:${APP_ID}:auth/login:ip:10.0.0.1`,
      `rl:${APP_ID}:auth/login:ip:10.0.0.1`,
    ]);
  });

  it('lockSeconds 缺省时锁定时长等于窗口时长', async () => {
    const redis = new FakeRedis();
    const service = createService(redis);
    const opts = { appId: APP_ID, scope: 'redeem', id: 'ip:1.2.3.4', limit: 1, windowSeconds: 60 };

    await service.check(opts);
    const blocked = await service.check(opts);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBe(60);

    const lockKey = `rl:lock:${APP_ID}:redeem:ip:1.2.3.4`;
    const lockTtl = await redis.ttl(lockKey);
    expect(lockTtl).toBeGreaterThanOrEqual(59);
    expect(lockTtl).toBeLessThanOrEqual(60);
  });
});
