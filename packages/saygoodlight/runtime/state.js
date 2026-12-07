"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.state = void 0;
exports.setAuthToken = setAuthToken;
exports.markAuthReady = markAuthReady;
exports.setPendingShareQuery = setPendingShareQuery;
exports.state = {
    authToken: null,
    authReady: false,
    pendingShareQuery: null,
    controller: null,
    entitlement: null,
    authReadyCallbacks: []
};
/** 记录登录 token */
function setAuthToken(token) {
    exports.state.authToken = token;
}
/** 标记登录就绪并取出待触发的回调 */
function markAuthReady() {
    exports.state.authReady = true;
    const callbacks = exports.state.authReadyCallbacks;
    exports.state.authReadyCallbacks = [];
    return callbacks;
}
/** 写入待消费的分享 query */
function setPendingShareQuery(query) {
    exports.state.pendingShareQuery = query;
}
