# Panda 睡前故事 · 第三方依赖配置指南（运营版）

> 读者：上线运营 / 部署同学
> 目的：本文档是配置 ASR / LLM / TTS 三大依赖的**唯一权威参考资料**。
> 涵盖：凭证清单、获取地址、放置位置、上线检查步骤、运行时数据库配置、已知风险。

---

## 0. 速查：上线必配的 6 个环境变量

| 变量名 | 部署在云函数 | 依赖服务 | 获取地址 | 必填？ |
|---|---|---|---|---|
| `BAIDU_ASR_APPID` | `baidu-asr-key` | 百度短语音识别（极速版） | https://console.bce.baidu.com/ → 语音技术 → 短语音识别 | ✅ 必填 |
| `BAIDU_ASR_API_KEY` | `baidu-asr-key` | 同上 | 同上 | ✅ 必填 |
| `BAIDU_ASR_SECRET_KEY` | `baidu-asr-key` | 同上 | 同上 | ✅ 必填 |
| `DEEPSEEK_API_KEY` | `get-api-key` | DeepSeek LLM | https://platform.deepseek.com/ | ⚠️ 仅当 `llm_provider=deepseek` |
| `SILICON_FLOW_API_KEY` | `get-api-key` + `voice-manager` | 硅基流动（LLM / TTS / 自定义音色） | https://cloud.siliconflow.cn/ | ⚠️ 仅当启用 SF 路径 |
| `AES_SHARED_KEY` | `baidu-asr-key` + `get-api-key` | 客户端↔云函数加密通道 | 项目内部生成（hex 64 字符） | ✅（仓库已带默认值，见 §6.1） |

> 环境 ID：`cloud1-0guiskpadbfb2681`（生产固定）
> 通用命令：`tcb fn config list <name>` 查看现有变量；`tcb fn config update <name> --env-vars 'KEY=val,KEY2=val2'` 设置。

---

## 1. 百度 ASR（语音识别）

### 1.1 服务选型
- **服务商**：百度智能云 → 语音技术 → **短语音识别**
- **识别端点**：`https://vop.baidu.com/pro_api`（极速版，代码中硬编码于 `services/asr.service.ts:53`）
- **dev_pid**：`80001`（中文普通话极速版，硬编码于 `services/asr.service.ts:310`）
- **音频规格**：16 kHz / PCM / 单声道，客户端录音（`RecorderManager`）

### 1.2 三件套获取
1. 访问 https://console.bce.baidu.com/，登录百度智能云
2. 左导航 → **语音技术** → **短语音识别** → **创建应用**
3. 应用创建完成 → 「应用列表」 复制三项：
   - **AppID** → `BAIDU_ASR_APPID`
   - **API Key** → `BAIDU_ASR_API_KEY`
   - **Secret Key** → `BAIDU_ASR_SECRET_KEY`
4. 在「短语音识别 · 应用详情」确认已开通极速版（dev_pid=80001 需要极速版权限）

### 1.3 三件套配置位置
全部配置在 **`baidu-asr-key`** 云函数的环境变量：

```bash
tcb fn config update baidu-asr-key --env-vars \
  'BAIDU_ASR_APPID=你的AppID,BAIDU_ASR_API_KEY=你的APIKey,BAIDU_ASR_SECRET_KEY=你的SecretKey'
```

> ⚠️ `AES_SHARED_KEY` 此函数也用，**`tcb fn code update` 会覆盖**该函数的全部环境变量（见 AGENTS.md 铁律）。改完配置如果发现 `AES_SHARED_KEY` 丢失，参照 §6.1 重新补上。

### 1.4 调用链路
```
客户端录音 (16k PCM)
  ↓
services/asr.service.ts 调用 baidu-asr-key 云函数
  ↓
云函数验证 token → 返回 AES-256-CBC 加密的 {appid, apiKey, secretKey} + iv
  ↓
客户端解密 → 自行拿 access_token → 直连 pro_api 识别
```

