"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Messages = void 0;
// 用户提示语集中配置 - 所有面向用户的文本统一管理
exports.Messages = {
    // ===== 语音识别相关 =====
    recording: {
        initWait: '正在初始化...',
        permissionTitle: '需要麦克风权限',
        permissionContent: '请允许麦克风权限，否则无法使用语音识别功能',
        authSuccess: '授权成功',
        startHint: '长按空白处开始语音识别',
        timeout: '语音识别时间15s',
        authRetry: '语音识别需要麦克风权限',
        busy: '正在识别中，请稍候',
    },
    // ===== ASR 语音识别 =====
    asr: {
        notClear: '没听清，请再说一遍',
        tooShort: '太短，请再说一遍',
        listening: '让我想想...',
    },
    // ===== 故事生成 =====
    story: {
        thinking: '让我想想...',
        generating: '正在生成故事...',
        failed: '生成失败',
        noAudio: '该故事暂无音频',
    },
    // ===== 播放控制 =====
    playback: {
        paused: '故事已暂停',
        resumed: '已恢复播放',
        restoreFailed: '恢复播放失败',
    },
    // ===== 兑换码 =====
    redeem: {
        inputHint: '请输入8位兑换码',
        formatError: '兑换码格式错误',
        emptyInput: '请输入兑换码',
        success: '兑换成功',
        failed: '兑换失败',
        retry: '兑换失败，请重试',
        networkError: '网络错误',
    },
    // ===== 系统错误 =====
    system: {
        loginFirst: '请先登录',
        authenticating: '登录中...',
        llmConfigFailed: '配置加载失败',
        llmConfigRetry: '配置加载失败',
        apiKeyMissing: '请重新登录',
        streamFailed: '流式请求失败',
        networkTimeout: '网络超时',
        networkError: '网络错误',
        storyGenFailed: '故事生成失败',
    },
    // ===== 权益检查 =====
    entitlement: {
        tokenExpired: '登录已过期',
        quotaExhausted: '今日次数已用完',
        quotaCheckTimeout: '网络异常，请稍后再试',
        notReady: '系统未就绪',
    },
    // ===== 自定义角色 =====
    customVoice: {
        quotaExhausted: '自定义角色配额已用完，已切换为默认音色',
    },
    // ===== 分享 =====
    share: {
        title: 'Panda睡前故事',
    },
    // ===== 分享音色保存弹窗 =====
    shareVoiceSave: {
        popupText: '朋友送你一个声音',
        savedSuccess: '已保存到音色库',
        saveFailed: '保存失败，请稍后重试',
        quotaExceededTitle: '音色库已满',
        quotaExceededContent: '请先删除一个音色后再保存',
        quotaExceededConfirm: '去设置',
    },
};
