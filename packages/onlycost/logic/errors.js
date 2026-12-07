"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppError = exports.ErrorCode = void 0;
exports.createAppError = createAppError;
exports.isAppError = isAppError;
exports.toErrorInfo = toErrorInfo;
/** 错误码 */
var ErrorCode;
(function (ErrorCode) {
    /** 配置错误：必填配置缺失或非法 */
    ErrorCode["ConfigInvalid"] = "CONFIG_INVALID";
    /** 输入校验失败：参数不满足契约 */
    ErrorCode["ValidationFailed"] = "VALIDATION_FAILED";
    /** 存储读取失败 */
    ErrorCode["StorageReadFailed"] = "STORAGE_READ_FAILED";
    /** 存储写入失败 */
    ErrorCode["StorageWriteFailed"] = "STORAGE_WRITE_FAILED";
    /** 存储数据损坏 */
    ErrorCode["StorageCorrupted"] = "STORAGE_CORRUPTED";
    /** 网络请求失败 */
    ErrorCode["NetworkError"] = "NETWORK_ERROR";
    /** 服务端返回非 2xx */
    ErrorCode["HttpError"] = "HTTP_ERROR";
    /** 服务端地址未配置 */
    ErrorCode["NoBaseUrl"] = "NO_BASE_URL";
    /** 业务规则拒绝（如售价低于保本线） */
    ErrorCode["BusinessRejected"] = "BUSINESS_REJECTED";
    /** 资源不存在 */
    ErrorCode["NotFound"] = "NOT_FOUND";
    /** 未预期的内部错误 */
    ErrorCode["Internal"] = "INTERNAL_ERROR";
})(ErrorCode || (exports.ErrorCode = ErrorCode = {}));
/** 统一错误类 */
class AppError extends Error {
    constructor(code, message, context = {}, cause) {
        super(message);
        this.name = 'AppError';
        this.code = code;
        this.context = context;
        this.cause = cause;
        // 修复继承内置 Error 在部分编译目标下 prototype 丢失的问题
        Object.setPrototypeOf(this, AppError.prototype);
    }
    /** 标准化错误信息 */
    toInfo() {
        return {
            code: this.code,
            message: this.message,
            context: this.context,
            cause: this.cause instanceof Error ? this.cause.message : undefined
        };
    }
}
exports.AppError = AppError;
/**
 * 创建统一错误
 * @param code    错误码
 * @param message 错误描述
 * @param context 错误上下文（必须包含足以定位问题的信息）
 * @param cause   原始异常
 */
function createAppError(code, message, context = {}, cause) {
    return new AppError(code, message, context, cause);
}
/** 判断是否为统一错误 */
function isAppError(e) {
    return e instanceof AppError;
}
/**
 * 将任意异常标准化为错误信息
 * @param e       任意异常
 * @param context 附加上下文
 */
function toErrorInfo(e, context = {}) {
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
