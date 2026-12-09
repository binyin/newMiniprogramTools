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
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { AuthService, type LoginResult } from './auth.service.js';

/** 登录限流场景（spec §4.6 / R105）。 */
const LOGIN_RATE_LIMIT_SCOPE = 'auth/login';

/** 登录限流阈值：IP 20 次/分（spec §4.6）。 */
const LOGIN_RATE_LIMIT = 20;

/** 登录限流窗口（秒）。 */
const LOGIN_RATE_LIMIT_WINDOW_SECONDS = 60;

/** 取不到 req.ip 时的限流键兜底，避免退化成全局共享键。 */
const UNKNOWN_IP = 'unknown';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** 登录成功响应：扁平 `{code:0, ...业务字段}`。 */
interface LoginResponse extends LoginResult {
  code: number;
}

/**
 * 认证端点。
 *
 * 不用 DTO：必须保证「缺 X-App-Id」优先于「缺 code」，
 * 因此手动校验，且 X-App-Id 缺失时不消耗限流计数（R127）。
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Headers('x-app-id') appId: string | undefined,
    @Body() body: { code?: unknown } | undefined,
    @Req() request: { ip?: string },
  ): Promise<LoginResponse> {
    if (!appId) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '缺少 X-App-Id'));
    }
    await this.assertLoginRateLimit(appId, request.ip ?? UNKNOWN_IP);

    const code = body?.code;
    if (typeof code !== 'string' || code.trim().length === 0) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '缺少 code'));
    }

    const result = await this.auth.login(appId, code.trim());
    return { code: SUCCESS_CODE, ...result };
  }

  /** IP 限流：超限用统一信封 429 + retry_after（R103）。 */
  private async assertLoginRateLimit(appId: string, ip: string): Promise<void> {
    const result = await this.rateLimit.check({
      appId,
      scope: LOGIN_RATE_LIMIT_SCOPE,
      id: ip,
      limit: LOGIN_RATE_LIMIT,
      windowSeconds: LOGIN_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (result.allowed) return;
    throw new HttpException(
      buildApiError(
        ApiErrorCode.RATE_LIMITED,
        '请求过于频繁，请稍后再试',
        result.retryAfter,
      ),
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
