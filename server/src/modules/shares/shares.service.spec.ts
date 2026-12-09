import { BadRequestException, ConflictException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { ConfigService } from '../config/config.service.js';
import { User } from '../users/entities/user.entity.js';
import { ShareRecord } from './entities/share-record.entity.js';
import { SharesService, type ShareClaimPayload } from './shares.service.js';

const APP_ID = 'wx_test_app';
const TOKEN_OPENID = 'o_token_receiver_openid_0001';
const FROM_OPENID = 'o_from_sharer_openid_000002';
const RECEIVER_ID = 7;
const FROM_ID = 9;
const SHARE_ID = 'share_abcdefghijklmnop';
const BONUS = 5;

/** 事务状态：用户行 + 已占用 share_id 集合。 */
interface FakeState {
  users: Map<number, User>;
  shares: Set<string>;
}

/** 记录一条 SQL 调用，供「防先查后写」断言。 */
interface QueryRecord {
  sql: string;
  params: unknown[];
}

/** findOne 调用记录。 */
interface FindOneCall {
  openid: string;
  appId: string;
}

interface BuildOptions {
  /** system_config.share_reward_bonus 的值（默认 5）。 */
  bonusRaw?: unknown;
  /** 分享方用户是否存在（默认存在）。 */
  fromUserExists?: boolean;
  /** 接收方是否已领过分享奖励（默认未领）。 */
  receiverAlreadyRewarded?: boolean;
  /** 插入 share_records 时抛出的异常（模拟唯一键冲突 / 数据库故障）。 */
  insertError?: Error;
  /** 任意 UPDATE 抛出的异常（模拟事务失败回滚）。 */
  queryError?: Error;
}

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: RECEIVER_ID,
    appId: APP_ID,
    openid: TOKEN_OPENID,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    ...overrides,
  };
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: RECEIVER_ID,
    appId: APP_ID,
    openid: TOKEN_OPENID,
    unionid: null,
    phone: null,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    dailyQuotaDate: '2026-03-01',
    receivedShareRewardAt: null,
    createdAt: new Date('2026-03-01T00:00:00.000Z'),
    updatedAt: new Date('2026-03-01T00:00:00.000Z'),
    ...overrides,
  } as User;
}

function makePayload(overrides: Partial<ShareClaimPayload> = {}): ShareClaimPayload {
  return { shareId: SHARE_ID, fromOpenid: FROM_OPENID, ...overrides };
}

function cloneState(state: FakeState): FakeState {
  return {
    users: new Map([...state.users].map(([id, user]) => [id, { ...user }])),
    shares: new Set(state.shares),
  };
}

/** 唯一键冲突（mysql2 / TypeORM 两种形态）。 */
function duplicateError(messageSuffix = ''): Error {
  return Object.assign(new Error(`Duplicate entry '${APP_ID}-${SHARE_ID}'${messageSuffix}`), {
    errno: 1062,
    code: 'ER_DUP_ENTRY',
  });
}

/** 接收方条件 UPDATE：仅 received_share_reward_at 为空才发奖（R116）。 */
function applyReceiverUpdate(state: FakeState, params: unknown[]): number {
  const [bonus, receivedAt, , id, appId] = params;
  const user = state.users.get(Number(id));
  if (!user || user.appId !== appId) return 0;
  if (user.receivedShareRewardAt !== null) return 0;
  user.dailyQuota += Number(bonus);
  user.receivedShareRewardAt = receivedAt as Date;
  return 1;
}

/** 分享方无条件加额度。 */
function applyFromUpdate(state: FakeState, params: unknown[]): number {
  const [bonus, , id, appId] = params;
  const user = state.users.get(Number(id));
  if (!user || user.appId !== appId) return 0;
  user.dailyQuota += Number(bonus);
  return 1;
}

/** 假 manager：查询/插入都落在事务状态副本上。 */
function createFakeManager(
  state: FakeState,
  queries: QueryRecord[],
  findOneCalls: FindOneCall[],
  insertCalls: Array<Record<string, unknown>>,
  options: BuildOptions,
): EntityManager {
  const manager = {
    findOne: vi.fn(async (entity: unknown, opts: { where: { appId: string; openid: string } }) => {
      if (entity !== User) return null;
      findOneCalls.push({ appId: opts.where.appId, openid: opts.where.openid });
      for (const user of state.users.values()) {
        if (user.appId === opts.where.appId && user.openid === opts.where.openid) return user;
      }
      return null;
    }),
    insert: vi.fn(async (entity: unknown, values: Record<string, unknown>) => {
      if (entity !== ShareRecord) return { identifiers: [] };
      if (options.insertError) throw options.insertError;
      insertCalls.push({ ...values });
      const key = `${values.appId}:${values.shareId}`;
      if (state.shares.has(key)) throw duplicateError();
      state.shares.add(key);
      return { identifiers: [{ id: 1 }] };
    }),
    query: vi.fn(async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      if (options.queryError) throw options.queryError;
      if (/received_share_reward_at IS NULL/i.test(sql)) {
        return { affectedRows: applyReceiverUpdate(state, params) };
      }
      if (/daily_quota = daily_quota \+ \?/i.test(sql)) {
        return { affectedRows: applyFromUpdate(state, params) };
      }
      return { affectedRows: 0 };
    }),
  };
  return manager as unknown as EntityManager;
}

