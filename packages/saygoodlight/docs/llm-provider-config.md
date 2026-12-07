# LLM Provider 配置切换指南

## 当前默认配置

```javascript
llm_provider: 'deepseek',
llm_base_url: 'https://api.deepseek.com',
llm_model: 'deepseek-chat'
```

## 切换到腾讯混元

需要修改 `system_config` 集合中的以下配置：

| key | value |
|-----|-------|
| `llm_provider` | `tencent` |
| `llm_model` | `hunyuan-v3` |

## 修改方法

### 方法一：通过云函数调用（推荐）

```javascript
// 在微信开发者工具的云开发控制台，或小程序中调用：
wx.cloud.callFunction({
  name: 'getConfig',
  data: {
    setKey: 'llm_provider',
    setValue: 'tencent',
    openid: '你的openid',
    token: '你的token'
  }
})

// 然后修改 model
wx.cloud.callFunction({
  name: 'getConfig',
  data: {
    setKey: 'llm_model',
    setValue: 'hunyuan-v3',
    openid: '你的openid',
    token: '你的token'
  }
})
```

### 方法二：直接操作数据库

1. 打开微信开发者工具 → 云开发控制台
2. 进入数据库 → `system_config` 集合
3. 找到或添加以下记录：

```json
{
  "key": "llm_provider",
  "value": "tencent"
}
```

```json
{
  "key": "llm_model",
  "value": "hunyuan-v3"
}
```

## 切换回硅基流动

```javascript
// 修改 provider
llm_provider: 'siliconflow'
llm_model: 'Qwen/Qwen2.5-7B-Instruct'
llm_base_url: 'https://api.siliconflow.cn/v1'
```

## 注意事项

1. **腾讯AI不需要apiKey**：使用云开发环境认证，无需配置 API Key
2. **无需修改 base_url**：腾讯AI通过 `wx.cloud.extend.AI` SDK 调用，不走 HTTP
3. **配置生效**：用户下次启动小程序时自动加载新配置
4. **验证配置**：可在云开发控制台查看云函数日志，确认 provider 已切换
