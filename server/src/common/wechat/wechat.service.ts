import { Injectable } from '@nestjs/common';
import { AppConfig } from '../config/app.config.js';

/** 微信接口错误分类：状态码映射由全局异常过滤器负责。 */
export type WechatErrorKind =
  | 'CODE_INVALID'
  | 'RATE_LIMITED'
  | 'RISK_BLOCKED'
  | 'SYSTEM_BUSY'
  | 'UNKNOWN';

/** 微信 jscode2session 业务错误；`errcode` 保留微信原始值便于排查。 */
export class WechatApiError extends Error {
  constructor(
    readonly kind: WechatErrorKind,
    readonly errcode: number,
    readonly errmsg: string,
  ) {
    super(`微信接口错误 ${errcode}: ${errmsg}`);
    this.name = 'WechatApiError';
  }
}

/** 微信错误码 → 分类（spec §7：-1 / 40029 / 40226 / 45011）。 */
const WECHAT_ERROR_KINDS: Record<number, WechatErrorKind> = {
  [-1]: 'SYSTEM_BUSY',
  40029: 'CODE_INVALID',
  40226: 'RISK_BLOCKED',
  45011: 'RATE_LIMITED',
};

/** 微信接口超时（毫秒）：上游卡死时不能拖住登录请求。 */
const WECHAT_TIMEOUT_MS = 5000;

/** jscode2session 响应里业务侧需要的字段；`session_key` 一律丢弃。 */
export interface WechatSession {
  openid: string;
  unionid?: string;
}

/**
 * 微信小程序登录凭证换取 openid。
 *
 * `session_key` 属敏感数据：本服务只校验响应中存在 openid，
 * 绝不返回、绝不落库、绝不写日志。
 */
@Injectable()
export class WechatService {
  constructor(private readonly config: AppConfig) {}

  async code2Session(appId: string, appSecret: string, code: string): Promise<WechatSession> {
    const url = this.buildSessionUrl(appId, appSecret, code);
    const payload = await this.requestSession(url);
    return this.parseSession(payload);
  }

  /** 拼装 jscode2session 请求地址（参数全部走 searchParams，避免手工编码）。 */
  private buildSessionUrl(appId: string, appSecret: string, code: string): URL {
    const url = new URL(`${this.config.wechatApiBase}/sns/jscode2session`);
    url.searchParams.set('appid', appId);
    url.searchParams.set('secret', appSecret);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');
    return url;
  }

  /** 发起请求：网络错误、非 2xx、非法 JSON 一律归为微信服务繁忙。 */
  private async requestSession(url: URL): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(WECHAT_TIMEOUT_MS) });
    } catch {
      throw new WechatApiError('SYSTEM_BUSY', -1, 'network error');
    }
    if (!response.ok) {
      throw new WechatApiError('SYSTEM_BUSY', -1, `http ${response.status}`);
    }
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      throw new WechatApiError('SYSTEM_BUSY', -1, 'invalid json');
    }
  }

  /** 解析响应：errcode 非 0 抛分类错误，成功时只取 openid/unionid。 */
  private parseSession(payload: Record<string, unknown>): WechatSession {
    const errcode = typeof payload.errcode === 'number' ? payload.errcode : 0;
    if (errcode !== 0) {
      const errmsg = typeof payload.errmsg === 'string' ? payload.errmsg : '';
      throw new WechatApiError(this.kindOf(errcode), errcode, errmsg);
    }
    const openid = payload.openid;
    if (typeof openid !== 'string' || openid.length === 0) {
      throw new WechatApiError('UNKNOWN', -1, 'missing openid');
    }
    const unionid = typeof payload.unionid === 'string' ? payload.unionid : undefined;
    return unionid ? { openid, unionid } : { openid };
  }

  private kindOf(errcode: number): WechatErrorKind {
    return WECHAT_ERROR_KINDS[errcode] ?? 'UNKNOWN';
  }
}
