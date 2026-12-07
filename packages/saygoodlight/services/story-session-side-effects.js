"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveStoryToHistory = saveStoryToHistory;
exports.consumeStoryQuota = consumeStoryQuota;
const cache_manager_1 = require("./cache-manager");
const logger_js_1 = require("../utils/logger.js");
const state_js_1 = require("../runtime/state.js");
function saveStoryToHistory(storyId, pendingParagraphs) {
    const title = pendingParagraphs[0]?.substring(0, 15) || '精彩故事';
    const story = {
        storyId,
        title: title + (title.length > 15 ? '...' : ''),
        cover: 'https://images.unsplash.com/photo-1502134249126-9f3755a50d78?w=500',
        paragraphs: [...pendingParagraphs],
        audioUrls: [],
        status: 'generating'
    };
    cache_manager_1.CacheManager.saveStoryToHistory(story);
}
function consumeStoryQuota(storyId, prompt) {
    const entitlement = state_js_1.state.entitlement;
    if (!entitlement)
        return;
    entitlement.consumeQuota(storyId, prompt)
        .then((result) => {
        logger_js_1.logger.info('StorySession', 'consumeQuota success', { storyId, result });
    })
        .catch((e) => {
        logger_js_1.logger.error('StorySession', 'consumeQuota error', e, { storyId });
    });
}
