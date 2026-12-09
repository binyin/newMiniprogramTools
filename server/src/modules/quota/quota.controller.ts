import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.js';
import { QuotaService, type ConsumeResult } from './quota.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** 控制器层 prompt 最大字符数（R75 第一级截断）。 */
const CONTROLLER_PROMPT_MAX_LENGTH = 200;

/** 扣减额度请求体；prompt 超长不拒绝，只截断。 */
class ConsumeQuotaDto {
  @IsOptional()
  @IsString()
  storyId?: string;

  @IsOptional()
  @IsString()
  prompt?: string;
}

/** `POST /quota/consume` 响应：扁平 `{code:0, ...业务字段}`。 */
interface ConsumeHttpResponse extends ConsumeResult {
  code: number;
}

/**
 * 额度扣减端点。
 *
 * 需登录态（全局 AuthGuard），不加 @Public()。
 * prompt 在此截断到 200 字（R75），更细的 20 字审计截断由 service 负责。
 */
@Controller('quota')
export class QuotaController {
  constructor(private readonly quota: QuotaService) {}

  @Post('consume')
  @HttpCode(HttpStatus.OK)
  async consume(
    @CurrentUser() user: AuthUser,
    @Body() body: ConsumeQuotaDto,
  ): Promise<ConsumeHttpResponse> {
    const result = await this.quota.consume(user, {
      storyId: body.storyId,
      prompt: body.prompt?.slice(0, CONTROLLER_PROMPT_MAX_LENGTH),
    });
    return { code: SUCCESS_CODE, ...result };
  }
}
