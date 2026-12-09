import { BadRequestException, HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import type { AuthService } from '../auth/auth.service.js';
import { LogsController } from './logs.controller.js';
import type { LogEntryInput, LogsService } from './logs.service.js';

const APP_ID = 'wx_test_app';
const TOKEN = 'token_abc';
const TOKEN_OPENID = 'o_token_openid_0000000001';
const BODY_OPENID = 'o_body_attacker_openid_01';
const IP = '1.2.3.4';

const USER: AuthUser = {
  id: 1,
  appId: APP_ID,
  openid: TOKEN_OPENID,
  membershipType: 0,
  membershipExpireDate: null,
  dailyQuota: 5,
};

function makeLog(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    level: 'INFO',
    module: 'player',
    action: 'play',
    timestamp: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

function fakeRequest() {
  return { ip: IP, socket: { remoteAddress: IP } };
}

interface BuildOptions {
  resolveUser?: AuthUser | null;
  resolveError?: Error;
  ipAllowed?: boolean;
  openidAllowed?: boolean;
  retryAfter?: number;
  appendError?: Error;
}

/** 假依赖：限流按 id 前缀区分 IP / openid 两层。 */
function build(options: BuildOptions = {}) {
  const append = options.appendError
    ? vi.fn().mockRejectedValue(options.appendError)
    : vi.fn().mockResolvedValue(1);
  const resolveSession = options.resolveError
    ? vi.fn().mockRejectedValue(options.resolveError)
    : vi.fn().mockResolvedValue(options.resolveUser === undefined ? USER : options.resolveUser);
  const check = vi.fn(async (opts: { id: string }) => {
    const allowed = opts.id.startsWith('openid:')
      ? (options.openidAllowed ?? true)
      : (options.ipAllowed ?? true);
    return { allowed, retryAfter: options.retryAfter ?? 0, remaining: allowed ? 1 : 0 };
  });
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
  const controller = new LogsController(
    { append } as unknown as LogsService,
    { resolveSession } as unknown as AuthService,
    { check } as unknown as RateLimitService,
    logger,
  );
  return { controller, append, resolveSession, check, logger };
}

function callUpload(
  controller: LogsController,
  overrides: {
    appId?: string | undefined;
    authorization?: string | undefined;
    body?: unknown;
  } = {},
) {
  return controller.upload(
    'appId' in overrides ? overrides.appId : APP_ID,
    'authorization' in overrides ? overrides.authorization : `Bearer ${TOKEN}`,
    fakeRequest(),
    'body' in overrides ? overrides.body : { logs: [makeLog()] },
  );
}

async function capture(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('预期抛出异常，但没有');
}

describe('LogsController.upload X-App-Id', () => {
  it('缺 X-App-Id → 400 缺少 X-App-Id，不限流也不写库', async () => {
    const { controller, check, append } = build();

    const error = await capture(() => callUpload(controller, { appId: undefined }));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '缺少 X-App-Id',
    });
    expect(check).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('空白 X-App-Id → 400', async () => {
    const { controller } = build();

    const error = await capture(() => callUpload(controller, { appId: '   ' }));

    expect(error).toBeInstanceOf(BadRequestException);
  });
});

describe('LogsController.upload 可选鉴权', () => {
  it('有效 token → openid 来自 token，传给 service', async () => {
    const { controller, resolveSession, append } = build();

    const result = await callUpload(controller);

    expect(result).toEqual({ code: 0, count: 1 });
    expect(resolveSession).toHaveBeenCalledWith(APP_ID, TOKEN);
    expect(append).toHaveBeenCalledWith(APP_ID, TOKEN_OPENID, [makeLog()]);
  });

  it('无效 token（resolve 返回 null）→ 按匿名收，openid=null 且不报错', async () => {
    const { controller, append } = build({ resolveUser: null });

    const result = await callUpload(controller);

    expect(result).toEqual({ code: 0, count: 1 });
    expect(append).toHaveBeenCalledWith(APP_ID, null, [makeLog()]);
  });

  it('没带 Authorization → 按匿名收', async () => {
    const { controller, resolveSession, append } = build();

    const result = await callUpload(controller, { authorization: undefined });

    expect(result).toEqual({ code: 0, count: 1 });
    expect(resolveSession).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledWith(APP_ID, null, [makeLog()]);
  });

  it('非 Bearer 形式的 Authorization → 不解析 token，按匿名收', async () => {
    const { controller, resolveSession } = build();

    await callUpload(controller, { authorization: `Basic ${TOKEN}` });

    expect(resolveSession).not.toHaveBeenCalled();
  });

  it('resolveSession 抛错 → 按匿名收，只记 debug 日志', async () => {
    const { controller, append, logger } = build({ resolveError: new Error('redis down') });

    const result = await callUpload(controller);

    expect(result).toEqual({ code: 0, count: 1 });
    expect(append).toHaveBeenCalledWith(APP_ID, null, [makeLog()]);
    expect(logger.debug).toHaveBeenCalled();
  });

  it('body 里客户端自报的 openid 被忽略，仍用 token 用户', async () => {
    const { controller, append } = build();

    await callUpload(controller, {
      body: { logs: [makeLog({ openid: BODY_OPENID })] },
    });

    const passedOpenid = append.mock.calls[0][1];
    expect(passedOpenid).toBe(TOKEN_OPENID);
    expect(passedOpenid).not.toBe(BODY_OPENID);
  });
});

describe('LogsController.upload body 归一化（R130）', () => {
  it.each([
    ['数组', [makeLog(), makeLog({ action: 'pause' })]],
    ['{logs:[...]}', { logs: [makeLog(), makeLog({ action: 'pause' })] }],
    ['单个对象', makeLog()],
  ])('%s 都归一化成数组交给 service', async (_label, body) => {
    const { controller, append } = build();

    await callUpload(controller, { body });

    const entries = append.mock.calls[0][2] as LogEntryInput[];
    expect(Array.isArray(entries)).toBe(true);
    expect(entries).toHaveLength(Array.isArray(body) ? 2 : body && 'logs' in body ? 2 : 1);
  });

  it('缺省 / null body → 传空数组（由 service 返回 400 语义）', async () => {
    const { controller, append } = build();

    await callUpload(controller, { body: null });

    expect(append).toHaveBeenCalledWith(APP_ID, TOKEN_OPENID, []);
  });
});

describe('LogsController.upload 限流（R131）', () => {
  it('先 IP 300/60s，再 openid 100/60s，scope=logs/upload 且不传 lockSeconds', async () => {
    const { controller, check } = build();

    await callUpload(controller);

    expect(check).toHaveBeenCalledTimes(2);
    const [ipOpts, openidOpts] = check.mock.calls.map((call) => call[0]);
    expect(ipOpts).toMatchObject({
      appId: APP_ID,
      scope: 'logs/upload',
      id: `ip:${IP}`,
      limit: 300,
      windowSeconds: 60,
    });
    expect(ipOpts).not.toHaveProperty('lockSeconds');
    expect(openidOpts).toMatchObject({
      appId: APP_ID,
      scope: 'logs/upload',
      id: `openid:${TOKEN_OPENID}`,
      limit: 100,
      windowSeconds: 60,
    });
    expect(openidOpts).not.toHaveProperty('lockSeconds');
  });

  it('匿名请求只做 IP 限流，不做 openid 限流', async () => {
    const { controller, check } = build();

    await callUpload(controller, { authorization: undefined });

    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0][0].id).toBe(`ip:${IP}`);
  });

  it('IP 超限 → 429，body code=429 / retry_after，且不写库', async () => {
    const { controller, append, check } = build({ ipAllowed: false, retryAfter: 42 });

    const error = await capture(() => callUpload(controller));

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 429,
      error: '请求过于频繁，请稍后再试',
      retry_after: 42,
    });
    expect(append).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('openid 超限 → 429（IP 已放行），不写库', async () => {
    const { controller, append } = build({ openidAllowed: false, retryAfter: 9 });

    const error = await capture(() => callUpload(controller));

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 429,
      retry_after: 9,
    });
    expect(append).not.toHaveBeenCalled();
  });

  it('retryAfter 为 0 时兜底 30', async () => {
    const { controller } = build({ ipAllowed: false, retryAfter: 0 });

    const error = (await capture(() => callUpload(controller))) as HttpException;

    expect((error.getResponse() as { retry_after?: number }).retry_after).toBe(30);
  });
});
