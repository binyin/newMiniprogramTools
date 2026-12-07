#  日志范式
## 1. 结构化上下文日志 (Structured Contextual Logging)
### 日志必须包含：Where (位置), What (动作), Context (参数), Result (结果/错误详情)。
### 遵循以下代码结构：错误捕获与封装范式
JavaScript
// 建议教 AI 建立一个 logger.js 专门处理
const logger = {
  error: (module, action, err, context = {}) => {
    // 1. 提取错误核心信息
    const errorMsg = err.errMsg || err.message || 'Unknown Error';
    const stack = err.stack || '';
    
    // 2. 构建结构化负载
    const logPayload = {
      timestamp: new Date().toISOString(),
      level: 'ERROR',
      module,   // 哪个页面/模块
      action,   // 正在做什么动作（如：调用录音、请求TTS）
      context,  // 当时的关键变量状态
      error: {
        message: errorMsg,
        detail: err
      }
    };

    // 3. 打印到控制台（开发环境）
    console.error(`[${module}][${action}] FAILED:`, logPayload);

    // 4. 错误日志和用户操作(开始录音session1，松开录音session1，录音结果session1 | 执行兑换s2, 兑换结果s2|)日志
    //  实时日志上报：微信小程序专用
    const rtLogger = wx.getRealtimeLogManager ? wx.getRealtimeLogManager() : null;
    if (rtLogger) {
      rtLogger.error(JSON.stringify(logPayload));
    }
  }
};
## 2. 具体的业务实例（以录音+识别场景为例）
### 反面教材
JavaScript
recorderManager.onError((res) => {
  console.log("录音失败"); // 毫无用处，无法排查
});
### 要求的
JavaScript
recorderManager.onError((err) => {
  logger.error(
    'RecorderModule', 
    'OnFrameRecordError', 
    err, 
    { 
      sampleRate: 16000, 
      format: 'pcm',
      env: 'develop' 
    }
  );
  
  // 给用户（孩子/爸爸）的友好提示
  wx.showToast({
    title: '哎呀，奥特曼没听清，请重试',
    icon: 'none'
  });
});

### 3. 约束
1. 禁止使用裸奔的 console.log。 必须使用结构化日志。
2. 错误必带上下文。 捕获错误时，必须同时打印出触发错误时的参数（Context）和原始错误对象（Error Object）。
3. 区分严重程度。 正常流转用 info，非预期但可恢复用 warn，导致流程中断必须用 error。

4. 针对小程序环境。 所有的 error 级别日志必须调用 wx.getRealtimeLogManager 以便在微信后台进行远程调试。

## 4. 兑换码业务日志规范

### 兑换流程（前端）

```javascript
// 用户点击兑换按钮
logger.info('Settings', 'RedeemStart', { code: codePrefix, openid })

// 校验位检查
if (!this._verifyCheckDigit(code)) {
  logger.warn('Settings', 'CheckDigitInvalid', { code: codePrefix })
  this.setData({ redeemMessage: '兑换码格式错误' })
  return
}

// 调用云函数
try {
  const result = await wx.cloud.callFunction({
    name: 'redeemCode',
    data: { code, openid }
  })
  
  if (result.result.code === 0) {
    logger.info('Settings', 'RedeemSuccess', { 
      code: codePrefix, 
      expireDate: result.result.expire_date 
    })
  } else {
    logger.warn('Settings', 'RedeemFailed', { 
      code: codePrefix, 
      error: result.result.error 
    })
  }
} catch (e) {
  logger.error('Settings', 'RedeemError', e, { code: codePrefix })
}
```

### 兑换流程（云函数）

