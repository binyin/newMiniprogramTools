"use strict";
/**
 * custom-voice.service.ts - 自定义音色服务
 *
 * 处理自定义音色的加载、选择、管理。
 * 传输层：自有服务器 HTTP（/voices），上传走 wx.uploadFile multipart。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadCustomVoices = loadCustomVoices;
exports.loadCustomVoicesWithLimit = loadCustomVoicesWithLimit;
exports.uploadCustomVoice = uploadCustomVoice;
exports.deleteCustomVoice = deleteCustomVoice;
exports.getVoiceUriByRoleId = getVoiceUriByRoleId;
exports.resolveSharedVoice = resolveSharedVoice;
const logger_js_1 = require("../utils/logger.js");
const http_client_js_1 = require("./http-client.js");
const auth_js_1 = require("../runtime/auth.js");
const config_js_1 = require("../runtime/config.js");
function isLoggedIn() {
    return !!auth_js_1.authSession.getToken();
}
/**
 * 加载用户自定义角色列表
 */
async function loadCustomVoices() {
    const result = await loadCustomVoicesWithLimit();
    return result.voices;
}
async function loadCustomVoicesWithLimit() {
    if (!isLoggedIn()) {
        logger_js_1.logger.warn('CustomVoice', 'loadCustomVoices not logged in', {});
        return { voices: [] };
    }
    try {
        logger_js_1.logger.debug('CustomVoice', 'loadCustomVoices start');
        const res = await (0, http_client_js_1.apiRequest)('/voices');
        if (res?.code === 0 && Array.isArray(res.voices)) {
            logger_js_1.logger.debug('CustomVoice', 'loadCustomVoices success', { count: res.voices.length });
            return { voices: res.voices };
        }
        logger_js_1.logger.warn('CustomVoice', 'loadCustomVoices biz failed', { code: res?.code, error: res?.error });
        return { voices: [] };
    }
    catch (e) {
        logger_js_1.logger.error('CustomVoice', 'loadCustomVoices', e, {});
        return { voices: [] };
    }
}
/** 单次 multipart 上传（不自动刷新 token） */
function uploadFileToServer(tempPath, name, text, token) {
    return new Promise((resolve, reject) => {
        wx.uploadFile({
            url: `${(0, http_client_js_1.getApiBaseUrl)()}/api/v1/voices`,
            filePath: tempPath,
            name: 'file',
            formData: { name, text },
            header: { 'X-App-Id': config_js_1.APP_ID, Authorization: `Bearer ${token}` },
            success: (res) => resolve({ statusCode: res.statusCode, data: res.data }),
            fail: (err) => reject(new Error(err?.errMsg || 'uploadFile failed'))
        });
    });
}
/** 401 时刷新 token 并只重试一次 */
async function sendUpload(tempPath, name, text) {
    const token = auth_js_1.authSession.getToken();
    if (!token)
        throw new Error('未登录');
    const first = await uploadFileToServer(tempPath, name, text, token);
    if (first.statusCode !== 401)
        return first;
    logger_js_1.logger.warn('CustomVoice', 'uploadVoice 401, refreshing token');
    const refreshed = await auth_js_1.authSession.refresh().catch(() => null);
    if (!refreshed)
        throw new Error('登录已过期');
    return uploadFileToServer(tempPath, name, text, refreshed);
}
/** wx.uploadFile 的 data 是字符串，需要 JSON.parse */
function parseResponseBody(data) {
    if (typeof data !== 'string')
        return data || {};
    try {
        return JSON.parse(data);
    }
    catch (e) {
        logger_js_1.logger.warn('CustomVoice', 'upload response not JSON', { preview: data.slice(0, 120) });
        return {};
    }
}
function cleanupTempFile(fsm, tempPath) {
    try {
        fsm.unlink({
            filePath: tempPath,
            fail: () => logger_js_1.logger.warn('CustomVoice', 'temp file cleanup failed', { tempPath })
        });
    }
    catch (e) {
        logger_js_1.logger.warn('CustomVoice', 'temp file cleanup threw', { tempPath, error: e?.message });
    }
}
/**
 * 上传自定义音色：ArrayBuffer → 临时文件 → multipart POST /voices
 */
