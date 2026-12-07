# 自定义角色功能 - 日志规范化与错误处理修复

> 关联：log-std.md 日志范式 | AGENTS.md 工业级要求
> 范围：自定义角色（音色克隆）功能全链路 — 录音 → 上传 → 列表 → 删除 → 试听
> 目标：(1) 界面不再暴露内部代码错误 (2) 全链路结构化日志可排查

## 1. 根因分析

### 1.1 界面报内部代码错误
错误透传链路：
```
voice-manager/index.js  return { code:-1, error: err.message }  ← 内部错误(如"db.collection is not defined")
        ↓
custom-voice.service.ts  return { success:false, error: res.error || '上传失败' }  ← 透传
        ↓
settings.js  wx.showToast({ title: result.error || '上传失败' })  ← 显示给用户
```
用户看到的可能是 `"db.collection is not defined"`、`"Cannot read property 'data' of undefined"` 等技术错误。

### 1.2 添加失败无日志
- `custom-voice.service.ts` 5 个函数全用 `console.error('xxx error:', e)` 裸奔 — 不上报 realtimeLog，不写云端日志，只在本地 console 打印（用户看不到）
- `settings.js` 的 `onSubmitNewRole` catch 有 `logger.error` 但无 context（没传角色名/文件路径等关键参数）
- 云函数 `voice-manager` 的 error 日志只传 `err.message`，丢失 stack trace

## 2. 修复范围（3 个文件）

| 文件 | 层 | 改动类型 |
|------|-----|---------|
| `cloudfunctions/voice-manager/index.js` | 云函数 | 不返回 err.message 给前端 + error 日志带完整 err + 加 warn |
| `services/custom-voice.service.ts` | service 层 | console.error → logger.error + 加 info/debug/warn + 不透传内部错误 |
| `pages/settings/settings.js` | 页面层 | 录音/上传/删除全链路加日志 + 不显示内部错误 + catch 带 context |

**不改**：settings.wxml / settings.wxss（界面层）、logger.js（日志工具本身）、shared/logger.js（云函数日志器）

## 3. 详细修复方案

### 3.1 cloudfunctions/voice-manager/index.js

#### 3.1.1 不返回内部错误给前端（铁律：界面友好）
所有 `return { code:-1, error: err.message }` 改为返回通用错误，err 只进日志：

| 行号 | 原 | 改 |
|------|----|----|
| L137 | `return { code:-1, error: err.message }` | `cloudLogger.error('VoiceManager','checkQuota',err,{openid}); return { code:-1, error:'查询配额失败' }` |
| L217 | `return { code:-1, error: err.message }` | `cloudLogger.error('VoiceManager','uploadVoice',err,{openid,name}); return { code:-1, error:'上传音色失败' }` |
| L242 | `return { code:-1, error: err.message }` | `cloudLogger.error('VoiceManager','listVoices',err,{openid}); return { code:-1, error:'获取角色列表失败' }` |
| L318 | `return { code:-1, error: err.message }` | `cloudLogger.error('VoiceManager','deleteVoice',err,{openid,voiceId}); return { code:-1, error:'删除角色失败' }` |
| L364 | `return { code:-1, error: err.message }` | `cloudLogger.error('VoiceManager','main',err,{action,openid}); return { code:-1, error:'服务异常' }` |

#### 3.1.2 error 日志带完整 err 对象（保留 stack）
当前 `cloudLogger.error('VoiceManager','xxx', err.message)` 只传字符串。改为传 err 对象或 `{ message, stack }`：
- cloudLogger.error 的第3参数 data 改为 `{ error: err.message, stack: err.stack, openid, ... }`

