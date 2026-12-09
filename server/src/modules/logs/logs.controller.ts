import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { Public } from '../../common/decorators/public.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { LogsService, type LogEntryInput } from './logs.service.js';

/** 限流场景（spec §4.6）。 */
const RATE_LIMIT_SCOPE = 'logs/upload';
/** IP 限流阈值：300 / 60s（无条件，spec §4.6）。 */
const IP_RATE_LIMIT = 300;
/** openid 限流阈值：100 / 60s（spec §4.6）。 */
const OPENID_RATE_LIMIT = 100;
/** 限流窗口（秒）。 */
const RATE_LIMIT_WINDOW_SECONDS = 60;

/** Bearer token 前缀。 */
const BEARER_PREFIX = 'Bearer ';
/** 取不到 req.ip 时的限流键兜底，避免退化成全局共享键。 */
const UNKNOWN_IP = 'unknown';
/** 成功信封的 code。 */
const SUCCESS_CODE = 0;
/** 限流文案（与现状一致）。 */
const RATE_LIMIT_MESSAGE = '请求过于频繁，请稍后再试';
/** 限流结果没给 retryAfter 时的兜底秒数（R131）。 */
const FALLBACK_RETRY_AFTER = 30;

/** `POST /logs` 响应。 */
interface UploadLogsResponse {
  code: number;
  count: number;
}

/** 控制器只需要从请求上取 IP。 */
interface RequestWithIp {
  ip?: string;
  socket?: { remoteAddress?: string };
}

/**
 * 客户端日志端点：`POST /api/v1/logs`。
 *
 * 鉴权可选（R129）：`@Public()` 跳过全局 AuthGuard，handler 内手动解析
 * Bearer token；无效 / 过期 / 未带都按匿名收（openid=null），绝不拒收。
 * 客户端自报的 openid 永远忽略，只信 token 用户。
 *
 * 限流（R131）：先 IP 无条件，再在 openid 存在时按 openid，任一层超限 → 429。
 */
@Controller('logs')
@Public()
export class LogsController {
  constructor(
    private readonly logs: LogsService,
    private readonly auth: AuthService,
    private readonly rateLimit: RateLimitService,
    private readonly logger: StructuredLogger,
  ) {}

  /** `POST /logs`：body 兼容数组 / `{logs:[...]}` / 单个对象（R130）。 */
  @Post()
  @HttpCode(HttpStatus.OK)
  async upload(
    @Headers('x-app-id') appId: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Req() req: RequestWithIp,
    @Body() body: unknown,
  ): Promise<UploadLogsResponse> {
    const trimmedAppId = appId?.trim();
    if (!trimmedAppId) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '缺少 X-App-Id'));
    }
    const ip = req.ip || req.socket?.remoteAddress || UNKNOWN_IP;
    await this.assertIpRateLimit(trimmedAppId, ip);
    const openid = await this.resolveOpenid(trimmedAppId, authorization);
    if (openid) await this.assertOpenidRateLimit(trimmedAppId, openid);

    const count = await this.logs.append(trimmedAppId, openid, normalizeBody(body));
    return { code: SUCCESS_CODE, count };
  }

  /** IP 层限流：无条件执行（R131）。 */
  private async assertIpRateLimit(appId: string, ip: string): Promise<void> {
    const result = await this.rateLimit.check({
      appId,
      scope: RATE_LIMIT_SCOPE,
      id: `ip:${ip}`,
      limit: IP_RATE_LIMIT,
      windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!result.allowed) throw this.rateLimited(result.retryAfter);
  }

  /** openid 层限流：仅登录用户需要（R131）。 */
  private async assertOpenidRateLimit(appId: string, openid: string): Promise<void> {
    const result = await this.rateLimit.check({
      appId,
      scope: RATE_LIMIT_SCOPE,
      id: `openid:${openid}`,
      limit: OPENID_RATE_LIMIT,
      windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!result.allowed) throw this.rateLimited(result.retryAfter);
  }

  /** 从 Bearer token 解析 openid；任何失败都按匿名处理（R129）。 */
  private async resolveOpenid(
    appId: string,
    authorization: string | undefined,
  ): Promise<string | null> {
    const token = readBearerToken(authorization);
    if (!token) return null;
    try {
      const user = await this.auth.resolveSession(appId, token);
      return user?.openid ?? null;
    } catch (error) {
      this.logger.debug({
        where: 'logs.upload',
        what: 'token 解析失败，按匿名处理',
        context: { appId },
        error,
        appId,
      });
      return null;
    }
  }

  /** 429 统一信封（带 retry_after）。 */
  private rateLimited(retryAfter: number): HttpException {
    return new HttpException(
      buildApiError(
        ApiErrorCode.RATE_LIMITED,
        RATE_LIMIT_MESSAGE,
        retryAfter || FALLBACK_RETRY_AFTER,
      ),
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/** 仅识别 `Bearer <token>`，其余形态一律视为未带 token。 */
function readBearerToken(authorization: string | undefined): string | null {
  if (!authorization || !authorization.startsWith(BEARER_PREFIX)) return null;
  const token = authorization.slice(BEARER_PREFIX.length).trim();
  return token.length > 0 ? token : null;
}

/** 兼容数组 / `{logs:[...]}` / 单个对象三种 body 形态（R130）。 */
function normalizeBody(body: unknown): LogEntryInput[] {
  if (Array.isArray(body)) return body as LogEntryInput[];
  if (body && typeof body === 'object') {
    const logs = (body as { logs?: unknown }).logs;
    if (Array.isArray(logs)) return logs as LogEntryInput[];
    return [body as LogEntryInput];
  }
  return [];
}
