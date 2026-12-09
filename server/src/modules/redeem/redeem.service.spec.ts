import type { BadRequestException, HttpException } from '@nestjs/common';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { User } from '../users/entities/user.entity.js';
import { CodeAuditLog } from './entities/code-audit-log.entity.js';
import { MembershipHistory } from './entities/membership-history.entity.js';
import { RedeemCode } from './entities/redeem-code.entity.js';
import { generateCode } from './redeem-code.util.js';
import { RedeemService } from './redeem.service.js';

const APP_ID = 'wx_test_app';
const OPENID = 'oWK9j3cRlgAexr-LDkOxU9p97ey4';
const USER_ID = 7;
const NOW = new Date('2026-03-01T00:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

/** 库里可用的合法码（实例 ID + 主体 + 校验位）。 */
const VALID_CODE = generateCode('A1');

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: USER_ID,
    appId: APP_ID,
    openid: OPENID,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    ...overrides,
  };
}

/** 假用户行。 */
function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    appId: APP_ID,
    openid: OPENID,
    unionid: null,
    phone: null,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    dailyQuotaDate: '2026-03-01',
    receivedShareRewardAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as User;
}

/** 假兑换码行。 */
function makeCode(overrides: Partial<RedeemCode> = {}): RedeemCode {
  return {
    id: 11,
    code: VALID_CODE,
    instanceId: VALID_CODE.slice(0, 2),
    checkDigit: VALID_CODE.slice(-2),
    batchId: 'batch_1_abcdef01',
    type: 'MONTH',
    status: 0,
    expiredAt: new Date(NOW.getTime() + 30 * DAY_MS),
    redeemedAt: null,
    redeemedUserId: null,
    createdAt: NOW,
    ...overrides,
  } as RedeemCode;
}

/** 可链式调用的假 QueryBuilder。 */
function fakeQueryBuilder<T>(getOne: () => T | null) {
  const qb = {
    where: vi.fn(() => qb),
    setLock: vi.fn(() => qb),
    getOne: vi.fn(async () => getOne()),
  };
  return qb;
}

/** 事务内可见的可变状态（提交前只改这里）。 */
interface Stage {
  user: User | null;
  code: RedeemCode | null;
}

/** 假 EntityManager：读写都落在 stage 上。 */
function fakeManager(stage: Stage, failCodeUpdate: boolean) {
  const codeRepo = {
    createQueryBuilder: vi.fn(() => fakeQueryBuilder(() => stage.code)),
    update: vi.fn(async (_criteria: unknown, partial: Partial<RedeemCode>) => {
      if (failCodeUpdate) throw new Error('db down');
      stage.code = { ...(stage.code as RedeemCode), ...partial };
      return { affected: 1 };
    }),
  };
  const userRepo = {
    createQueryBuilder: vi.fn(() => fakeQueryBuilder(() => stage.user)),
    update: vi.fn(async (_criteria: unknown, partial: Partial<User>) => {
      stage.user = { ...(stage.user as User), ...partial };
      return { affected: 1 };
    }),
  };
  const manager = {
    getRepository: (entity: unknown) =>
      entity === RedeemCode ? codeRepo : entity === User ? userRepo : undefined,
  };
  return { manager: manager as unknown as EntityManager, codeRepo, userRepo };
}

/** 假 DataSource：事务成功才提交，回滚则丢弃改动。 */
function fakeDataSource(stage: Stage, options: { failCodeUpdate?: boolean } = {}) {
  const dataSource = {
    transaction: async <T>(cb: (manager: EntityManager) => Promise<T>): Promise<T> => {
      const staged: Stage = {
        user: stage.user ? { ...stage.user } : null,
        code: stage.code ? { ...stage.code } : null,
      };
      const { manager } = fakeManager(staged, options.failCodeUpdate ?? false);
      const result = await cb(manager);
      stage.user = staged.user;
      stage.code = staged.code;
      return result;
    },
  };
  return dataSource as unknown as DataSource;
}

/** 静默 logger。 */
function silentLogger(): StructuredLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
}

