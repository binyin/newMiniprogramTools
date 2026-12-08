import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { HealthModule } from './health.module.js';

describe('健康检查模块（缺陷 2 回归锁）', () => {
  it('不再注册 HEALTH_PROBES 令牌，避免遮蔽 Task 2/3 注册的探针', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [HealthModule] }).compile();
    // Nest 的 get() 对未知令牌抛 UnknownElementException，"取不到"即"令牌已删除"
    expect(() => moduleRef.get('HEALTH_PROBES', { strict: false })).toThrow();
  });
});