async function uploadCustomVoice(name, audioBuffer, text) {
    if (!isLoggedIn()) {
        logger_js_1.logger.warn('CustomVoice', 'uploadCustomVoice not logged in', { name });
        return { success: false, error: '未登录' };
    }
    const tempPath = `${wx.env.USER_DATA_PATH}/_cv_upload_${Date.now()}.mp3`;
    const fsm = wx.getFileSystemManager();
    logger_js_1.logger.info('CustomVoice', 'uploadCustomVoice start', { name, bufferSize: audioBuffer?.byteLength, textLength: text?.length });
    try {
        fsm.writeFileSync(tempPath, audioBuffer, 'binary');
        const res = await sendUpload(tempPath, name, text);
        const body = parseResponseBody(res.data);
        if (body.code === 0 && body.voiceUri) {
            logger_js_1.logger.info('CustomVoice', 'uploadCustomVoice success', { name, voiceUri: body.voiceUri, statusCode: res.statusCode });
            return { success: true, voiceUri: body.voiceUri };
        }
        logger_js_1.logger.warn('CustomVoice', 'uploadCustomVoice biz failed', { name, code: body.code, error: body.error, statusCode: res.statusCode });
        return { success: false, error: body.error || '上传失败' };
    }
    catch (e) {
        logger_js_1.logger.error('CustomVoice', 'uploadCustomVoice', e, { name, bufferSize: audioBuffer?.byteLength });
        return { success: false, error: '上传时遇到问题，请稍后再试' };
    }
    finally {
        cleanupTempFile(fsm, tempPath);
    }
}
/**
 * 删除自定义音色
 */
async function deleteCustomVoice(voiceId) {
    if (!isLoggedIn()) {
        logger_js_1.logger.warn('CustomVoice', 'deleteCustomVoice not logged in', { voiceId });
        return { success: false, error: '未登录' };
    }
    try {
        logger_js_1.logger.info('CustomVoice', 'deleteCustomVoice start', { voiceId });
        const res = await (0, http_client_js_1.apiRequest)(`/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' });
        if (res?.code === 0) {
            logger_js_1.logger.info('CustomVoice', 'deleteCustomVoice success', { voiceId });
            return { success: true };
        }
        logger_js_1.logger.warn('CustomVoice', 'deleteCustomVoice biz failed', { voiceId, code: res?.code, error: res?.error });
        return { success: false, error: res?.error || '删除失败' };
    }
    catch (e) {
        logger_js_1.logger.error('CustomVoice', 'deleteCustomVoice', e, { voiceId });
        return { success: false, error: '删除失败，请重试' };
    }
}
/**
 * 根据角色ID获取音色URI
 */
async function getVoiceUriByRoleId(roleId) {
    if (!roleId.startsWith('custom_')) {
        logger_js_1.logger.debug('CustomVoice', 'getVoiceUriByRoleId not custom role', { roleId });
        return null;
    }
    try {
        const voices = await loadCustomVoices();
        const voiceId = roleId.replace('custom_', '');
        const voice = voices.find(v => v.id === voiceId);
        const uri = voice?.siliconflow_uri || null;
        logger_js_1.logger.debug('CustomVoice', 'getVoiceUriByRoleId result', { roleId, voiceId, found: !!uri });
        return uri;
    }
    catch (e) {
        logger_js_1.logger.error('CustomVoice', 'getVoiceUriByRoleId', e, { roleId });
        return null;
    }
}
/**
 * 按 fromOpenid + voiceId 查询分享方音色
 * 返回结构保持：成功 {code:0, name, voiceUri}，失败 {code, error}
 */
async function resolveSharedVoice(fromOpenid, voiceId) {
    if (!isLoggedIn()) {
        logger_js_1.logger.warn('CustomVoice', 'resolveSharedVoice not logged in', { fromOpenid, voiceId });
        return { code: -1, error: '未登录' };
    }
    try {
        logger_js_1.logger.info('CustomVoice', 'resolveSharedVoice start', { fromOpenid, voiceId });
        const url = `/voices/shared/${encodeURIComponent(voiceId)}?fromOpenid=${encodeURIComponent(fromOpenid)}`;
        const res = await (0, http_client_js_1.apiRequest)(url);
        if (res?.code === 0) {
            logger_js_1.logger.info('CustomVoice', 'resolveSharedVoice success', { fromOpenid, voiceId, name: res.name });
            return { code: 0, name: res.name, voiceUri: res.voiceUri };
        }
        logger_js_1.logger.warn('CustomVoice', 'resolveSharedVoice biz failed', { fromOpenid, voiceId, code: res?.code, error: res?.error });
        return { code: res?.code ?? -1, error: res?.error || '查询失败' };
    }
    catch (e) {
        logger_js_1.logger.error('CustomVoice', 'resolveSharedVoice', e, { fromOpenid, voiceId });
        return { code: -1, error: 'resolve failed' };
    }
}