### 1.5 上线自检
- [ ] `tcb fn config list baidu-asr-key` 输出含三项 `BAIDU_ASR_*`
- [ ] 小程序发起一次录音 → 看云函数日志 `BaiduAsrKey / success`，应有 `appid` 输出
- [ ] 真机调试一次完整识别流程，看 `wx.realtimeLogManager` 中 `[LLM]/[TTS]/[ASR]` 三类错误是否报空

---

## 2. LLM（大语言模型）

### 2.1 三套提供商
代码支持三种 provider（`services/llm.stream.ts`），由 `system_config.llm_provider` 决定实际生效的：

| provider | 服务方 | API 风格 | 是否需要 API Key | 默认 base URL | 默认 model |
|---|---|---|---|---|---|
| `deepseek`（默认） | DeepSeek | OpenAI 兼容 | ✅ | `https://api.deepseek.com` | `deepseek-chat` |
| `siliconflow` | 硅基流动 | OpenAI 兼容 | ✅ | `https://api.siliconflow.cn` | `Qwen/Qwen2.5-7B-Instruct` |
| `tencent` | 腾讯云 AI（混元） | 微信云开发 SDK（不走 HTTP） | ❌ | — | `hunyuan-v3` |

> 三套默认表位于 `cloudfunctions/getConfig/index.js:55` 的 `DEFAULT_CONFIGS` 常量。

### 2.2 API Key 配置位置
两个 provider 需要的 API Key **统一配置在 `get-api-key` 云函数**：

```bash
tcb fn config update get-api-key --env-vars \
  'DEEPSEEK_API_KEY=sk-...,SILICON_FLOW_API_KEY=sk-...'
```

- `tencent` provider 不需要任何 API Key（云开发环境认证）
- `get-api-key` 也带了 `AES_SHARED_KEY`，`tcb fn code update` 会一并覆盖，参照 §6.1

### 2.3 运行时切换 provider
LLM 三件套不需要改代码，**通过云数据库 `system_config` 集合动态切换**。

| key | 默认值 | 说明 |
|---|---|---|
| `llm_provider` | `deepseek` | 可改为 `siliconflow` / `tencent` |
| `llm_base_url` | `https://api.deepseek.com` | 改为 SF 时使用 `https://api.siliconflow.cn` |
| `llm_model` | `deepseek-chat` | SF 用 `Qwen/Qwen2.5-7B-Instruct`；tencent 用 `hunyuan-v3` |
| `system_prompt` | 见 `getConfig` 第 64 行 | 儿童睡前故事专家提示词 |
| `max_story_length` | `800` | 故事总字数上限 |
| `paragraph_length` | `50` | 分段字数阈值 |

#### 推荐：通过云函数写入
```javascript
wx.cloud.callFunction({
  name: 'getConfig',
  data: {
    setKey: 'llm_provider',
    setValue: 'tencent',
    openid: '你的openid',
    token: '你的token'
  }
})
```
再设 `llm_model: 'hunyuan-v3'`。**注意**：腾讯 provider 模型名在代码中硬编码为 `hunyuan-v3`（`llm.stream.ts:213`），不是 `docs/llm-provider-config.md` 旧文档中写的 `hy3-preview`，写错就走不通。

### 2.4 调用入口
- 客户端 `services/story.generator.ts:135` 通过 `callWithRecovery('getConfig', { keys: [...] })` 拉取配置
- `services/llm.stream.ts:LLMStreamService.generate()` 驱动流式输出
- 客户端**不持有** API Key，每次会话前调 `preloadApiKey()` 从云函数获取并缓存

### 2.5 上线自检
- [ ] 若默认走 DeepSeek：`tcb fn config list get-api-key` 含 `DEEPSEEK_API_KEY`
- [ ] 若启用 SF：含 `SILICON_FLOW_API_KEY`
- [ ] 切到腾讯：`system_config.llm_model` 应是 `hunyuan-v3`（**不是** `hy3-preview`）
- [ ] `tcb fn log get-api-key --limit 3` 能看到最近的解密日志

---

## 3. TTS（语音合成）

### 3.1 三条 TTS 路径
代码支持三种 provider（`services/tts/factory.ts`），由运行时配置决定：

