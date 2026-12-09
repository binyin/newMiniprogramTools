import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ApiResponse,
  cleanupTestData,
  closeE2eApp,
  createE2eApp,
  type E2eContext,
} from './e2e-harness.js';

/** 本次运行的唯一标记，保证重复执行不撞库。 */
const RUN_ID = Date.now().toString();

/** 主测试用户 openid（登录后由全端点冒烟复用）。 */
const OPENID_MAIN = `o_e2e_${RUN_ID}_auth_main`;

/** 测试 code → openid 固定映射，绝不访问真实微信接口。 */
const OPENID_BY_CODE = new Map<string, string>([['code-auth-main', OPENID_MAIN]]);

let ctx: E2eContext;

beforeAll(async () => {
  ctx = await createE2eApp((code) => OPENID_BY_CODE.get(code) ?? `${OPENID_MAIN}_${code}`);
});

afterAll(async () => {
  await cleanupTestData(ctx);
  await closeE2eApp(ctx);
});

describe('认证集成', () => {
  it('缺少 X-App-Id 登录返回 400', async () => {
    const response = await ctx.request('POST', '/auth/login', {
      appId: null,
      body: { code: 'code-auth-main' },
    });
    expect(response.status).toBe(400);
    expect(response.body?.code).toBe(-1);
    expect(typeof response.body?.error).toBe('string');
  });

  it('登录成功返回完整会话字段且不泄露 session_key', async () => {
    const login = await loginMainUser();
    expect(login.status).toBe(200);
    expect(login.body?.code).toBe(0);
    for (const field of ['token', 'expires', 'expires_timestamp', 'openid', 'isNewUser']) {
      expect(login.body).toHaveProperty(field);
    }
    expect(login.body?.openid).toBe(OPENID_MAIN);
    expect(login.body?.isNewUser).toBe(true);
    expect(typeof login.body?.token).toBe('string');
    expect(typeof login.body?.expires).toBe('string');
    expect(typeof login.body?.expires_timestamp).toBe('number');
    assertNoSessionKey([login.text]);
  });

  it('持 token 依次走通全部端点', async () => {
    const token = await freshToken();
    const responses: ApiResponse[] = [];

    responses.push(await ctx.request('GET', '/config?key=custom_role_limit', { token }));
    responses.push(await ctx.request('GET', '/users/me', { token }));
    responses.push(
      await ctx.request('POST', '/quota/consume', {
        token,
        body: { storyId: 'e2e-auth-smoke', prompt: '认证冒烟' },
      }),
    );
    responses.push(
      await ctx.request('POST', '/keys/llm', {
        token,
        body: { provider: 'deepseek' },
      }),
    );
    responses.push(await ctx.request('POST', '/keys/asr/baidu', { token, body: {} }));
    responses.push(await ctx.request('POST', '/logs', { token, body: buildLogPayload() }));
    responses.push(await ctx.request('GET', '/voices', { token }));
    responses.push(await ctx.request('GET', '/voices/consent', { token }));
    responses.push(
      await ctx.request('GET', `/admin/stats?appId=${ctx.appId}`, {
        appId: null,
        adminToken: ctx.adminToken,
      }),
    );

    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.body?.code).toBe(0);
    }
    assertNoSessionKey(responses.map((response) => response.text));
  });

  it('受保护端点不带 token 返回 401', async () => {
    const response = await ctx.request('GET', '/users/me');
    expect(response.status).toBe(401);
    expect(response.body?.code).toBe(-2);
  });
});

/** 执行登录并返回响应。 */
function loginMainUser(): Promise<ApiResponse> {
  return ctx.request('POST', '/auth/login', {
    body: { code: 'code-auth-main' },
  });
}

/** 登录并返回 token；本用例只关心凭证。 */
async function freshToken(): Promise<string> {
  const login = await loginMainUser();
  expect(login.status).toBe(200);
  const token = login.body?.token;
  expect(typeof token).toBe('string');
  return token as string;
}

/** 构造一条合法客户端日志。 */
function buildLogPayload(): Record<string, unknown> {
  return {
    logs: [
      {
        level: 'INFO',
        module: 'e2e-smoke',
        action: 'auth-smoke',
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

/** 断言任何响应文本里都不出现 session_key / sessionKey。 */
function assertNoSessionKey(texts: string[]): void {
  for (const text of texts) {
    expect(text).not.toContain('session_key');
    expect(text).not.toContain('sessionKey');
  }
}
