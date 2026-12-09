import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import type { ConfigService } from '../config/config.service.js';
import { User } from '../users/entities/user.entity.js';
import { DailyUsage } from './entities/daily-usage.entity.js';
import { QuotaService } from './quota.service.js';

const APP_ID = 'wx_test_app';
const OPENID = 'o_test_openid';
const DAY_MS = 24 * 60 * 60 * 1000;

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    appId: APP_ID,
    openid: OPENID,
    unionid: null,
    phone: null,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    dailyQuotaDate: getBusinessDate(),
    receivedShareRewardAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as User;
}

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 1,
    appId: APP_ID,
    openid: OPENID,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    ...overrides,
  };
}

/**
 * 假 users 表：模拟 R76 的"检查 + 递减"单条原子 UPDATE。
 * 同一天且剩余 > 0 才递减；跨天则直接重置为配额值再减 1，永不为负。
 */
class FakeUsersRepo {
  row: User | null;
  readonly queries: Array<{ sql: string; params: unknown[] }> = [];

  constructor(row: User | null) {
    this.row = row;
  }

  async findOne(): Promise<User | null> {
    return this.row;
  }

  async query(sql: string, params: unknown[]): Promise<{ affectedRows: number }> {
    this.queries.push({ sql, params });
    if (!this.row) return { affectedRows: 0 };
    // 只处理扣减 UPDATE；其它语句（如有）不改变用户行。
    if (!/UPDATE\s+users/i.test(sql)) return { affectedRows: 0 };
    const [today, quota, , , id, appId, conditionToday] = params as [
      string,
      number,
      unknown,
      unknown,
      number,
      string,
      string,
    ];
    if (Number(id) !== this.row.id || appId !== this.row.appId) return { affectedRows: 0 };
    if (this.row.dailyQuotaDate === conditionToday) {
      if (this.row.dailyQuota <= 0) return { affectedRows: 0 };
      this.row.dailyQuota -= 1;
      return { affectedRows: 1 };
    }
    this.row.dailyQuota = Number(quota) - 1;
    this.row.dailyQuotaDate = String(today);
    return { affectedRows: 1 };
  }
}

/** 假 daily_usage 表：可配置写失败以验证 R141。 */
class FakeUsageRepo {
  readonly queries: Array<{ sql: string; params: unknown[] }> = [];
  fail = false;

  async query(sql: string, params: unknown[]): Promise<{ affectedRows: number }> {
    if (this.fail) throw new Error('daily_usage 写入失败');
    this.queries.push({ sql, params });
    return { affectedRows: 1 };
  }
}

function makeConfig(values: Record<string, unknown>): ConfigService {
  return {
    getValue: vi.fn(async (_appId: string, key: string) => values[key] ?? null),
  } as unknown as ConfigService;
}

function silentLogger(): StructuredLogger & { warn: ReturnType<typeof vi.fn> } {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger & { warn: ReturnType<typeof vi.fn> };
}

function build(
  user: User | null,
  options: { usageFail?: boolean; values?: Record<string, unknown> } = {},
) {
  const users = new FakeUsersRepo(user);
  const usage = new FakeUsageRepo();
  usage.fail = options.usageFail ?? false;
  const config = makeConfig({
    default_daily_quota: 5,
    member_daily_quota: 999,
    ...options.values,
  });
  const logger = silentLogger();
  const service = new QuotaService(
    users as unknown as Repository<User>,
    usage as unknown as Repository<DailyUsage>,
    config,
    logger,
  );
  return { service, users, usage, logger };
}

