"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleRateLimit = handleRateLimit;
function handleRateLimit(result) {
    if (result?.code === 429) {
        const retryAfter = result.retry_after || 30;
        wx.showToast({
            title: `操作太频繁，请${retryAfter}秒后再试`,
            icon: 'none',
            duration: 3000
        });
        return true;
    }
    return false;
}
