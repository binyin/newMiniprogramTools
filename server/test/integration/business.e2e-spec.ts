import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupTestData,
  closeE2eApp,
  createE2eApp,
  type E2eContext,
  TEST_LOG_MODULE,
} from './e2e-harness.js';

/** 本次运行的唯一标记，保证重复执行不撞库。 */
const RUN_ID = Date.now().toString();

/** 业务冒烟用户 openid。 */
const OPENID = `o_e2e_${RUN_ID}_business`;

/** 测试 code → openid 固定映射。 */
const OPENID_BY_CODE = new Map<string, string>([['code-business', OPENID]]);

let ctx: E2eContext;
let token: string;

beforeAll(async () => {
  ctx = await createE2eApp((code) => OPENID_BY_CODE.get(code) ?? OPENID);
  token = await login();
});

afterAll(async () => {
  await cleanupTestData(ctx);
  await closeE2eApp(ctx);
});

describe('业务端点冒烟', () => {
  it('GET /config 单键返回标量，多键返回对象', async () => {
    const scalar = await ctx.request('GET', '/config?key=custom_role_limit', {
      token,
    });
    expect(scalar.status).toBe(200);
    expect(scalar.body?.code).toBe(0);
    expect(scalar.body?.config).toBe(5);

    const multi = await ctx.request('GET', '/config?keys=llm_base_url,llm_model', { token });
    expect(multi.status).toBe(200);
    expect(multi.body?.code).toBe(0);
    expect(multi.body?.config).toEqual({
      llm_base_url: 'https://api.deepseek.com',
      llm_model: 'deepseek-chat',
    });
  });

  it('GET /users/me 返回会员与额度，扣减后剩余减少', async () => {
    const before = await ctx.request('GET', '/users/me', { token });
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      code: 0,
      allowed: true,
      membership_type: 0,
      expire_date: null,
      daily_quota: 5,
      remaining_quota: 5,
    });

    const consume = await ctx.request('POST', '/quota/consume', {
      token,
      body: { storyId: 'e2e-business', prompt: '业务冒烟' },
    });
    expect(consume.status).toBe(200);
    expect(consume.body).toMatchObject({
      code: 0,
      remaining_quota: 4,
      membership_type: 0,
      daily_quota: 5,
    });

    const after = await ctx.request('GET', '/users/me', { token });
    expect(after.status).toBe(200);
    expect(after.body?.remaining_quota).toBe(4);
  });

  it('POST /keys 下发 LLM 与百度 ASR 密文', async () => {
    const llm = await ctx.request('POST', '/keys/llm', {
      token,
      body: { provider: 'deepseek' },
    });
    expect(llm.status).toBe(200);
    expect(llm.body?.code).toBe(0);
    const encryptedKey = llm.body?.encryptedKey;
    const iv = llm.body?.iv;
    const keyPrefix = llm.body?.keyPrefix;
    expect(typeof encryptedKey).toBe('string');
    expect(String(encryptedKey).length).toBeGreaterThan(0);
    expect(typeof iv).toBe('string');
    expect(typeof keyPrefix).toBe('string');
    expect(String(keyPrefix).length).toBe(6);

    const asr = await ctx.request('POST', '/keys/asr/baidu', {
      token,
      body: {},
    });
    expect(asr.status).toBe(200);
    expect(asr.body?.code).toBe(0);
    const asrEncrypted = asr.body?.encrypted;
    const asrIv = asr.body?.iv;
    const asrAppId = asr.body?.appid;
    expect(typeof asrEncrypted).toBe('string');
    expect(typeof asrIv).toBe('string');
    expect(typeof asrAppId).toBe('string');
    expect(String(asrAppId).length).toBeGreaterThan(0);
  });

  it('POST /logs 公开端点无 token 也 200 且按匿名落库', async () => {
    const response = await ctx.request('POST', '/logs', {
      body: {
        logs: [
          {
            level: 'WARN',
            module: TEST_LOG_MODULE,
            action: 'public-smoke',
            timestamp: new Date().toISOString(),
            context: { case: 'anonymous' },
          },
        ],
      },
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ code: 0, count: 1 });

    const rows = await ctx.dataSource.query(
      'SELECT openid FROM client_logs WHERE app_id = ? AND module = ? ORDER BY id DESC LIMIT 1',
      [ctx.appId, TEST_LOG_MODULE],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].openid).toBeNull();
  });

  it('GET /voices 与 /voices/consent 返回新用户默认状态', async () => {
    const list = await ctx.request('GET', '/voices', { token });
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ code: 0, voices: [], current: 0, limit: 5 });

    const consent = await ctx.request('GET', '/voices/consent', { token });
    expect(consent.status).toBe(200);
    expect(consent.body).toEqual({ code: 0, hasConsent: false });
  });

  it('管理端只带 X-Admin-Token 即可访问 /admin/stats', async () => {
    const stats = await ctx.request('GET', `/admin/stats?appId=${ctx.appId}`, {
      appId: null,
      adminToken: ctx.adminToken,
    });
    expect(stats.status).toBe(200);
    expect(stats.body?.code).toBe(0);
    expect(typeof stats.body?.users).toBe('number');
    expect(stats.body?.users as number).toBeGreaterThanOrEqual(1);
    for (const field of ['members', 'codes', 'unusedCodes']) {
      expect(typeof stats.body?.[field]).toBe('number');
    }

    const denied = await ctx.request('GET', `/admin/stats?appId=${ctx.appId}`, {
      appId: null,
    });
    expect(denied.status).toBe(403);
    expect(denied.body?.code).toBe(-1);
  });

  it('TTS 未登录返回 401，不触达真实外网', async () => {
    const response = await ctx.request('POST', '/tts/edge', {
      body: { text: '不应真正合成' },
    });
    expect(response.status).toBe(401);
    expect(response.body?.code).toBe(-2);
  });

  it('所有响应均不含 session_key', async () => {
    const responses = await Promise.all([
      ctx.request('GET', '/users/me', { token }),
      ctx.request('GET', '/voices', { token }),
    ]);
    for (const response of responses) {
      expect(response.text).not.toContain('session_key');
      expect(response.text).not.toContain('sessionKey');
    }
  });
});

/** 登录并返回 token。 */
async function login(): Promise<string> {
  const response = await ctx.request('POST', '/auth/login', {
    body: { code: 'code-business' },
  });
  expect(response.status).toBe(200);
  expect(response.body?.openid).toBe(OPENID);
  const token = response.body?.token;
  expect(typeof token).toBe('string');
  return token as string;
}