/** 捕获一次 consume 抛出的 ForbiddenException 并断言 403 信封。 */
async function expectQuotaForbidden(fn: () => Promise<unknown>): Promise<void> {
  let error: unknown;
  try {
    await fn();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(ForbiddenException);
  const forbidden = error as ForbiddenException;
  expect(forbidden.getStatus()).toBe(403);
  expect(forbidden.getResponse()).toMatchObject({ code: -1, error: '今日额度已用完' });
}

describe('QuotaService.consume', () => {
  it('扣减走唯一一条原子 UPDATE，SQL 同时含 daily_quota > 0 与 daily_quota_date', async () => {
    const { service, users } = build(makeUser());

    await service.consume(makeAuthUser(), { storyId: 'story-1', prompt: 'hello' });

    const updates = users.queries.filter((q) => /UPDATE\s+users/i.test(q.sql));
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toContain('daily_quota > 0');
    expect(updates[0].sql).toContain('daily_quota_date');
  });

  it('原子更新影响 0 行 → 403 code=-1 今日额度已用完', async () => {
    const { service } = build(makeUser({ dailyQuota: 0 }));

    await expectQuotaForbidden(() => service.consume(makeAuthUser(), {}));
  });

  it('影响 1 行 → remaining_quota 为更新后的值、daily_quota 为配额值', async () => {
    const { service } = build(makeUser({ dailyQuota: 5 }));

    const result = await service.consume(makeAuthUser(), {});

    expect(result.remaining_quota).toBe(4);
    expect(result.daily_quota).toBe(5);
    expect(result.membership_type).toBe(0);
  });

  it('成功时向 daily_usage 写一行：story_count+1，prompt 截断到 20 字', async () => {
    const { service, usage } = build(makeUser());

    await service.consume(makeAuthUser(), { storyId: 'story-1', prompt: 'a'.repeat(30) });

    expect(usage.queries).toHaveLength(1);
    const { sql, params } = usage.queries[0];
    expect(sql).toContain('INSERT INTO daily_usage');
    expect(sql).toContain('story_count = story_count + 1');
    const detailRaw = params.find(
      (param) => typeof param === 'string' && param.includes('"prompt"'),
    );
    const detail = JSON.parse(String(detailRaw)) as { prompt: string; createdAt: string };
    expect(detail.prompt).toBe('a'.repeat(20));
    expect(typeof detail.createdAt).toBe('string');
  });

  it('daily_usage 写入失败只 warn、不阻断消费成功（R141）', async () => {
    const { service, logger } = build(makeUser(), { usageFail: true });

    const result = await service.consume(makeAuthUser(), {});

    expect(result.remaining_quota).toBe(4);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('并发不超扣：初始额度 5，连续 consume 20 次只有前 5 次成功', async () => {
    const { service, users } = build(makeUser({ dailyQuota: 5 }));
    let successes = 0;

    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        const result = await service.consume(makeAuthUser(), {});
        successes += 1;
        expect(result.remaining_quota).toBeGreaterThanOrEqual(0);
      } catch (error) {
        expect(error).toBeInstanceOf(ForbiddenException);
      }
      expect(users.row?.dailyQuota).toBeGreaterThanOrEqual(0);
    }

    expect(successes).toBe(5);
    expect(users.row?.dailyQuota).toBe(0);
  });

  it('会员未过期 → 配额取 member_daily_quota，跨天重置按会员配额', async () => {
    const future = new Date(Date.now() + DAY_MS);
    const yesterday = getBusinessDate(new Date(Date.now() - DAY_MS));
    const { service } = build(
      makeUser({ membershipType: 1, membershipExpireDate: future, dailyQuotaDate: yesterday }),
    );

    const result = await service.consume(
      makeAuthUser({ membershipType: 1, membershipExpireDate: future }),
      {},
    );

    expect(result.membership_type).toBe(1);
    expect(result.daily_quota).toBe(999);
    expect(result.remaining_quota).toBe(998);
  });

  it('会员已过期 → membership_type=0，按免费配额 5 扣减', async () => {
    const past = new Date(Date.now() - DAY_MS);
    const { service } = build(makeUser({ membershipType: 1, membershipExpireDate: past }));

    const result = await service.consume(
      makeAuthUser({ membershipType: 1, membershipExpireDate: past }),
      {},
    );

    expect(result.membership_type).toBe(0);
    expect(result.daily_quota).toBe(5);
    expect(result.remaining_quota).toBe(4);
  });

  it('用户行不存在 → NotFoundException（code=-3，用户不存在）', async () => {
    const { service } = build(null);

    let error: unknown;
    try {
      await service.consume(makeAuthUser(), {});
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      code: -3,
      error: '用户不存在',
    });
  });
});