/** 假 DataSource：成功才提交副本，异常则丢弃（回滚语义）。 */
function createFakeDataSource(
  state: FakeState,
  queries: QueryRecord[],
  findOneCalls: FindOneCall[],
  insertCalls: Array<Record<string, unknown>>,
  options: BuildOptions,
): DataSource {
  const dataSource = {
    transaction: async <T>(cb: (manager: EntityManager) => Promise<T>): Promise<T> => {
      const staged = cloneState(state);
      const manager = createFakeManager(staged, queries, findOneCalls, insertCalls, options);
      const result = await cb(manager);
      state.users = staged.users;
      state.shares = staged.shares;
      return result;
    },
  };
  return dataSource as unknown as DataSource;
}

/** 静默 logger（保留间谍）。 */
function silentLogger(): StructuredLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
}

function build(options: BuildOptions = {}) {
  const state: FakeState = { users: new Map(), shares: new Set() };
  state.users.set(
    RECEIVER_ID,
    makeUser({
      id: RECEIVER_ID,
      openid: TOKEN_OPENID,
      receivedShareRewardAt: options.receiverAlreadyRewarded ? new Date('2026-01-01T00:00:00.000Z') : null,
    }),
  );
  if (options.fromUserExists !== false) {
    state.users.set(FROM_ID, makeUser({ id: FROM_ID, openid: FROM_OPENID }));
  }

  const queries: QueryRecord[] = [];
  const findOneCalls: FindOneCall[] = [];
  const insertCalls: Array<Record<string, unknown>> = [];
  const config = {
    getValue: vi.fn(async () => (options.bonusRaw === undefined ? BONUS : options.bonusRaw)),
  };
  const logger = silentLogger();
  const service = new SharesService(
    config as unknown as ConfigService,
    createFakeDataSource(state, queries, findOneCalls, insertCalls, options),
    logger,
  );
  return { service, state, queries, findOneCalls, insertCalls, config, logger };
}

async function capture(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('预期抛出异常，但没有');
}

function callClaim(service: SharesService, payload: ShareClaimPayload = makePayload()) {
  return service.claim(makeAuthUser(), payload);
}

