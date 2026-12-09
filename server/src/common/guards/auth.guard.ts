import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService } from '../../modules/auth/auth.service.js';
import { IS_PUBLIC_KEY } from '../decorators/public.js';
import { ApiErrorCode, buildApiError } from '../dto/api-error.js';

/** 客户端鉴权头。 */
const AUTHORIZATION_HEADER = 'authorization';

/** 多 appid 隔离头。 */
const APP_ID_HEADER = 'x-app-id';

/** Bearer 前缀（含一个空格）。 */
const BEARER_PREFIX = 'Bearer ';

/** token 失效统一文案，客户端按 code=-2 触发重新登录。 */
const TOKEN_INVALID_MESSAGE = 'token 无效或已过期';

/**
 * 全局鉴权守卫（APP_GUARD）。
 *
 * 顺序：@Public() 放行 → Bearer token 校验 → X-App-Id 校验 →
 * Redis 会话反查用户 → 把 AuthUser/appId 挂到 request。
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.isPublic(context)) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.readBearerToken(request);
    const appId = this.readHeader(request, APP_ID_HEADER);
    if (!appId) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '缺少 X-App-Id'));
    }

    const user = await this.auth.resolveSession(appId, token);
    if (!user) {
      throw new UnauthorizedException(
        buildApiError(ApiErrorCode.TOKEN_INVALID, TOKEN_INVALID_MESSAGE),
      );
    }

    request.user = user;
    request.appId = appId;
    return true;
  }

  /** 同时看方法级与类级元数据，@Public() 标在控制器上也生效。 */
  private isPublic(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }

  private readBearerToken(request: Request): string {
    const authorization = this.readHeader(request, AUTHORIZATION_HEADER);
    if (!authorization || !authorization.startsWith(BEARER_PREFIX)) {
      throw new UnauthorizedException(
        buildApiError(ApiErrorCode.TOKEN_INVALID, TOKEN_INVALID_MESSAGE),
      );
    }
    const token = authorization.slice(BEARER_PREFIX.length).trim();
    if (!token) {
      throw new UnauthorizedException(
        buildApiError(ApiErrorCode.TOKEN_INVALID, TOKEN_INVALID_MESSAGE),
      );
    }
    return token;
  }

  private readHeader(request: Request, name: string): string | undefined {
    const raw = request.headers[name];
    return Array.isArray(raw) ? raw[0] : raw;
  }
}
