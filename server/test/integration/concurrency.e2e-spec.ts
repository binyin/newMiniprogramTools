import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getBusinessDate } from '../../src/common/time/business-day.js';
import { cleanupTestData, closeE2eApp, createE2eApp, type E2eContext } from './e2e-harness.js';

/** 本次运行的唯一标记。 */
const RUN_ID = Date.now().toString();

/** 并发测试用户 openid（独立用户，避免与其它用例共享额度）。 */
const OPENID = `o_e2e_${RUN_ID}_concurrency`;

/** 测试 code → openid 固定映射。 */
const OPENID_BY_CODE = new Map<string, string>([['code-concurrency', OPENID]]);

/** 并发请求数。 */
const CONCURRENT_REQUESTS = 20;

/** 预置额度：恰好够 5 次扣减。 */
const INITIAL_QUOTA = 5;

/** 额度用尽文案（与客户端契约一致）。 */
const QUOTA_EXHAUSTED_MESSAGE = '今日额度已用完';

let ctx: E2eContext;
let token: string;
let userId: number;

beforeAll(async () => {
  ctx = await createE2eApp((code) => OPENID_BY_CODE.get(code) ?? OPENID);
  token = await login();
  userId = await findUserId();
  await prepareQuota();
});

afterAll(async () => {
  await cleanupTestData(ctx);
  await closeE2eApp(ctx);
});

describe('额度并发不超扣', () => {
  it('20 并发只成功 5 次，额度归零且不为负', async () => {
    const results = await Promise.all(
      Array.from({ length: CONCURRENT_REQUESTS }, (_item, index) =>
        ctx.request('POST', '/quota/consume', {
          token,
          body: { storyId: `e2e-concurrent-${index}`, prompt: `并发 ${index}` },
        }),
      ),
    );

    const successes = results.filter((response) => response.status === 200);
    const exhausted = results.filter((response) => response.status === 403);

    expect(successes).toHaveLength(INITIAL_QUOTA);
    expect(exhausted).toHaveLength(CONCURRENT_REQUESTS - INITIAL_QUOTA);
    for (const response of successes) {
      expect(response.body?.code).toBe(0);
      expect(typeof response.body?.remaining_quota).toBe('number');
      expect(response.body?.remaining_quota as number).toBeGreaterThanOrEqual(0);
    }
    for (const response of exhausted) {
      expect(response.body?.code).toBe(-1);
      expect(response.body?.error).toBe(QUOTA_EXHAUSTED_MESSAGE);
    }

    await expectFinalState();
  });
});

/** 登录并返回 token。 */
async function login(): Promise<string> {
  const response = await ctx.request('POST', '/auth/login', {
    body: { code: 'code-concurrency' },
  });
  expect(response.status).toBe(200);
  expect(response.body?.openid).toBe(OPENID);
  const value = response.body?.token;
  expect(typeof value).toBe('string');
  return value as string;
}

/** 取测试用户主键。 */
async function findUserId(): Promise<number> {
  const rows = await ctx.dataSource.query('SELECT id FROM users WHERE app_id = ? AND openid = ?', [
    ctx.appId,
    OPENID,
  ]);
  expect(rows).toHaveLength(1);
  return Number(rows[0].id);
}

/** 把额度重置为 5 且业务日置今天，并清空当日审计行。 */
async function prepareQuota(): Promise<void> {
  const today = getBusinessDate();
  await ctx.dataSource.query('DELETE FROM daily_usage WHERE app_id = ? AND user_id = ?', [
    ctx.appId,
    userId,
  ]);
  await ctx.dataSource.query(
    'UPDATE users SET daily_quota = ?, daily_quota_date = ? WHERE id = ? AND app_id = ?',
    [INITIAL_QUOTA, today, userId, ctx.appId],
  );
}

/** 断言落库结果：额度为 0 且不为负，审计计数为 5。 */
async function expectFinalState(): Promise<void> {
  const users = await ctx.dataSource.query(
    'SELECT daily_quota FROM users WHERE id = ? AND app_id = ?',
    [userId, ctx.appId],
  );
  expect(users).toHaveLength(1);
  expect(Number(users[0].daily_quota)).toBe(0);
  expect(Number(users[0].daily_quota)).toBeGreaterThanOrEqual(0);

  const usage = await ctx.dataSource.query(
    'SELECT story_count FROM daily_usage WHERE app_id = ? AND user_id = ? AND usage_date = ?',
    [ctx.appId, userId, getBusinessDate()],
  );
  expect(usage).toHaveLength(1);
  expect(Number(usage[0].story_count)).toBe(INITIAL_QUOTA);
}
