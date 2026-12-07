"use strict";
/**
 * =============================================================================
 * 用途: 处理"controller 晚就绪"场景
 *
 * 问题: 冷启动路径 (runtime.handleLaunchQuery 存 query → Page.onLoad 没 query →
 *       Page.onShow 从运行时状态拿 query) 时, _processPendingShareQuery 调用时
 *       page.controller 可能还没绑上 (controller 异步初始化中)。
 *       旧实现只 logger.warn 后丢弃, 永远不触发 _handleShareEntry。
 *
 * 修复: 此模块提供 waitForControllerThenExecute — 轮询 controller ，
 *       就绪后调 handler，超时 10s 报 error。
 *
 * 设计:
 *   - 轮询 100ms (和 page._controllerWatcher 同节奏)
 *   - 超时 10s (远大于 controller 正常初始化时间 1-3s)
 *   - 一旦就绪或超时,清除 interval (无泄漏)
 *   - 纯函数式: 传入 page (或 page-like 对象) 和 handler (controller-ready 时调用)
 * =============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_MAX_WAIT_MS = exports.DEFAULT_POLL_INTERVAL_MS = void 0;
exports.waitForControllerThenExecute = waitForControllerThenExecute;
exports.DEFAULT_POLL_INTERVAL_MS = 100;
exports.DEFAULT_MAX_WAIT_MS = 10000;
function waitForControllerThenExecute(page, options) {
    const pollIntervalMs = options.pollIntervalMs ?? exports.DEFAULT_POLL_INTERVAL_MS;
    const maxWaitMs = options.maxWaitMs ?? exports.DEFAULT_MAX_WAIT_MS;
    const getController = options.getController ?? (() => page.controller);
    const onReady = options.onReady;
    const onTimeout = options.onTimeout;
    const start = Date.now();
    let timer = null;
    const tick = () => {
        if (getController()) {
            if (timer)
                clearInterval(timer);
            timer = null;
            if (onReady)
                onReady(page);
            return;
        }
        const waited = Date.now() - start;
        if (waited >= maxWaitMs) {
            if (timer)
                clearInterval(timer);
            timer = null;
            if (onTimeout)
                onTimeout(waited);
        }
    };
    if (getController()) {
        if (onReady)
            onReady(page);
        return () => { };
    }
    timer = setInterval(tick, pollIntervalMs);
    return () => {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
    };
}