#### 3.1.3 校验/参数失败加 warn
| 行号 | 场景 | 加 |
|------|------|----|
| L113-114 | user 不存在 | `cloudLogger.warn('VoiceManager','checkQuota user not found',{openid})` |
| L151-152 | API密钥未配置 | `cloudLogger.error('VoiceManager','uploadVoice apikey not configured')` (已是 error 级) |
| L257-258 | 角色不存在 | `cloudLogger.warn('VoiceManager','deleteVoice not found',{openid,voiceId})` |
| L345-346 | 参数缺失 | `cloudLogger.warn('VoiceManager','uploadVoice missing params',{hasName:!!name,hasAudio:!!audioBase64,hasText:!!text})` |
| L354-355 | voiceId 缺失 | `cloudLogger.warn('VoiceManager','deleteVoice missing voiceId')` |
| L359-360 | 未知 action | `cloudLogger.warn('VoiceManager','unknown action',{action})` |

#### 3.1.4 加正常流程 debug 日志
- uploadVoice: 调用硅基流动API前加 debug（记录 model/name，不记录 audioBase64 太大）
- deleteVoice: 调用硅基流动API删除前加 debug

### 3.2 services/custom-voice.service.ts

#### 3.2.1 导入 logger
文件头加：`import { logger } from '../utils/logger.js'`（或 require，看现有写法）

#### 3.2.2 5 个函数日志改造

**loadCustomVoices()**：
- 调用云函数前：`logger.debug('CustomVoice','loadCustomVoices start',{ openid: !!openid })`
- 未登录：`logger.warn('CustomVoice','loadCustomVoices not logged in')` + 返回 []
- res.code !== 0：`logger.warn('CustomVoice','loadCustomVoices failed',{ code: res.code, error: res.error })` + 返回 []
- catch：`console.error` → `logger.error('CustomVoice','loadCustomVoices', e, { openid })`

**checkCustomVoiceQuota()**：同上模式

**uploadCustomVoice()**（用户反馈的核心）：
- 调用前：`logger.info('CustomVoice','uploadCustomVoice start',{ name, audioBase64Length: audioBase64?.length, textLength: text?.length })`
- 未登录：`logger.warn('CustomVoice','uploadCustomVoice not logged in')` + 返回 `{ success:false, error:'未登录' }`
- 成功：`logger.info('CustomVoice','uploadCustomVoice success',{ name, voiceUri })`
- res.code !== 0：`logger.warn('CustomVoice','uploadCustomVoice biz failed',{ code: res.code, error: res.error, name })` + 返回 `{ success:false, error: res.error || '上传失败' }`（云函数已改成通用错误，可透传）
- catch：`console.error` → `logger.error('CustomVoice','uploadCustomVoice', e, { name, audioBase64Length: audioBase64?.length })` + 返回 `{ success:false, error:'上传失败，请重试' }`

**deleteCustomVoice()**：同 uploadCustomVoice 模式

**getVoiceUriByRoleId()**：
- 非 custom_ 前缀：`logger.debug('CustomVoice','getVoiceUriByRoleId not custom role',{ roleId })` + 返回 null
- catch：`console.error` → `logger.error('CustomVoice','getVoiceUriByRoleId', e, { roleId })`

### 3.3 pages/settings/settings.js（自定义角色相关函数）

#### 3.3.1 录音链路（铁律6：录音需 debug 日志）

**onStartRecording()**：
- 函数开始：`logger.debug('Settings','onStartRecording')`
- `recorderManager.onStart` 回调：`logger.debug('Settings','recorder onStart')`
- `recorderManager.onStop` 回调：`logger.info('Settings','recorder onStop',{ filePath: res.tempFilePath, duration: this.data.recordingDuration })`
- `recorderManager.onError` 回调：`logger.error('Settings','recorder onError', err, { sampleRate:16000, format:'mp3' })` + showToast '录音失败，请重试'
- `recorderManager.start` 调用前：`logger.debug('Settings','recorder start',{ duration:15000, sampleRate:16000 })`

**onStopRecording()**：
- `logger.debug('Settings','onStopRecording',{ isRecording: this.data.isRecording })`

#### 3.3.2 试听链路

