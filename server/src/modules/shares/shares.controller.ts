import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.js';
import { SharesService } from './shares.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** `POST /shares/claim` 响应。 */
interface ClaimResponse {
  code: number;
  fromAdded: number;
  toAdded: number;
  isNewReceiver: boolean;
}

/**
 * 分享奖励端点：`POST /api/v1/shares/claim`。
 *
 * 需登录（走全局 AuthGuard，不加 @Public()）；接收方 openid 只从 token 取。
 * body 用内联对象取，不用 class-validator DTO —— 全局 ValidationPipe 的
 * whitelist 会剥掉没有装饰器的字段。
 */
@Controller('shares')
export class SharesController {
  constructor(private readonly service: SharesService) {}

  /** `POST /shares/claim`：body `{shareId, fromOpenid, prompt?, voiceUri?, voiceId?}`。 */
  @Post('claim')
  @HttpCode(HttpStatus.OK)
  async claim(
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ): Promise<ClaimResponse> {
    const result = await this.service.claim(user, {
      shareId: body?.shareId,
      fromOpenid: body?.fromOpenid,
      prompt: body?.prompt,
      voiceUri: body?.voiceUri,
      voiceId: body?.voiceId,
    });
    return { code: SUCCESS_CODE, ...result };
  }
}
