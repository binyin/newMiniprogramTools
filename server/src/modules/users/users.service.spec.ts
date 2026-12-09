import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import type { ConfigService } from '../config/config.service.js';
import { User } from './entities/user.entity.js';
import { UsersService } from './users.service.js';

const APP_ID = 'wx_test_app';
const OPENID = 'o_test_openid';
const DAY_MS = 24 * 60 * 60 * 1000;

/** 昨天的业务日（Asia/Shanghai 口径）。 */
function yesterday(): string {
  return getBusinessDate(new Date(Date.now() - DAY_MS));
}

/** 构造一条 users 行，默认免费用户、今日、剩余 5。 */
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
 * 假 users 表：支持 findOne 与跨天重置用的带条件 UPDATE。
 * UPDATE 只在日期不同且命中 id/appId 时影响 1 行并改写内存行，模拟原子语义。
 */
class FakeUsersRepo {
  row: User | null;
  readonly updateCalls: Array<{ sql: string; params: unknown[] }> = [];

  constructor(row: User | null) {
    this.row = row;
  }

  async findOne(): Promise<User | null> {
    return this.row;
  }

  async query(sql: string, params: unknown[]): Promise<{ affectedRows: number }> {
    this.updateCalls.push({ sql, params });
    if (!this.row) return { affectedRows: 0 };
    const [quota, today, , id, appId, conditionToday] = params as [
      number,
      string,
      unknown,
      number,
      string,
      string,
    ];
    if (Number(id) !== this.row.id || appId !== this.row.appId) return { affectedRows: 0 };
    if (this.row.dailyQuotaDate === conditionToday) return { affectedRows: 0 };
    this.row.dailyQuota = Number(quota);
    this.row.dailyQuotaDate = String(today);
    return { affectedRows: 1 };
  }
}

function makeConfig(values: Record<string, unknown>): ConfigService {
  return {
    getValue: vi.fn(async (_appId: string, key: string) => values[key] ?? null),
  } as unknown as ConfigService;
}

function silentLogger(): StructuredLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
}

function build(user: User | null, values: Record<string, unknown> = {}) {
  const repo = new FakeUsersRepo(user);
  const config = makeConfig({ default_daily_quota: 5, member_daily_quota: 999, ...values });
  const logger = silentLogger();
  const service = new UsersService(
    repo as unknown as Repository<User>,
    config,
    logger,
  );
  return { service, repo, logger };
}

describe('UsersService.getMe', () => {
  it('剩余 3、配额 5 → remaining_quota=3 / daily_quota=5 / allowed=true（锁死剩余额度虚高缺陷）', async () => {
    const { service } = build(makeUser({ dailyQuota: 3 }));

    const me = await service.getMe(makeAuthUser());

    expect(me.remaining_quota).toBe(3);
    expect(me.daily_quota).toBe(5);
    expect(me.allowed).toBe(true);
    expect(me.reason).toBeUndefined();
  });

  it('剩余 0 → allowed=false 且 reason=今日额度已用完', async () => {
    const { service } = build(makeUser({ dailyQuota: 0 }));

    const me = await service.getMe(makeAuthUser());

    expect(me.allowed).toBe(false);
    expect(me.reason).toBe('今日额度已用完');
    expect(me.remaining_quota).toBe(0);
  });

  it('daily_quota_date 是昨天 → 先原子重置为配额值再返回', async () => {
    const { service, repo } = build(makeUser({ dailyQuota: 2, dailyQuotaDate: yesterday() }));

    const me = await service.getMe(makeAuthUser());

    expect(me.remaining_quota).toBe(5);
    expect(me.daily_quota).toBe(5);
    expect(repo.updateCalls).toHaveLength(1);
    expect(repo.updateCalls[0].sql).toContain('daily_quota_date <>');
    expect(repo.row?.dailyQuotaDate).toBe(getBusinessDate());
    expect(repo.row?.dailyQuota).toBe(5);
  });

  it('会员且未过期 → 配额取 member_daily_quota（999），expire_date 为 ISO 字符串', async () => {
    const future = new Date(Date.now() + DAY_MS);
    const { service } = build(
      makeUser({ membershipType: 1, membershipExpireDate: future, dailyQuota: 100 }),
    );

    const me = await service.getMe(
      makeAuthUser({ membershipType: 1, membershipExpireDate: future }),
    );

    expect(me.membership_type).toBe(1);
    expect(me.daily_quota).toBe(999);
    expect(me.expire_date).toBe(future.toISOString());
    expect(me.remaining_quota).toBe(100);
  });

  it('会员已过期 → 按免费用户算，membership_type=0、expire_date=null、配额 5', async () => {
    const past = new Date(Date.now() - DAY_MS);
    const { service } = build(makeUser({ membershipType: 1, membershipExpireDate: past }));

    const me = await service.getMe(
      makeAuthUser({ membershipType: 1, membershipExpireDate: past }),
    );

    expect(me.membership_type).toBe(0);
    expect(me.daily_quota).toBe(5);
    expect(me.expire_date).toBeNull();
  });

  it('非会员 expire_date 严格为 null、membership_type=0', async () => {
    const { service } = build(makeUser({ membershipType: 0, membershipExpireDate: null }));

    const me = await service.getMe(makeAuthUser());

    expect(me.membership_type).toBe(0);
    expect(me.expire_date).toBeNull();
  });

  it('用户行不存在 → NotFoundException（code=-3，用户不存在）', async () => {
    const { service } = build(null);

    let error: unknown;
    try {
      await service.getMe(makeAuthUser());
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
