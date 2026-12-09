import type { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MINI_APPS, seedMiniApps } from './seed-mini-apps.js';
import { DEFAULT_SYSTEM_CONFIG, seedSystemConfig } from './seed-system-config.js';

const APP_ID = DEFAULT_MINI_APPS[0].appId;
const MASTER_KEY = Buffer.alloc(32, 7);
const APP_SECRET = 'test-app-secret';

/** 静默标准输出：种子函数内部会打结构化日志，避免测试刷屏。 */
beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** 假 system_config 表：find 只返回已存在键，insert 记录插入行。 */
class FakeSystemConfigRepository {
  readonly inserted: Array<Record<string, unknown>> = [];

  readonly find = vi.fn(async () => this.existing);

  readonly insert = vi.fn(async (rows: Array<Record<string, unknown>>) => {
    this.inserted.push(...rows);
    return { identifiers: [] };
  });

  constructor(private readonly existing: Array<{ configKey: string }>) {}
}

/** 假 mini_apps 表：find 返回已存在 appid，insert 记录插入行。 */
class FakeMiniAppRepository {
  readonly inserted: Array<Record<string, unknown>> = [];

  readonly find = vi.fn(async () => this.existing);

  readonly insert = vi.fn(async (rows: Array<Record<string, unknown>>) => {
    this.inserted.push(...rows);
    return { identifiers: [] };
  });

  constructor(private readonly existing: Array<{ appId: string }>) {}
}

/** 只暴露 getRepository 的 DataSource 替身。 */
function fakeDataSource(repository: object): DataSource {
  return { getRepository: () => repository } as unknown as DataSource;
}

describe('seedSystemConfig（非破坏性）', () => {
  it('只插入缺失键，已存在键不写且计入 skipped', async () => {
    const repository = new FakeSystemConfigRepository([
      { configKey: 'custom_role_limit' },
      { configKey: 'llm_model' },
    ]);

    const result = await seedSystemConfig(fakeDataSource(repository), APP_ID);

    const total = Object.keys(DEFAULT_SYSTEM_CONFIG).length;
    expect(result).toEqual({ inserted: total - 2, skipped: 2 });
    expect(repository.insert).toHaveBeenCalledTimes(1);
    expect(repository.inserted).toHaveLength(total - 2);
    const insertedKeys = repository.inserted.map((row) => row.configKey);
    expect(insertedKeys).not.toContain('custom_role_limit');
    expect(insertedKeys).not.toContain('llm_model');
    expect(insertedKeys).toContain('member_daily_quota');
  });

  it('全部键已存在时不调用写入', async () => {
    const existing = Object.keys(DEFAULT_SYSTEM_CONFIG).map((configKey) => ({ configKey }));
    const repository = new FakeSystemConfigRepository(existing);

    const result = await seedSystemConfig(fakeDataSource(repository), APP_ID);

    expect(result).toEqual({ inserted: 0, skipped: existing.length });
    expect(repository.insert).not.toHaveBeenCalled();
  });
});

describe('seedMiniApps（非破坏性）', () => {
  it('appid 已存在时跳过，不覆盖原记录', async () => {
    const repository = new FakeMiniAppRepository([{ appId: APP_ID }]);

    const result = await seedMiniApps(fakeDataSource(repository), APP_SECRET, MASTER_KEY);

    expect(result).toEqual({ inserted: 0, skipped: 1 });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('缺失时插入加密后的 appSecret', async () => {
    const repository = new FakeMiniAppRepository([]);

    const result = await seedMiniApps(fakeDataSource(repository), APP_SECRET, MASTER_KEY);

    expect(result).toEqual({ inserted: 1, skipped: 0 });
    expect(repository.insert).toHaveBeenCalledTimes(1);
    expect(repository.inserted[0].appId).toBe(APP_ID);
    expect(Buffer.isBuffer(repository.inserted[0].appSecretEnc)).toBe(true);
  });
});
