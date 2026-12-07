/**
 * ============================================================================
 * 统一错误类型与错误码
 * ============================================================================
 *
 * 核心职责
 *   定义全应用可预期的错误码与统一错误对象。业务代码只抛 AppError，
 *   由上层统一捕获、记录日志并降级为「可继续运行」的兜底行为。
 *
 * 输入
 *   无（类型与工厂函数）
 *
 * 输出
 *   导出：
 *   - ErrorCode          : 错误码枚举
 *   - AppError           : 统一错误类（携带 code / context / cause）
 *   - createAppError()   : 错误工厂
 *   - isAppError()       : 类型守卫
 *   - toErrorInfo()      : 错误信息标准化（供日志与 UI 提示）
 *
 * @packageDocumentation
 * ============================================================================
 */

/** 错误码 */
export enum ErrorCode {
  /** 配置错误：必填配置缺失或非法 */
  ConfigInvalid = 'CONFIG_INVALID',
  /** 输入校验失败：参数不满足契约 */
  ValidationFailed = 'VALIDATION_FAILED',
  /** 存储读取失败 */
  StorageReadFailed = 'STORAGE_READ_FAILED',
  /** 存储写入失败 */
  StorageWriteFailed = 'STORAGE_WRITE_FAILED',
  /** 存储数据损坏 */
  StorageCorrupted = 'STORAGE_CORRUPTED',
  /** 网络请求失败 */
  NetworkError = 'NETWORK_ERROR',
  /** 服务端返回非 2xx */
  HttpError = 'HTTP_ERROR',
  /** 服务端地址未配置 */
  NoBaseUrl = 'NO_BASE_URL',
  /** 业务规则拒绝（如售价低于保本线） */
  BusinessRejected = 'BUSINESS_REJECTED',
  /** 资源不存在 */
  NotFound = 'NOT_FOUND',
  /** 未预期的内部错误 */
  Internal = 'INTERNAL_ERROR'
}

/** 错误上下文：用于日志定位问题的现场信息 */
export type ErrorContext = Record<string, unknown>;

/** 统一错误类 */
export class AppError extends Error {
  /** 错误码 */
  public readonly code: ErrorCode;
  /** 错误上下文 */
  public readonly context: ErrorContext;
  /** 原始异常 */
  public readonly cause?: unknown;

  constructor(code: ErrorCode, message: string, context: ErrorContext = {}, cause?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.context = context;
    this.cause = cause;
    // 修复继承内置 Error 在部分编译目标下 prototype 丢失的问题
    Object.setPrototypeOf(this, AppError.prototype);
  }

  /** 标准化错误信息 */
  toInfo(): ErrorInfo {
    return {
      code: this.code,
      message: this.message,
      context: this.context,
      cause: this.cause instanceof Error ? this.cause.message : undefined
    };
  }
}

/** 标准化错误信息 */
export interface ErrorInfo {
  /** 错误码 */
  code: ErrorCode | string;
  /** 错误描述 */
  message: string;
  /** 错误上下文 */
  context: ErrorContext;
  /** 根因描述 */
  cause?: string;
}

/**
 * 创建统一错误
 * @param code    错误码
 * @param message 错误描述
 * @param context 错误上下文（必须包含足以定位问题的信息）
 * @param cause   原始异常
 */
export function createAppError(
  code: ErrorCode,
  message: string,
  context: ErrorContext = {},
  cause?: unknown
): AppError {
  return new AppError(code, message, context, cause);
}

/** 判断是否为统一错误 */
export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

/**
 * 将任意异常标准化为错误信息
 * @param e       任意异常
 * @param context 附加上下文
 */
export function toErrorInfo(e: unknown, context: ErrorContext = {}): ErrorInfo {
  if (isAppError(e)) {
    return {
      code: e.code,
      message: e.message,
      context: { ...e.context, ...context },
      cause: e.cause instanceof Error ? e.cause.message : undefined
    };
  }
  if (e instanceof Error) {
    return {
      code: ErrorCode.Internal,
      message: e.message,
      context,
      cause: e.stack
    };
  }
  return {
    code: ErrorCode.Internal,
    message: String(e),
    context
  };
}