function build(options: { stage?: Partial<Stage>; failCodeUpdate?: boolean; allowed?: boolean } = {}) {
  const stage: Stage = {
    user: options.stage?.user === undefined ? makeUser() : options.stage.user,
    code: options.stage?.code === undefined ? makeCode() : options.stage.code,
  };
  const historyRepo = {
    insert: vi.fn(async (_entity: Partial<MembershipHistory>) => ({ identifiers: [] })),
  };
  const auditRepo = {
    insert: vi.fn(async (_entity: Partial<CodeAuditLog>) => ({ identifiers: [] })),
  };
  const rateLimit = {
    check: vi.fn(async () => ({
      allowed: options.allowed ?? true,
      retryAfter: 0,
      remaining: 1,
    })),
  };
  const logger = silentLogger();
  const service = new RedeemService(
    { insert: vi.fn() } as unknown as Repository<RedeemCode>,
    historyRepo as unknown as Repository<MembershipHistory>,
    auditRepo as unknown as Repository<CodeAuditLog>,
    fakeDataSource(stage, { failCodeUpdate: options.failCodeUpdate }),
    rateLimit as unknown as RateLimitService,
    logger,
  );
  return { service, stage, historyRepo, auditRepo, rateLimit, logger };
}

/** 捕获一次调用的异常。 */
async function capture(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('预期抛出异常，但没有');
}

/** 兑换调用（固定上下文）。 */
function callRedeem(service: RedeemService, code = VALID_CODE, ip = '1.2.3.4') {
  return service.redeem(makeAuthUser(), code, { ip, userAgent: 'jest' });
}

