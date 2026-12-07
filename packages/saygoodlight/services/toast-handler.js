"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ToastHandler = void 0;
class ToastHandler {
    constructor(page) {
        this.timer = null;
        this.animInterval = null;
        this.page = page;
    }
    showProgress(text, duration = 5000) {
        this.clearTimer();
        this.setDisplay({ statusText: text, displayTitle: this.page.data.displayTitle || '' });
        this.startTimer(duration);
    }
    showGenerating() {
        this.stopAnim();
        let dots = 1;
        const base = '故事生成中';
        this.setDisplay({ statusText: base + '.'.repeat(dots) });
        this.animInterval = setInterval(() => {
            dots = dots >= 6 ? 1 : dots + 1;
            this.setDisplay({ statusText: base + '.'.repeat(dots) });
        }, 400);
    }
    showError(text, duration = 5000) {
        this.stopAnim();
        this.clearTimer();
        this.setDisplay({ statusText: text, displayTitle: '' });
        this.startTimer(duration);
    }
    showContent(text) {
        this.clearTimer();
        this.setDisplay({ statusText: text });
    }
    showTitle(text) {
        this.setDisplay({ displayTitle: text });
    }
    clear() {
        this.stopAnim();
        this.clearTimer();
        this.setDisplay({ statusText: '', displayTitle: '', currentParagraphText: '' });
    }
    clearProgressOnly() {
        this.stopAnim();
        this.clearTimer();
        this.setDisplay({ statusText: '' });
    }
    /** 停止所有动画和定时器（含 showGenerating 的 interval） */
    stopAll() {
        this.stopAnim();
        this.clearTimer();
    }
    setDisplay(data) {
        this.page.setData(data);
    }
    startTimer(duration) {
        this.timer = setTimeout(() => {
            this.clearProgressOnly();
        }, duration);
    }
    clearTimer() {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
    stopAnim() {
        if (this.animInterval) {
            clearInterval(this.animInterval);
            this.animInterval = null;
        }
    }
}
exports.ToastHandler = ToastHandler;
