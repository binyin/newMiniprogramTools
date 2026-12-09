import { Controller, Get } from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.js';
import { UsersService, type MeResponse } from './users.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** `GET /users/me` 响应：扁平 `{code:0, ...业务字段}`。 */
interface MeHttpResponse extends MeResponse {
  code: number;
}

/**
 * 用户信息端点。
 *
 * 需登录态（全局 AuthGuard），不加 @Public()。
 */
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser): Promise<MeHttpResponse> {
    const result = await this.users.getMe(user);
    return { code: SUCCESS_CODE, ...result };
  }
}
