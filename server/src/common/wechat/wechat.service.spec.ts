import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/app.config.js';
import { WechatApiError, WechatService } from './wechat.service.js';

/** 测试用微信接口基址（真实实现只读 AppConfig.wechatApiBase）。 */
const API_BASE = 'https://api.weixin.qq.com';

/** 构造只依赖 wechatApiBase 的 WechatService。 */
function createService(): WechatService {
  return new WechatService({ wechatApiBase: API_BASE } as AppConfig);
}

/** 打桩 fetch 返回固定 JSON，模拟微信接口响应。 */
function stubFetch(payload: unknown): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async () => ({ ok: true, status: 200, json: async () => payload }));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('微信 jscode2session 成功响应', () => {
  it('返回 openid，且绝不返回 session_key', async () => {
    const fetchMock = stubFetch({ openid: 'o_x', session_key: 'sk', unionid: 'u_x' });
    const service = createService();

    const result = await service.code2Session('wx_app', 'secret', 'code-1');

    expect(result).toEqual({ openid: 'o_x', unionid: 'u_x' });
    expect(result).not.toHaveProperty('session_key');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchMock.mock.calls[0][0]);
    expect(requestedUrl).toContain('/sns/jscode2session');
    expect(requestedUrl).toContain('js_code=code-1');
  });

  it('响应没有 unionid 时只返回 openid', async () => {
    stubFetch({ openid: 'o_x', session_key: 'sk' });
    const service = createService();

    const result = await service.code2Session('wx_app', 'secret', 'code-1');

    expect(result).toEqual({ openid: 'o_x' });
    expect(result).not.toHaveProperty('session_key');
  });
});

describe('微信 jscode2session 错误码映射', () => {
  it('40029 → CODE_INVALID，errcode 原样保留', async () => {
    stubFetch({ errcode: 40029, errmsg: 'invalid code' });
    const service = createService();

    await expect(service.code2Session('wx_app', 'secret', 'bad')).rejects.toMatchObject({
      kind: 'CODE_INVALID',
      errcode: 40029,
    });
  });

  it('45011 → RATE_LIMITED', async () => {
    stubFetch({ errcode: 45011, errmsg: 'frequency limit' });
    const service = createService();

    await expect(service.code2Session('wx_app', 'secret', 'code')).rejects.toMatchObject({
      kind: 'RATE_LIMITED',
      errcode: 45011,
    });
  });

  it('40226 → RISK_BLOCKED', async () => {
    stubFetch({ errcode: 40226, errmsg: 'risky user' });
    const service = createService();

    await expect(service.code2Session('wx_app', 'secret', 'code')).rejects.toMatchObject({
      kind: 'RISK_BLOCKED',
      errcode: 40226,
    });
  });

  it('-1 → SYSTEM_BUSY', async () => {
    stubFetch({ errcode: -1, errmsg: 'system busy' });
    const service = createService();

    await expect(service.code2Session('wx_app', 'secret', 'code')).rejects.toMatchObject({
      kind: 'SYSTEM_BUSY',
      errcode: -1,
    });
  });

  it('未知 errcode → UNKNOWN，但 errcode 原样保留', async () => {
    stubFetch({ errcode: 99999, errmsg: 'weird' });
    const service = createService();

    const error = await service
      .code2Session('wx_app', 'secret', 'code')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WechatApiError);
    expect(error).toMatchObject({ kind: 'UNKNOWN', errcode: 99999 });
  });
});

describe('微信 jscode2session 传输异常', () => {
  it('fetch 网络错误 → SYSTEM_BUSY(-1)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const service = createService();

    await expect(service.code2Session('wx_app', 'secret', 'code')).rejects.toMatchObject({
      kind: 'SYSTEM_BUSY',
      errcode: -1,
    });
  });
});