describe('SharesService.claim 首次领取', () => {
  it('分享方与接收方各 +bonus，isNewReceiver=true', async () => {
    const { service, state } = build();

    const result = await callClaim(service);

    expect(result).toEqual({ fromAdded: BONUS, toAdded: BONUS, isNewReceiver: true });
    expect(state.users.get(FROM_ID)?.dailyQuota).toBe(BONUS + 5);
    expect(state.users.get(RECEIVER_ID)?.dailyQuota).toBe(BONUS + 5);
    expect(state.users.get(RECEIVER_ID)?.receivedShareRewardAt).toBeInstanceOf(Date);
    expect(state.shares.size).toBe(1);
  });

  it('share_records 的 to_user_id 恒为 token 用户，from_user_id 为分享方（R114/R120）', async () => {
    const { service, insertCalls } = build();

    await callClaim(service);

    expect(insertCalls[0]).toMatchObject({
      appId: APP_ID,
      shareId: SHARE_ID,
      fromUserId: FROM_ID,
      toUserId: RECEIVER_ID,
    });
  });

  it('接收方只从 token 取：不按 token 用户 id 或 openid 预查用户（R116/R120）', async () => {
    const { service, findOneCalls } = build();

    await callClaim(service);

    // 只应查分享方 openid，绝不先查接收方。
    expect(findOneCalls).toEqual([{ appId: APP_ID, openid: FROM_OPENID }]);
  });

  it('接收方 SQL 带 received_share_reward_at IS NULL 条件（R116）', async () => {
    const { service, queries } = build();

    await callClaim(service);

    const receiverQueries = queries.filter((q) => /received_share_reward_at IS NULL/i.test(q.sql));
    expect(receiverQueries).toHaveLength(1);
    expect(receiverQueries[0].sql).toContain('daily_quota = daily_quota + ?');
  });

  it('bonus 从 system_config 读取（7）', async () => {
    const { service, state } = build({ bonusRaw: 7 });

    const result = await callClaim(service);

    expect(result).toEqual({ fromAdded: 7, toAdded: 7, isNewReceiver: true });
    expect(state.users.get(FROM_ID)?.dailyQuota).toBe(12);
    expect(state.users.get(RECEIVER_ID)?.dailyQuota).toBe(12);
  });

  it.each([null, undefined, 'abc', 0, -2, 3.5, ''])('bonus 非法（%s）→ 兜底 5 并告警（R118）', async (raw) => {
    const options: BuildOptions = { bonusRaw: raw === undefined ? NaN : raw };
    const { service, logger } = build(options);

    const result = await callClaim(service);

    expect(result.fromAdded).toBe(5);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('prompt 截断到 40 字后落库（R120）', async () => {
    const { service, insertCalls } = build();

    await callClaim(service, makePayload({ prompt: 'x'.repeat(60) }));

    expect(insertCalls[0].prompt).toBe('x'.repeat(40));
  });

  it('voiceUri / voiceId 空串存 null，合法 voiceId 原样落库（R119/R120）', async () => {
    const { service, insertCalls } = build();
    const voiceId = 'a'.repeat(32);

    await callClaim(service, makePayload({ voiceUri: '', voiceId }));
    await callClaim(service, makePayload({ shareId: `${SHARE_ID}2`, voiceUri: '', voiceId: '' }));

    expect(insertCalls[0]).toMatchObject({ voiceUri: null, voiceId });
    expect(insertCalls[1]).toMatchObject({ voiceUri: null, voiceId: null });
  });
});

describe('SharesService.claim 防重放与只发一次', () => {
  it('同一 shareId 第二次 → 409 已领取，双方额度不再增加', async () => {
    const { service, state } = build();
    await callClaim(service);

    const error = await capture(() => callClaim(service));

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getStatus()).toBe(409);
    expect((error as ConflictException).getResponse()).toMatchObject({ code: -4, error: '已领取' });
    expect(state.users.get(FROM_ID)?.dailyQuota).toBe(BONUS + 5);
    expect(state.users.get(RECEIVER_ID)?.dailyQuota).toBe(BONUS + 5);
    expect(state.shares.size).toBe(1);
  });

  it('TypeORM 包装后的唯一键冲突（driverError.errno=1062）同样 → 409', async () => {
    const wrapped = Object.assign(new Error('query failed'), {
      driverError: { errno: 1062, code: 'ER_DUP_ENTRY', message: 'Duplicate entry' },
    });
    const { service } = build({ insertError: wrapped });

    const error = await capture(() => callClaim(service));

    expect(error).toBeInstanceOf(ConflictException);
  });

  it('接收方已领过分享奖励 → toAdded=0 / isNewReceiver=false，分享方照发（R117）', async () => {
    const { service, state } = build({ receiverAlreadyRewarded: true });

    const result = await callClaim(service);

    expect(result).toEqual({ fromAdded: BONUS, toAdded: 0, isNewReceiver: false });
    expect(state.users.get(RECEIVER_ID)?.dailyQuota).toBe(5);
    expect(state.users.get(FROM_ID)?.dailyQuota).toBe(BONUS + 5);
    expect(state.shares.size).toBe(1);
  });

  it('分享方用户不存在 → fromAdded=0（只告警），接收方照发（R117）', async () => {
    const { service, state, logger, insertCalls } = build({ fromUserExists: false });

    const result = await callClaim(service);

    expect(result).toEqual({ fromAdded: 0, toAdded: BONUS, isNewReceiver: true });
    expect(state.users.get(RECEIVER_ID)?.dailyQuota).toBe(BONUS + 5);
    expect(insertCalls[0].fromUserId).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('非唯一键异常原样抛出，不误判为已领取', async () => {
    const { service } = build({ insertError: new Error('db down') });

    const error = await capture(() => callClaim(service));

    expect(error).not.toBeInstanceOf(ConflictException);
    expect((error as Error).message).toBe('db down');
  });

  it('事务内失败 → 记录、双方额度、received_share_reward_at 全部回滚', async () => {
    const { service, state } = build({ queryError: new Error('db down') });

    await capture(() => callClaim(service));

    expect(state.shares.size).toBe(0);
    expect(state.users.get(FROM_ID)?.dailyQuota).toBe(5);
    expect(state.users.get(RECEIVER_ID)?.dailyQuota).toBe(5);
    expect(state.users.get(RECEIVER_ID)?.receivedShareRewardAt).toBeNull();
  });
});

describe('SharesService.claim 入参校验', () => {
  it.each(['short', 'a'.repeat(65), 'bad share id !!!'])(
    'shareId 非法（%s）→ 400 shareId 格式错误（R113）',
    async (shareId) => {
      const { service, state } = build();

      const error = await capture(() => callClaim(service, makePayload({ shareId })));

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: -1,
        error: 'shareId 格式错误',
      });
      expect(state.shares.size).toBe(0);
    },
  );

  it('fromOpenid 非法 → 400 openid 格式错误（R114）', async () => {
    const { service } = build();

    const error = await capture(() => callClaim(service, makePayload({ fromOpenid: 'short' })));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: 'openid 格式错误',
    });
  });

  it('voiceId 非 32 位 hex → 400 voiceId 格式错误（R119）', async () => {
    const { service, state } = build();

    const error = await capture(() => callClaim(service, makePayload({ voiceId: 'not-hex' })));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: 'voiceId 格式错误',
    });
    expect(state.shares.size).toBe(0);
  });
});
