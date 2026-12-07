"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AUTH_LOADING_STEP_MS = exports.AUTH_LOADING_BLOCK_COUNT = void 0;
exports.blocksAtStep = blocksAtStep;
exports.startAuthLoadingAnimation = startAuthLoadingAnimation;
exports.AUTH_LOADING_BLOCK_COUNT = 8;
exports.AUTH_LOADING_STEP_MS = 500;
function blocksAtStep(step) {
    const safeStep = ((step % exports.AUTH_LOADING_BLOCK_COUNT) + exports.AUTH_LOADING_BLOCK_COUNT) % exports.AUTH_LOADING_BLOCK_COUNT;
    const out = new Array(exports.AUTH_LOADING_BLOCK_COUNT).fill(0);
    for (let i = 0; i <= safeStep; i++)
        out[i] = 1;
    return out;
}
function startAuthLoadingAnimation(setBlocks, stepMs = exports.AUTH_LOADING_STEP_MS) {
    let step = 0;
    setBlocks(blocksAtStep(step));
    const interval = setInterval(() => {
        step = (step + 1) % exports.AUTH_LOADING_BLOCK_COUNT;
        setBlocks(blocksAtStep(step));
    }, stepMs);
    return () => clearInterval(interval);
}