| provider | 服务方 | 是否需要 API Key | 默认音色 | 客户端直连？ |
|---|---|---|---|---|
| `cloud`（默认） | 微软 Edge TTS（经 `edge-tts-proxy` 云函数代理） | ❌ | `zh-CN-XiaoxiaoNeural` | 否 |
| `api` (public) | 硅基流动 `FunAudioLLM/CosyVoice2-0.5B` | ✅ SF key | 同上 | 是 |
| `custom` | 同上 + 用户上传的自定义音色 URI | ✅ SF key | 自定义 | 是 |

### 3.2 默认音色与角色
**当前仅开放一个内置角色**（`services/voice-role.config.ts`）：

| id | 名称 | 音色 ID | 风格 |
|---|---|---|---|
| `xiaoxiao` | 小晓 | `zh-CN-XiaoxiaoNeural` | 温柔催眠 |

`DEFAULT_ROLE_ID = 'xiaoxiao'`，`DEFAULT_VOICE_ID = 'zh-CN-XiaoxiaoNeural'`。

> 🔴 **配置规则**（来自 AGENTS.md）：其他音色（云希、小艺、云野、小诺）因稳定性问题暂不开放，恢复前需进行稳定性评估。

### 3.3 凭证配置位置
- **`edge-tts-proxy`（默认路径）**：**不需要任何环境变量**，完全无 Key 依赖
- **`get-api-key` + `voice-manager`**（SF 路径）：
  ```bash
  tcb fn config update get-api-key --env-vars 'SILICON_FLOW_API_KEY=sk-...'
  tcb fn config update voice-manager --env-vars 'SILICON_FLOW_API_KEY=sk-...'
  ```
  两个函数用**同一个 key**（SF 账户内的同一份密钥）。

### 3.4 调用入口
- 客户端工厂：`services/tts/factory.ts:createTTSProvider()`
- 三种 Provider 实现：`services/tts/providers/{cloud-edge-tts,siliconflow-public,siliconflow-custom}.provider.ts`
- Edge 代理：`cloudfunctions/edge-tts-proxy/index.js`
- 语音管理（仅 SF）：`cloudfunctions/voice-manager/index.js`，调 SF `/v1/uploads/audio/voice`、`/v1/audio/voice/deletions`、`/v1/audio/voice/list`

### 3.5 上线自检
- [ ] 默认走 cloud：`tcb fn log edge-tts-proxy --limit 3` 最近 3 条无 429/5xx
- [ ] 若启用 SF：`tcb fn log voice-manager --limit 3` 无失败
- [ ] `tcb fn log get-api-key --limit 3` 看到最近一次 TTS 取 key 的成功记录
- [ ] 小程序端发起 TTS 合成 → 真机听一段无杂音/卡顿

---

## 4. 运行时数据库配置（`system_config` 集合）

`cloudfunctions/getConfig/index.js` 第 55-68 行的 `DEFAULT_CONFIGS` 是缺省值，运行时会优先用 `system_config` 集合内的值覆盖：

| key | 类型 | 默认值 | 运营含义 |
|---|---|---|---|
| `token_expire_hours` | number | `24` | 登录态有效时长 |
| `default_daily_quota` | number | `5` | 免费用户每日配额 |
| `default_expire_days` | number | `15` | 兑换码默认有效期（天） |
| `max_story_length` | number | `800` | 单篇故事最大字数 |
| `paragraph_length` | number | `50` | LLM 输出分段字数阈值 |
| `llm_base_url` | string | `https://api.deepseek.com` | LLM 网关 |
| `llm_model` | string | `deepseek-chat` | LLM 模型名 |
| `llm_provider` | string | `deepseek` | LLM 提供商（`deepseek` / `siliconflow` / `tencent`） |
| `system_prompt` | string | （儿童故事专家长提示词） | LLM 系统提示词 |
| `custom_role_limit` | number | `5` | 用户自定义音色上限数量 |
| `member_daily_quota` | number | `10` | 会员每日配额 |
| `share_reward_bonus` | number | `5` | 分享奖励次数 |

