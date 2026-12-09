import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.js';
import { RedeemService, type RedeemContext } from './redeem.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** `POST /redeem` 响应。 */
interface RedeemResponse {
  code: number;
  message: string;
  membership_type: number;
  expire_date: string;
}

/**
 * 兑换码端点：`POST /api/v1/redeem`。
 *
 * 需登录（走全局 AuthGuard，不加 @Public()）。
 * 显式 `@HttpCode(200)`：POST 默认 201，而客户端按 `code === 0` 判定，
 * 契约要求 200。
 *
 * body 用内联对象取，不用 class-validator DTO —— 全局 ValidationPipe 的
 * whitelist 会剥掉没有装饰器的字段。
 */
@Controller('redeem')
export class RedeemController {
  constructor(private readonly service: RedeemService) {}

  /** `POST /redeem`：body `{code}`，成功 200 `{code:0, message, membership_type, expire_date}`。 */
  @Post()
  @HttpCode(HttpStatus.OK)
  async redeem(
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ): Promise<RedeemResponse> {
    const code = typeof body?.code === 'string' ? body.code : '';
    const result = await this.service.redeem(user, code, this.buildContext(req));
    return { code: SUCCESS_CODE, ...result };
  }

  /** 取客户端 IP 与 UA，供审计留痕；缺省写 `unknown`。 */
  private buildContext(req: Request): RedeemContext {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const userAgent = req.headers?.['user-agent'] || 'unknown';
    return { ip, userAgent };
  }
}
