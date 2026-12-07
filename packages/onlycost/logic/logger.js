"use strict";
/**
 * ============================================================================
 * 日志模块 —— 所有错误与关键事件都必须留痕
 * ============================================================================
 *
 * 核心职责
 *   提供分级日志输出能力。日志必须携带上下文（模块名、关键入参、错误现场），
 *   以便问题复盘时能还原完整链路。日志通道不可用时静默降级，绝不影响主流程。
 *
 * 输入
 *   - log.debug/info/warn/error(message, context?)
 *   - log.child(scope)                : 创建带作用域的子日志器
 *   - log.errorFrom(error, context?)  : 从异常生成带上下文的错误日志
 *
 * 输出
 *   导出 `logger` 对象，提供上述方法。
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = exports.LogLevel = void 0;
const config_js_1 = require("./config.js");
const errors_js_1 = require("./errors.js");
/** 日志级别 */
var LogLevel;
(function (LogLevel) {
    LogLevel["Debug"] = "DEBUG";
    LogLevel["Info"] = "INFO";
    LogLevel["Warn"] = "WARN";
    LogLevel["Error"] = "ERROR";
})(LogLevel || (exports.LogLevel = LogLevel = {}));
/** 截断过长日志文本 */
function truncate(text) {
    const max = config_js_1.APP_CONFIG.logger.maxMessageLength;
    return text.length > max ? `${text.slice(0, max)}…[truncated]` : text;
}
/** 序列化上下文，保证日志可读且不抛异常 */
function serializeContext(context) {
    if (!context || Object.keys(context).length === 0)
        return '';
    try {
        return ` ${JSON.stringify(context)}`;
    }
    catch (e) {
        // 上下文含循环引用等无法序列化的内容时，退化为键列表
        const keys = Object.keys(context);
        return ` {keys:[${keys.join(',')}]}`;
    }
}
/** 底层输出，永不抛异常 */
function emit(level, scope, message, context) {
    try {
        if (level === LogLevel.Debug && !config_js_1.APP_CONFIG.logger.debugEnabled)
            return;
        const line = `${config_js_1.APP_CONFIG.logger.prefix}[${level}][${scope}] ${truncate(message)}${serializeContext(context)}`;
        if (level === LogLevel.Error) {
            console.error(line);
        }
        else if (level === LogLevel.Warn) {
            console.warn(line);
        }
        else {
            console.log(line);
        }
    }
    catch (e) {
        // 日志通道本身异常时静默处理，绝不因日志失败影响业务
    }
}
/** 创建日志器 */
function createLogger(scope) {
    return {
        debug(message, context) {
            emit(LogLevel.Debug, scope, message, context);
        },
        info(message, context) {
            emit(LogLevel.Info, scope, message, context);
        },
        warn(message, context) {
            emit(LogLevel.Warn, scope, message, context);
        },
        error(message, context) {
            emit(LogLevel.Error, scope, message, context);
        },
        errorFrom(error, context) {
            const info = (0, errors_js_1.toErrorInfo)(error, context);
            emit(LogLevel.Error, scope, info.message, {
                ...info.context,
                errorCode: info.code,
                cause: info.cause
            });
        },
        child(childScope) {
            return createLogger(`${scope}:${childScope}`);
        }
    };
}
/** 全局日志器 */
exports.logger = createLogger('app');
