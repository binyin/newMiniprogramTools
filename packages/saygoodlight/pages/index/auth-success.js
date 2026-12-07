"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AUTH_SUCCESS_TEXT = exports.AUTH_SUCCESS_DURATION_MS = void 0;
exports.startAuthSuccessFlash = startAuthSuccessFlash;
exports.AUTH_SUCCESS_DURATION_MS = 1000;
exports.AUTH_SUCCESS_TEXT = '登录成功';
function startAuthSuccessFlash(page, durationMs = exports.AUTH_SUCCESS_DURATION_MS) {
    if (page._authSuccessStop) {
        page._authSuccessStop();
    }
    page.setData({ statusText: exports.AUTH_SUCCESS_TEXT });
    const timer = setTimeout(() => {
        if (page.data?.statusText === exports.AUTH_SUCCESS_TEXT) {
            page.setData({ statusText: '' });
        }
        page._authSuccessStop = null;
    }, durationMs);
    page._authSuccessStop = () => {
        clearTimeout(timer);
        page._authSuccessStop = null;
    };
    return page._authSuccessStop;
}