describe('RedeemService.redeem 成功路径', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('到期日 = max(现有到期时间, now) + TYPE_DAYS[type]', async () => {
    const future = new Date(NOW.getTime() + 10 * DAY_MS);
    const { service, stage } = build({ stage: { user: makeUser({ membershipExpireDate: future }) } });

    const result = await callRedeem(service);

    expect(result.membership_type).toBe(1);
    expect(result.message).toBe('兑换成功');
    expect(new Date(result.expire_date).getTime()).toBe(future.getTime() + 30 * DAY_MS);
    expect(stage.user?.membershipExpireDate?.getTime()).toBe(future.getTime() + 30 * DAY_MS);
  });

  it('现有到期时间在过去 → 基线取 now', async () => {
    const past = new Date(NOW.getTime() - 5 * DAY_MS);
    const { service } = build({ stage: { user: makeUser({ membershipExpireDate: past }) } });

    const result = await callRedeem(service);

    expect(new Date(result.expire_date).getTime()).toBe(NOW.getTime() + 30 * DAY_MS);
  });

  it('无历史到期时间 → 基线取 now，且只改会员字段不动额度（R107）', async () => {
    const { service, stage } = build();

    await callRedeem(service);

    expect(stage.user?.membershipType).toBe(1);
    expect(stage.user?.dailyQuota).toBe(5);
    expect(stage.user?.dailyQuotaDate).toBe('2026-03-01');
  });

  it('码被标记为已使用并记兑换人', async () => {
    const { service, stage } = build();

    await callRedeem(service);

    expect(stage.code?.status).toBe(1);
    expect(stage.code?.redeemedUserId).toBe(USER_ID);
    expect(stage.code?.redeemedAt?.getTime()).toBe(NOW.getTime());
  });

  it('写 membership_history（action=redeem）与 code_audit_logs（前 4 + **** + 后 2）', async () => {
    const { service, historyRepo, auditRepo } = build();

    await callRedeem(service);

    const history = historyRepo.insert.mock.calls[0][0] as Partial<MembershipHistory>;
    expect(history).toMatchObject({
      appId: APP_ID,
      userId: USER_ID,
      action: 'redeem',
      code: VALID_CODE,
      operator: 'system',
      fromExpireDate: null,
    });
    const audit = auditRepo.insert.mock.calls[0][0] as Partial<CodeAuditLog>;
    expect(audit).toMatchObject({
      appId: APP_ID,
      userId: USER_ID,
      codeFull: VALID_CODE,
      codePrefix: `${VALID_CODE.slice(0, 4)}****${VALID_CODE.slice(-2)}`,
      ip: '1.2.3.4',
      userAgent: 'jest',
      result: 'success',
    });
    expect(audit.reason).toMatch(/^有效期至/);
  });

  it('审计写入失败只记日志，不阻断兑换', async () => {
    const { service, historyRepo, logger } = build();
    historyRepo.insert.mockRejectedValue(new Error('audit down'));

    const result = await callRedeem(service);

    expect(result.message).toBe('兑换成功');
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('RedeemService.redeem 失败分支', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('码不存在 → 400 兑换码无效或已被使用', async () => {
    const { service } = build({ stage: { code: null } });

    const error = await capture(() => callRedeem(service));

    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '兑换码无效或已被使用',
    });
  });

  it('本人已兑换 → 400 该码已被您兑换过', async () => {
    const { service } = build({
      stage: { code: makeCode({ status: 1, redeemedUserId: USER_ID }) },
    });

    const error = await capture(() => callRedeem(service));

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '该码已被您兑换过',
    });
  });

  it('他人已兑换 → 400 兑换码已被使用', async () => {
    const { service } = build({
      stage: { code: makeCode({ status: 1, redeemedUserId: USER_ID + 1 }) },
    });

    const error = await capture(() => callRedeem(service));

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '兑换码已被使用',
    });
  });

  it('码已过期 → 400 兑换码已过期', async () => {
    const { service } = build({
      stage: { code: makeCode({ expiredAt: new Date(NOW.getTime() - 1) }) },
    });

    const error = await capture(() => callRedeem(service));

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '兑换码已过期',
    });
  });

  it('格式非法 → 400 兑换码格式错误，且不进入事务', async () => {
    const { service, stage } = build();

    const error = await capture(() => callRedeem(service, 'ABC'));

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '兑换码格式错误',
    });
    expect(stage.code?.status).toBe(0);
  });

  it('限流锁定 → 429 且带 retry_after=600', async () => {
    const { service } = build({ allowed: false });

    const error = await capture(() => callRedeem(service));

    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 429,
      retry_after: 600,
    });
  });

  it('事务内失败 → 会员到期日与码状态都不变（原子性）', async () => {
    const { service, stage } = build({ failCodeUpdate: true });

    await capture(() => callRedeem(service));

    expect(stage.user?.membershipExpireDate).toBeNull();
    expect(stage.user?.membershipType).toBe(0);
    expect(stage.code?.status).toBe(0);
    expect(stage.code?.redeemedUserId).toBeNull();
  });

  it('用户不存在 → 404 用户不存在', async () => {
    const { service } = build({ stage: { user: null } });

    const error = await capture(() => callRedeem(service));

    expect((error as HttpException).getStatus()).toBe(404);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: -3,
      error: '用户不存在',
    });
  });

  it('格式非法时先于限流返回，不消耗限流次数', async () => {
    const { service, rateLimit } = build();

    await capture(() => callRedeem(service, 'ABC'));

    expect(rateLimit.check).not.toHaveBeenCalled();
  });
});

describe('RedeemService.redeem 限流口径', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('IP 5 次/60s、openid 3 次/60s、锁定 600s，scope=redeem', async () => {
    const { service, rateLimit } = build();

    await callRedeem(service);

    expect(rateLimit.check).toHaveBeenCalledTimes(2);
    expect(rateLimit.check).toHaveBeenNthCalledWith(1, {
      appId: APP_ID,
      scope: 'redeem',
      id: 'ip:1.2.3.4',
      limit: 5,
      windowSeconds: 60,
      lockSeconds: 600,
    });
    expect(rateLimit.check).toHaveBeenNthCalledWith(2, {
      appId: APP_ID,
      scope: 'redeem',
      id: `openid:${OPENID}`,
      limit: 3,
      windowSeconds: 60,
      lockSeconds: 600,
    });
  });
});
