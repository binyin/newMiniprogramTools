import { SetMetadata } from '@nestjs/common';

/** @Public() 元数据键：AuthGuard 用它识别免鉴权路由。 */
export const IS_PUBLIC_KEY = 'isPublic';

/**
 * 标记公开路由（类或方法级）。
 * 全局 AuthGuard 命中该元数据时直接放行。
 */
export function Public(): MethodDecorator & ClassDecorator {
  return SetMetadata(IS_PUBLIC_KEY, true);
}
