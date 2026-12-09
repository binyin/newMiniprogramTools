import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { EdgeTtsService } from './edge-tts.service.js';

/** 限流场景名（R89）。 */
const RATE_LIMIT_SCOPE = 'tts-edge';
/** 单用户每分钟上限（R89）。 */
const OPENID_LIMIT = 60;
/** 单 IP 每分钟上限（R89）。 */
const IP_LIMIT = 120;
/** 限流窗口（秒）。 */
const WINDOW_SECONDS = 60;
/** 限流默认建议等待秒数。 */
const DEFAULT_RETRY_AFTER = 30;
/** 超限统一文案。 */
const RATE_LIMITED_MESSAGE = '操作太频繁，请稍后再试';

/**
 * Edge TTS 代理端点。
 *
 * 全项目唯一非 JSON 响应：成功直接回 audio/mpeg 二进制（R85）。
 * 走全局 AuthGuard（不加 @Public()），并刻意启用 openid + IP 双层限流（R89）。
 */
@Controller('tts')
export class TtsController {
  constructor(
    private readonly edgeTts: EdgeTtsService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** `POST /tts/edge`：body `{text, voice?, speed?}`，成功 200 audio/mpeg。 */
  @Post('edge')
  @HttpCode(200)
  async edge(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: Record<string, unknown>,
  ): Promise<void> {
    await this.enforceRateLimit(user, req);
    const buffer = await this.edgeTts.synthesize({
      text: typeof body?.text === 'string' ? body.text : '',
      voice: typeof body?.voice === 'string' ? body.voice : undefined,
      speed: typeof body?.speed === 'number' ? body.speed : undefined,
    });
    // @Res() 绕过 Nest 的状态码处理，这里显式写 200（@HttpCode 双保险）
    res.status(200);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  }

  /** 先 openid 再 IP；任一超限抛 429（带 retry_after）。 */
  private async enforceRateLimit(user: AuthUser, req: Request): Promise<void> {
    const byOpenid = await this.rateLimit.check({
      appId: user.appId,
      scope: RATE_LIMIT_SCOPE,
      id: `openid:${user.openid}`,
      limit: OPENID_LIMIT,
      windowSeconds: WINDOW_SECONDS,
    });
    if (!byOpenid.allowed) throw this.rateLimited(byOpenid.retryAfter);

    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const byIp = await this.rateLimit.check({
      appId: user.appId,
      scope: RATE_LIMIT_SCOPE,
      id: `ip:${ip}`,
      limit: IP_LIMIT,
      windowSeconds: WINDOW_SECONDS,
    });
    if (!byIp.allowed) throw this.rateLimited(byIp.retryAfter);
  }

  /** 构造 429 业务错误。 */
  private rateLimited(retryAfter: number): HttpException {
    return new HttpException(
      buildApiError(
        ApiErrorCode.RATE_LIMITED,
        RATE_LIMITED_MESSAGE,
        retryAfter || DEFAULT_RETRY_AFTER,
      ),
      429,
    );
  }
}
