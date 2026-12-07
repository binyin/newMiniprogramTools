"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VOICE_ROLES = exports.DEFAULT_VOICE_ID = exports.DEFAULT_ROLE_ID = void 0;
exports.getVoiceRoleById = getVoiceRoleById;
exports.DEFAULT_ROLE_ID = 'xiaoxiao';
exports.DEFAULT_VOICE_ID = 'zh-CN-XiaoxiaoNeural';
exports.VOICE_ROLES = [
    {
        id: 'xiaoxiao',
        name: '小晓',
        voice: 'zh-CN-XiaoxiaoNeural',
        style: '温柔催眠',
        description: '温柔细腻的女声，适合睡前故事',
        icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0OCIgaGVpZ2h0PSI0OCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSIjRjVENzZFIj48cGF0aCBkPSJNMjEgMTIuNzlBOSA5IDAgMSAxIDExLjIxIDMgNyA3IDAgMCAwIDIxIDEyLjc5eiIvPjwvc3ZnPg=='
    }
    // 规则: 仅保留稳定角色，其他角色因不稳定暂不开放
    // 恢复时需评估: yunxi(云希), xiaoyi(小艺), yunye(云野), xiaonuo(小诺)
];
function getVoiceRoleById(id) {
    return exports.VOICE_ROLES.find(role => role.id === id);
}
