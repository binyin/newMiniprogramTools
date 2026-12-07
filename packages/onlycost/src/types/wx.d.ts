/**
 * ============================================================================
 * 微信小程序运行时类型声明（最小集）
 * ============================================================================
 *
 * 核心职责
 *   声明 logic-layer 用到的微信运行时 API 的类型签名，使 TypeScript 编译
 *   可对小程序宿主环境做类型检查。不追求覆盖全部 wx API，仅覆盖本项目
 *   实际调用的部分。
 *
 * 输入
 *   无（环境声明）
 *
 * 输出
 *   声明全局 `wx` 对象及其 `getStorageSync` / `setStorageSync` /
 *   `removeStorageSync` / `request` 方法。
 *
 * @packageDocumentation
 * ============================================================================
 */

declare const wx: {
  /** 读取本地缓存 */
  getStorageSync(key: string): unknown;
  /** 写入本地缓存 */
  setStorageSync(key: string, value: unknown): void;
  /** 移除本地缓存 */
  removeStorageSync(key: string): void;
  /** 发起网络请求 */
  request(options: {
    url: string;
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    data?: unknown;
    timeout?: number;
    header?: Record<string, string>;
    success?(res: { statusCode: number; data: unknown }): void;
    fail?(err: { errMsg?: string }): void;
  }): void;
};
