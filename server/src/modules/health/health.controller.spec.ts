import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RedisService } from '../../common/redis/redis.service.js';
import { HealthController } from './health.controller.js';
import { HealthModule } from './health.module.js';

/** 静默日志器：测试输出保持干净。 */
const silentLogger = new StructuredLogger({ component: 'health-test' }, 'error', () => {});

/** 当前用例的 PING 行为。 */
let pingImpl: () => Promise<string> = async () => 'PONG';

/** 当前用例的 DB 查询行为。 */
let queryImpl: () => Promise<unknown> = async () => [{ 1: 1 }];

/**
 * 假的 Redis / DB / 日志提供者。
 *
 * 必须是 @Global()：HealthController 挂在 HealthModule 下，
 * 而测试根模块的 providers 不会自动对被导入模块的控制器可见，
 * 只有全局模块的 exports 才是全容器可见（与 LoggerModuleRoot 同理）。
 */
@Global()
@Module({
  providers: [
    { provide: RedisService, useValue: { getClient: () => ({ ping: () => pingImpl() }) } },
    { provide: DataSource, useValue: { query: () => queryImpl() } },
    { provide: StructuredLogger, useValue: silentLogger },
  ],
  exports: [RedisService, DataSource, StructuredLogger],
})
class HealthStubModule {}

async function createHealthModule(): Promise<HealthController> {
  const moduleRef = await Test.createTestingModule({
    imports: [HealthStubModule, HealthModule],
  }).compile();
  return moduleRef.get(HealthController);
}

describe('健康检查模块（缺陷 2 回归锁）', () => {
  it('不再注册 HEALTH_PROBES 令牌，避免遮蔽 Task 2/3 注册的探针', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthStubModule, HealthModule],
    }).compile();
    // Nest 的 get() 对未知令牌抛 UnknownElementException，"取不到"即"令牌已删除"
    expect(() => moduleRef.get('HEALTH_PROBES', { strict: false })).toThrow();
  });
});

describe('健康检查 Redis 探针', () => {
  beforeEach(() => {
    pingImpl = async () => 'PONG';
  });

  it('PING 正常时返回 status=ok、redis=ok', async () => {
    const controller = await createHealthModule();
    const payload = await controller.check();
    expect(payload.status).toBe('ok');
    expect(payload.redis).toBe('ok');
    expect(payload.db).toBe('ok');
    expect(typeof payload.uptime).toBe('number');
  });

  it('Redis 不可用时降级为 degraded，且不抛异常', async () => {
    pingImpl = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    const controller = await createHealthModule();
    const payload = await controller.check();
    expect(payload.status).toBe('degraded');
    expect(payload.redis).toBe('error');
  });

  it('PING 挂起时超时保护生效，仍然返回 degraded 而不是拖死端点', async () => {
    pingImpl = () => new Promise<string>(() => {});
    const controller = await createHealthModule();
    vi.useFakeTimers();
    try {
      const pending = controller.check();
      await vi.advanceTimersByTimeAsync(2000);
      const payload = await pending;
      expect(payload.status).toBe('degraded');
      expect(payload.redis).toBe('error');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('健康检查 DB 探针', () => {
  beforeEach(() => {
    queryImpl = async () => [{ 1: 1 }];
    pingImpl = async () => 'PONG';
  });

  it('查询失败时降级为 degraded，db=error，且不抛异常', async () => {
    queryImpl = async () => {
      throw new Error('ER_CON_COUNT_ERROR: Too many connections');
    };
    const controller = await createHealthModule();
    const payload = await controller.check();
    expect(payload.status).toBe('degraded');
    expect(payload.db).toBe('error');
    expect(payload.redis).toBe('ok');
  });

  it('查询挂起时超时保护生效，仍然返回 degraded 而不是拖死端点', async () => {
    queryImpl = () => new Promise<unknown>(() => {});
    const controller = await createHealthModule();
    vi.useFakeTimers();
    try {
      const pending = controller.check();
      await vi.advanceTimersByTimeAsync(2000);
      const payload = await pending;
      expect(payload.status).toBe('degraded');
      expect(payload.db).toBe('error');
    } finally {
      vi.useRealTimers();
    }
  });
});