```javascript
// 入口日志
LOG('INFO', 'Redeem', 'start', { code, openid, ip })

// 校验位验证
if (!verifyCheckDigit(code)) {
  LOG('WARN', 'Redeem', 'invalid check digit', { code: codePrefix })
  return { code: -1, error: '兑换码格式错误' }
}

// 限流检查
const ipLimit = await checkRateLimit(db, ip, 'ip')
if (!ipLimit.allowed) {
  LOG('WARN', 'Redeem', 'ip rate limited', { ip, remaining: ipLimit.remaining })
  return { code: -1, error: '操作过于频繁' }
}

// 数据库查询
const codeRes = await db.collection('redeem_codes').where({ code }).get()
if (codeRes.data.length === 0) {
  LOG('WARN', 'Redeem', 'code not found', { code: codePrefix })
  return { code: -1, error: '兑换码无效' }
}

// 状态检查
if (codeRecord.status === 1) {
  LOG('WARN', 'Redeem', 'code already used', { code: codePrefix })
  return { code: -1, error: '兑换码已被使用' }
}

// 兑换成功
LOG('INFO', 'Redeem', 'success', { openid, expireDate })
```

### 日志等级说明

| 等级 | 使用场景 |
|------|---------|
| INFO | 正常流程：开始、成功、用户创建/更新 |
| WARN | 异常但可处理：校验位错误、码不存在、已使用、已过期 |
| ERROR | 流程中断：数据库异常、云函数调用失败 |

## 5. 分享音色弹窗日志规范（KISS 重构后）

弹窗状态来自 `StorySession.type/sharedData`，不再依赖 page 上的 `data.shareSessionActive` 等冗余字段。

### 弹窗流程日志

```javascript
// 1. 创建 shared session（session-manager.onValidInputInternal）
logger.info('StorySession', 'created', { type: 'shared', hasSharedData: true, storyId: ... })

// 2. 弹窗触发（save-voice-popup.triggerSaveVoicePopup）
logger.info('Popup', 'Triggered', { autoCloseMs: 3000, voiceUriPreview: 'speech:...' })

// 3. 弹窗关闭
logger.info('Popup', 'Dismissed', { reason: 'user_click' | 'auto_timeout' | 'onTouchStart' })

// 4. 点击保存调用云函数
logger.info('Popup', 'SaveCallStart', { voiceUriPreview: 'speech:...', fromOpenidPreview: 'oP5xY_f' })
//   code===0 → UI Toast "已保存到音色库"
//   code===-1 error==='quota_exceeded' → UI Modal 引导去设置
//   其他 → UI Toast "保存失败，请稍后重试"
```

### 失败原因速查

审核改造后已删除保存弹窗，相关 `Popup.*` 日志不再产生：

- 历史日志里 `TriggerSkipped` / `SaveAborted` / `allowSaveFalse` 等 reason 已废弃
- 历史日志里 `SharedSessionData.allowSave` 字段已废弃

如线上仍看到这些日志，说明有旧版本小程序未升级或后端有遗留代码。

### 共享会话字段契约

```typescript
// services/story-session.ts
export interface SharedSessionData {
  shareId: string
  fromOpenid: string
  voiceUri: string | null    // 可为 null（旧协议 fallback 到默认音色时）
}

export interface SessionConfig {
  // ... 原有字段
  type?: 'shared' | 'maked'  // 默认 'maked'
  sharedData?: SharedSessionData
}

class StorySession {
  readonly type: 'shared' | 'maked'
  readonly sharedData?: SharedSessionData
}
```

`makeStory` 签名：`makeStory(prompt, openid?, token?, options?: { customVoiceUri?, type?, sharedData? })`

## 🔴 铁律：禁止静默吞异常

1. **禁止空 catch 块**：`catch (e) {}` 一律不允许，至少 `logger.error(...)`。
2. **禁止空回调函数**：`onXxx: () => {}` 一律不允许，必须写日志或给用户反馈。
3. **禁止 fail 和指针空判断等中途退出，以及回调无日志**：`wx.authorize({ fail: ... })`、`wx.request({ fail: ... })` 等必须记录日志。
4. **所有用户操作必须有结果反馈**：录音结束、ASR 失败、生成失败等，必须给用户提示（需要遵守界面提示规则），不能无声无息。
5. **所有异常/错误路径必须记录上下文**：日志需包含「在做什么操作、关键参数、错误详情」，能独立定位问题。
6. **关键分支选择，关键业务函数调用和回调需要有debug日志 【录音，asr，llm，tts】