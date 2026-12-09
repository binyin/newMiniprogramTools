import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { RedisService } from '../../common/redis/redis.service.js';
import { ConfigService } from './config.service.js';
import type { SystemConfig } from './entities/system-config.entity.js';

const APP_ID = 'wx_t';

/** 内存假 Redis：记录 get/set/del 调用，便于断言缓存行为。 */
class FakeRedis {
  readonly values = new Map<string, string>();

  readonly get = vi.fn(async (key: string): Promise<string | null> => {
    return this.values.get(key) ?? null;
  });

  readonly set = vi.fn(async (key: string, value: string): Promise<void> => {
    this.values.set(key, value);
  });

  readonly del = vi.fn(async (key: string): Promise<void> => {
    this.values.delete(key);
  });
}

interface RepositoryWhere {
  where: { appId: string; configKey: string };
}

/** 内存假 system_config 表：findOne 按 (app_id, config_key) 取值，upsert 覆盖写。 */
class FakeSystemConfigRepository {
  readonly values = new Map<string, string>();

  readonly findOne = vi.fn(async (options: RepositoryWhere): Promise<SystemConfig | null> => {
    const value = this.values.get(options.where.configKey);
    if (value === undefined) return null;
    return { configValue: value } as SystemConfig;
  });

  readonly upsert = vi.fn(
    async (
      entity:
        | Partial<SystemConfig>
        | Array<Partial<SystemConfig>>,
      _conflictPaths: string[],
    ): Promise<unknown> => {
      const rows = Array.isArray(entity) ? entity : [entity];
      for (const row of rows) {
        if (row.configKey !== undefined && row.configValue !== undefined) {
          this.values.set(row.configKey, row.configValue);
        }
      }
      return { identifiers: [] };
    },
  );
}

/** 静默日志器：测试输出保持干净。 */
function silentLogger(): StructuredLogger {
  return new StructuredLogger({ component: 'config-test' }, 'error', () => {});
}

interface Harness {
  service: ConfigService;
  repository: FakeSystemConfigRepository;
  redis: FakeRedis;
}

/** 组装 ConfigService 及其内存替身。 */
function createHarness(): Harness {
  const repository = new FakeSystemConfigRepository();
  const redis = new FakeRedis();
  const service = new ConfigService(
    repository as unknown as Repository<SystemConfig>,
    redis as unknown as RedisService,
    silentLogger(),
  );
  return { service, repository, redis };
}

describe('ConfigService 类型还原', () => {
  it('单键返回 number 值而不是对象包裹', async () => {
    const { service, repository } = createHarness();
    repository.values.set('custom_role_limit', '5');

    await expect(service.getValue(APP_ID, 'custom_role_limit')).resolves.toBe(5);
  });

  it('批量按对象返回并还原 number/字符串类型', async () => {
    const { service, repository } = createHarness();
    repository.values.set('llm_base_url', 'https://api.deepseek.com');
    repository.values.set('llm_model', 'deepseek-chat');
    repository.values.set('custom_role_limit', '5');

    const result = await service.getValues(APP_ID, ['llm_base_url', 'llm_model', 'custom_role_limit']);

    expect(result).toEqual({
      llm_base_url: 'https://api.deepseek.com',
      llm_model: 'deepseek-chat',
      custom_role_limit: 5,
    });
  });

  it('批量对不存在的 key 不产出该键', async () => {
    const { service, repository } = createHarness();
    repository.values.set('llm_model', 'deepseek-chat');

    const result = await service.getValues(APP_ID, ['llm_model', 'missing_key']);

    expect(result).toEqual({ llm_model: 'deepseek-chat' });
    expect('missing_key' in result).toBe(false);
  });

  it('boolean 与中文提示词按原类型返回', async () => {
    const { service, repository } = createHarness();
    repository.values.set('log_enabled', 'true');
    repository.values.set('system_prompt', '你是儿童故事专家');

    await expect(service.getValue(APP_ID, 'log_enabled')).resolves.toBe(true);
    await expect(service.getValue(APP_ID, 'system_prompt')).resolves.toBe('你是儿童故事专家');
  });
});

describe('ConfigService 缓存', () => {
  it('第二次读取命中 Redis，不再查库', async () => {
    const { service, repository, redis } = createHarness();
    repository.values.set('custom_role_limit', '5');

    await service.getValue(APP_ID, 'custom_role_limit');
    const second = await service.getValue(APP_ID, 'custom_role_limit');

    expect(second).toBe(5);
    expect(repository.findOne).toHaveBeenCalledTimes(1);
    expect(redis.get).toHaveBeenCalledWith(`cfg:${APP_ID}:custom_role_limit`);
    expect(redis.set).toHaveBeenCalledWith(`cfg:${APP_ID}:custom_role_limit`, '5', 60);
  });

  it('缓存内容不是合法 JSON 时回退原始字符串', async () => {
    const { service, repository, redis } = createHarness();
    redis.values.set(`cfg:${APP_ID}:broken`, '{not-json');

    await expect(service.getValue(APP_ID, 'broken')).resolves.toBe('{not-json');
    expect(repository.findOne).not.toHaveBeenCalled();
  });

  it('setValue 写库后删除对应缓存键', async () => {
    const { service, repository, redis } = createHarness();
    redis.values.set(`cfg:${APP_ID}:custom_role_limit`, '5');

    await service.setValue(APP_ID, 'custom_role_limit', '7', 'admin');

    expect(repository.upsert).toHaveBeenCalledWith(
      {
        appId: APP_ID,
        configKey: 'custom_role_limit',
        configValue: '7',
        updatedBy: 'admin',
      },
      ['appId', 'configKey'],
    );
    expect(redis.del).toHaveBeenCalledWith(`cfg:${APP_ID}:custom_role_limit`);
    expect(redis.values.has(`cfg:${APP_ID}:custom_role_limit`)).toBe(false);
  });
});
