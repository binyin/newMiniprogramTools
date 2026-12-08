/**
 * §4.5 统一错误信封。
 *
 * 契约：扁平结构 `{code, ...业务字段}`，禁止 `data` 包裹层；
 * 失败原因统一放 `error` 字段（与现有云函数返回一致）。
 */

/** 错误响应体。 */
export interface ApiErrorBody {
  /** 业务错误码，见 ApiErrorCode。 */
  code: number;
  /** 失败原因（中文，面向用户可读）。 */
  error: string;
  /** 限流时必带：建议的重试等待秒数。 */
  retry_after?: number;
}

/** 错误 code 语义（§4.5 表格，客户端 `res.code` 判定依赖这些值）。 */
export const ApiErrorCode = {
  /** 参数错误 / 业务拒绝 / 服务端异常 */
  PARAM_ERROR: -1,
  /** token 失效或过期 */
  TOKEN_INVALID: -2,
  /** 资源不存在 */
  NOT_FOUND: -3,
  /** 冲突 / 重复 */
  CONFLICT: -4,
  /** 限流 */
  RATE_LIMITED: 429,
} as const;

/** HTTP 状态 → 业务错误码；未列出的状态一律按参数错处理。 */
const CODE_BY_STATUS: Record<number, number> = {
  400: ApiErrorCode.PARAM_ERROR,
  401: ApiErrorCode.TOKEN_INVALID,
  404: ApiErrorCode.NOT_FOUND,
  409: ApiErrorCode.CONFLICT,
  429: ApiErrorCode.RATE_LIMITED,
};

/** 按 HTTP 状态取业务错误码。 */
export function codeForStatus(status: number): number {
  return CODE_BY_STATUS[status] ?? ApiErrorCode.PARAM_ERROR;
}

/** 构造错误信封；`retryAfter` 仅限流场景需要。 */
export function buildApiError(code: number, error: string, retryAfter?: number): ApiErrorBody {
  const body: ApiErrorBody = { code, error };
  if (retryAfter !== undefined) body.retry_after = retryAfter;
  return body;
}