### 如何修改
1. 微信开发者工具 → 云开发控制台 → 数据库
2. 进入 `system_config` 集合
3. 新增 / 更新 `{ key, value }` 形式的记录

或通过云函数（需有效 token）：
```javascript
wx.cloud.callFunction({
  name: 'getConfig',
  data: { setKey: 'member_daily_quota', setValue: 15, openid, token }
})
```

---

## 5. 部署与上线检查流程

### 5.1 云函数清单（14 个）
文件：`cloudbaserc.json`。按本章顺序了解哪些函数需要 Key：

| 云函数 | 必须配置的环境变量 | 备注 |
|---|---|---|
| `getOpenid` | — | 入门口 |
| `edge-tts-proxy` | — | 默认 TTS 路径无 Key |
| `getAuth` | — | 用户登录 |
| **`get-api-key`** | `AES_SHARED_KEY` + `DEEPSEEK_API_KEY` + `SILICON_FLOW_API_KEY` | LLM/SF 凭证下发 |
| `redeemCode` | — | 兑换码 |
| **`baidu-asr-key`** | `AES_SHARED_KEY` + `BAIDU_ASR_APPID` + `BAIDU_ASR_API_KEY` + `BAIDU_ASR_SECRET_KEY` | 百度 ASR 凭证下发 |
| `uploadLog` | — | 日志上报 |
| `queryLogs` | — | 日志查询 |
| `consumeQuota`（Event） | — | 配额扣减 |
| `checkMembership`（Event） | — | 会员校验 |
| `cleanExpiredData`（定时） | — | 每天 03:00 清理过期数据 |
| `analyzeUserData` | `ADMIN_OPENIDS` | 后台分析 |
| `voice-manager` | `SILICON_FLOW_API_KEY` | 自定义音色 CRUD |
| `migrate-membership` | — | 会员数据迁移 |

### 5.2 上线前 7 步
1. `tcb login` 登录
2. 一条命令配置 ASR 三件套 + SF/DeepSeek key + AES（§0 速查表）
3. `tcb fn config list <name>` 对每个有 envVars 的函数确认变量存在
4. 部署代码：`./deploy_all.sh`（默认走 `tcb fn code update`，**不会覆盖**已设置的 envVariables）
5. 写 `system_config` 数据库：`llm_provider` / `llm_model` / `llm_base_url` 当前默认值
6. 真机烟测：
   - 录音 → 识别出文字（验 ASR）
   - 文字生成故事 → 听 TTS（验 LLM+TTS）
   - 切换 provider 到另一个值（验运行时配置生效）
7. `tcb fn log <name> --limit 3` 看 ASR / LLM / TTS 三函数最近无 error

### 5.3 部署铁律（精简自 AGENTS.md）
- **单函数增量更新**用 `tcb fn code update <name> --dir <path>`，禁用 `tcb fn deploy`
- `code update` 会**覆盖**目标函数全部 envVariables；不确定先 `tcb fn config list` 看现状
- 新函数首次创建：`echo "y" | tcb fn deploy <name>`
- 批量：直接跑 `./deploy_all.sh`（已封装好预检查 + 错误聚合）

---

## 6. 已知风险与待办

### 6.1 `AES_SHARED_KEY` 已经硬编码进 git
- 文件：`cloudbaserc.json`（`baidu-asr-key`、`get-api-key` 两处）
- 文件：`cloudfunctions/baidu-asr-key/index.js:37`
- 风险：拿到这个 hex 的人可以伪造加密信道抓取 `BAIDU_ASR_*` / `DEEPSEEK_API_KEY` / `SILICON_FLOW_API_KEY`
- 建议：
  1. 上线前用项目内部 key 重新覆盖：
     ```bash
     openssl rand -hex 32   # 生成 64 字符 hex
     tcb fn config update baidu-asr-key --env-vars 'AES_SHARED_KEY=<新值>'
     tcb fn config update get-api-key --env-vars 'AES_SHARED_KEY=<新值>'
     ```
  2. 同步修改 `cloudfunctions/baidu-asr-key/index.js:37` 的 fallback 字符串（避免本地未配置时回落旧值）

