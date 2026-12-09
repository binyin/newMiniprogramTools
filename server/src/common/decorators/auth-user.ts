/**
 * 鉴权通过后挂到请求上的当前用户。
 * 字段来自 users 表，业务端点通过 @CurrentUser() 读取。
 */
export interface AuthUser {
  id: number;
  appId: string;
  openid: string;
  membershipType: number;
  membershipExpireDate: Date | null;
  dailyQuota: number;
}

declare global {
  namespace Express {
    interface Request {
      /** AuthGuard 写入的当前用户（仅鉴权通过的路由存在）。 */
      user?: AuthUser;
      /** AuthGuard 写入的当前 appid。 */
      appId?: string;
    }
  }
}
