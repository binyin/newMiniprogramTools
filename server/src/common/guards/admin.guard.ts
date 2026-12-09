import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { AppConfig } from '../config/app.config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { ApiErrorCode, buildApiError } from '../dto/api-error.js';

/** 管理端鉴权头。 */
const ADMIN_TOKEN_HEADER = 'x-admin-token';

/**
 * 管理端守卫：由 @Admin() 通过 applyDecorators(UseGuards(...)) 挂载。
 * 用常数时间比较，避免逐字符比对泄露 token 前缀。
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const raw = request.headers[ADMIN_TOKEN_HEADER];
    const token = Array.isArray(raw) ? raw[0] : raw;
    if (!token || !this.crypto.safeEquals(token, this.config.adminToken)) {
      throw new ForbiddenException(buildApiError(ApiErrorCode.PARAM_ERROR, '管理端鉴权失败'));
    }
    return true;
  }
}