### 6.2 客户端拿到百度 ASR 的 API_KEY / SECRET_KEY
- `baidu-asr-key` 返回加密凭证给客户端，**客户端解密后直连百度 API**（拿 access_token、识别都走客户端）
- `access_token` 缓存在 `wx.storage`，有效期通常 30 天
- 风险面：客户端包被反编译 → 抓出 key
- 建议：未来改为云函数代理识别（同 Edge TTS 模式），凭证不再下发客户端

### 6.3 客户端拿到 SiliconFlow API Key
- 同 §6.2，`get-api-key` 把 SF key 下发给客户端做语音合成
- 风险面同上
- 当前缓解：`voice-manager`（自定义音色 CRUD）已留在云函数侧

### 6.4 ~~文档与代码不一致（腾讯混元 model 名）~~ [已修复]
- ~~`docs/llm-provider-config.md` 写 `hy3-preview`~~
- 实际代码 `services/llm.stream.ts:213` 硬编码 `"hunyuan-v3"`
- 状态：已在 `docs/llm-provider-config.md` 中统一为 `hunyuan-v3`（commit 2baeb15）

### 6.5 `edge-tts-proxy` 无 token 鉴权 / 无后端限流
- 当前任何带 openid 的请求都能用，且 429 限流主要靠动态 UA 池
- 生产环境需补 token 校验和后端限流才能防滥用

### 6.6 缺一份 `.env.example`
- 仓库无环境变量模板文件，运营每次上线都要查一遍
- 建议补一份到仓库根，含 §0 全部变量和注释

### 6.7 `dev_pid=80001` 与 `BAIDU_ASR_URL=pro_api` 硬编码于客户端
- `services/asr.service.ts:53`（端点）、`services/asr.service.ts:310`（dev_pid）
- 若百度接口变更或升级需要发版客户端
- 建议：未来抽到 `system_config` 让云端控制，避免发版

---

## 7. 排障速查

| 现象 | 先查 |
|---|---|
| 录音没识别出文字 | `tcb fn log baidu-asr-key --limit 3` 看是否含 `creds not configured` |
| 故事生成停在开头 | `tcb fn log get-api-key --limit 3` / 客户端 `[LLMStream] api key reload failed` 日志 |
| TTS 出 429 | `tcb fn log edge-tts-proxy --limit 3` 看 UA 池是否耗尽 |
| 切换 provider 后没生效 | 确认 `system_config` 集合有该 `key`，且 `getConfig` 返回对象含新 value |
| 密钥更新后线上还有旧的 | 查 `wx.storage` 是否被覆盖，强制清除缓存；查 `tcb fn config list` 看 ENV 是否到位 |

---

## 附录 A：关键文件路径速查

| 关注点 | 路径 |
|---|---|
| 云函数部署清单 | `cloudbaserc.json` |
| 百度 ASR 服务（客户端） | `services/asr.service.ts` |
| 百度 ASR 云函数 | `cloudfunctions/baidu-asr-key/index.js` |
| LLM 流式服务 | `services/llm.stream.ts` |
| LLM 配置读取 | `services/story.generator.ts`、`services/session-manager.ts` |
| LLM 默认配置 | `cloudfunctions/getConfig/index.js` |
| API Key 下发云函数 | `cloudfunctions/get-api-key/index.js` |
| TTS 工厂 | `services/tts/factory.ts` |
| TTS Provider 实现 | `services/tts/providers/*.ts` |
| Edge TTS 代理云函数 | `cloudfunctions/edge-tts-proxy/index.js` |
| 语音管理云函数 | `cloudfunctions/voice-manager/index.js` |
| 内置音色角色配置 | `services/voice-role.config.ts` |
| 部署脚本 | `deploy_all.sh` |
| 日志规范 | `log-std.md`、`log-analysis.md` |
| 旧 LLM 切换文档（部分过期） | `docs/llm-provider-config.md` |