**onPreviewRecording()**：
- `if (!recordedFilePath) return` → 加 `logger.warn('Settings','onPreviewRecording no file')` 再 return
- play 前：`logger.debug('Settings','onPreviewRecording play',{ filePath: recordedFilePath })`
- `audio.onEnded`：`logger.debug('Settings','preview ended')`
- 加 `audio.onError`：`logger.error('Settings','preview audio error', err)` + setData isPlayingPreview:false + showToast '试听失败'

#### 3.3.3 删除链路

**onDeleteCustomRole()**：
- showModal confirm 分支开始：`logger.info('Settings','onDeleteCustomRole start',{ voiceId, voiceName })`
- deleteCustomVoice 调用前：`logger.debug('Settings','calling deleteCustomVoice',{ voiceId })`
- 成功：`logger.info('Settings','onDeleteCustomRole success',{ voiceId, voiceName })`
- 失败：`logger.warn('Settings','onDeleteCustomRole failed',{ voiceId, error: result.error })` + showToast 显示 result.error（已是通用文案）

#### 3.3.4 上传链路（用户反馈的核心）

**onSubmitNewRole()**：
- 校验失败（空名称）：`logger.warn('Settings','onSubmitNewRole empty name')` + return
- 校验失败（未录音）：`logger.warn('Settings','onSubmitNewRole no recording')` + return
- 上传开始：`logger.info('Settings','onSubmitNewRole start',{ name: newRoleName.trim(), hasRecording: !!recordedFilePath })`
- _fileToBase64 前：`logger.debug('Settings','converting file to base64',{ filePath: recordedFilePath })`
- uploadCustomVoice 前：`logger.debug('Settings','calling uploadCustomVoice',{ name, textLength: VOICE_CLONE_TEXT.length })`
- 成功：`logger.info('Settings','onSubmitNewRole success',{ name, voiceUri: result.voiceUri })`
- 失败（result.success=false）：`logger.warn('Settings','onSubmitNewRole biz failed',{ name, error: result.error })` + showToast '添加失败，请重试'（**不显示 result.error 内部信息**）
- catch：`logger.error('Settings','onSubmitNewRole', e, { name: newRoleName, filePath: recordedFilePath })` + showToast '添加失败，请重试'

#### 3.3.5 _fileToBase64()
- fail 回调：`logger.error('Settings','_fileToBase64 failed', err, { filePath })` 再 reject

#### 3.3.6 loadCustomRoles()
- 调用前：`logger.debug('Settings','loadCustomRoles start')`
- catch：`logger.error('Settings','loadCustomRoles', e)` → 加 context

## 4. 错误显示策略（界面友好）

| 场景 | 界面提示 | 日志 |
|------|---------|------|
| 上传成功 | "添加成功" | info |
| 上传失败（业务） | "添加失败，请重试" | warn（记原始 error） |
| 上传失败（异常） | "添加失败，请重试" | error（记 err+stack+context） |
| 录音失败 | "录音失败，请重试" | error |
| 删除失败 | "删除失败，请重试" | warn/error |
| 未登录 | "请登录后操作" | warn |
| 名称为空 | "请输入角色名称" | warn |
| 未录音 | "请先录音" | warn |

**原则**：界面只显示通用友好提示，技术细节进日志。

## 5. 不改的内容
- settings.wxml / settings.wxss（界面层零改动）
- logger.js（日志工具本身已符合规范）
- voice-manager 的内联 CloudLogger（redeemCode 也是内联，保持一致性，不在此任务重构）
- 不改业务逻辑（只加日志+改错误返回方式）

## 6. 验证方式
1. 静态检查：grep 确认无 `console.error` 残留在 custom-voice.service.ts
2. 功能测试：automator 打开设置页 → 添加自定义角色流程 → 确认界面只显示通用错误
3. 日志验证：查看微信开发者工具 console 确认有结构化日志输出
4. 云函数日志：`tcb fn log voice-manager --limit 5` 确认云端有日志
