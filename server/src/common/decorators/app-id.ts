import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

/** 取 AuthGuard 写入的当前 appid（req.appId）。 */
export const AppId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const request = context.switchToHttp().getRequest<{ appId?: string }>();
    return request.appId;
  },
);
