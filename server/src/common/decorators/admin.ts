import { applyDecorators, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../guards/admin.guard.js';

/**
 * 管理端鉴权装饰器。
 *
 * 必须真正挂上 AdminGuard（只设 metadata 不会触发校验），
 * 供 Task 13 的管理端点使用。
 */
export function Admin(): MethodDecorator & ClassDecorator {
  return applyDecorators(UseGuards(AdminGuard));
}
