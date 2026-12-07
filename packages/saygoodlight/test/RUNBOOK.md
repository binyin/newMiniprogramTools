# 测试运行操作手册 (Test RUNBOOK)

> 本文档基于 `test/` 目录摸底编写，包含：
> - §1 测试清单与分类
> - §2 必要性分析与去重建议
> - §3 用例覆盖分析
> - §4 运行建议（何时跑哪些）
> - §5 实际操作步骤
> - §6 已知问题与维护建议
>
> 摸底日期：2026-06-07

---

## §1 测试清单与分类

测试目录共 **23 个测试文件（A类）+ 13 个测试文件（B类）+ 4 个基础设施文件**，按运行方式分为 3 大类。C 类过期文件已于 2026-06-20 清理（见 §C）。

> **用例编号体系**：每个 B 类真实模拟器测试文件头均标注编号 `B1-XX`/`B2-XX`，便于追溯和识别。

### A. 自动跑（`npm test` 触发，vitest 模式，23 个）

`vitest.config.ts` 的 `include` 规则是 `test/**/*.test.ts`，**只跑 .ts 文件**。

#### A1. 顶级 .test.ts（前端服务单测，10 个）

| 文件 | 行数 | it() | 测什么 | 最后改 |
|---|---:|---:|---|---|
| `audioQueue.test.ts` | 207 | 16 | AudioQueueManager 播放队列、回调 | 6-06 |
| `logger-core.test.ts` | 222 | 16 | logger 率限、分块、条目构建 | 5-22 |
| `logger-user-action.test.ts` | 677 | 43 | logUserAction 业务日志、AppState 枚举 | 6-07 |
| `makestory-controller.test.ts` | 24 | 2 | Controller 包装层（极简）| 6-07 |
| `makestory-prompt-share.test.ts` | 34 | 7 | share query 编解码 | 6-07 |
| `makestory-short-prompt.test.ts` | 228 | 15 | makeStory 短文本拒绝（新增）| 6-07 |
| `session-manager.test.ts` | 196 | 17 | SessionManager 状态机、ASR/playStory | 6-07 |
| `startup-logs.test.ts` | 318 | 13 | 启动日志序列、规范 | 6-06 |
| `story-session.test.ts` | 114 | 7 | StorySession 单元（极简）| 5-20 |
| `upload-log.test.ts` | 147 | 18 | uploadLog 云函数纯逻辑 | 5-22 |

#### A2. 云函数子目录 .test.ts（13 个，按云函数名分组）

| 文件 | it() | 测什么 | 最后改 |
|---|---:|---|---|
| `baidu-asr-key/index.test.ts` | 7 | 百度 ASR key 获取 | 5-27 |
| `checkMembership/index.test.ts` | 8 | 会员检查 | 5-27 |
| `consumeQuota/index.test.ts` | 5 | 配额消费 | 5-27 |
| `edge-tts-proxy/index.test.ts` | 12 | TTS 代理 | 5-27 |
| `edge-tts-proxy/rate-limit.test.ts` | 24 | TTS 限流 | 5-27 |
| `get-api-key/index.test.ts` | 8 | API key 获取 | 5-27 |
| `getAuth/index.test.ts` | 5 | 鉴权 | 5-31 |
| `getConfig/index.test.ts` | 6 | 配置读取 | 5-27 |
| `getOpenid/index.test.ts` | 4 | openid 获取 | 5-27 |
| `migrate-membership/index.test.ts` | 10 | 会员数据迁移 | 6-20 |
| `redeemCode/index.test.ts` | 6 | 兑换码 | 5-27 |
| `uploadLog/index.test.ts` | 9 | 日志上传 | 5-27 |
| `voice-manager/index.test.ts` | 19 | 声音克隆管理 | 6-20 |

**A 分类小结**：覆盖了 12 个云函数 + 主要前端服务，共 ~300 个 it()，**`npm test` 一条命令全跑**。

---

### B. 手动跑（依赖 IDE/云函数，13 个）

**不会**被 `npm test` 触发，需要单独 `node` 启动。

#### B1. Automator（依赖 IDE 端口 9420，8 个）

| 编号 | 文件 | 测什么 | 时长 | 备注 |
|---|---|---|:---:|---|
| B1-01 | `startup-automator.test.js` | 启动日志序列 11 关键点 | ~35s | 启动链路必跑 |
| B1-02 | `makestory-e2e.auto.test.js` | makeStory 穿透沙箱跑通 | ~60s | 精简版，LLM+TTS 耗时验证 |
| B1-03 | `makestory-normal-flow.e2e.test.js` | makeStory 7 阶段断言 | ~60s | 结构化，TTS 目录冲突回归(c42e89a) |
| B1-04 | `makestory-playback-control.test.js` | 播放控制(暂停/恢复/中断) | ~120s | 中断生成+新故事链路 |
| B1-05 | `subtitle-display.auto.test.js` | 字幕显示区连接性验证 | ~35s | Data Dump + NPM 依赖检查 |
| B1-06 | `subtitle-optimization.test.js` | whisper-zone 330rpx 像素 | ~35s | DOM query 精确像素验证 |
| B1-07 | `settings.test.js` | 设置页元素检查 | ~35s | 关键 CSS 选择器存在性 |
| B1-08 | `audio_test.js` | 录音驱动故事生成 | ~60s | 依赖云存储录音文件 |
| B1-09 | `makestory-longpress-interrupt.test.js` | 长按录音打断播放→新故事能播放 | ~90s | AudioQueueManager per-session 隔离，验证 offXxx 正确解绑 |
| B1-10 | `upload-voice-timing.e2e.test.js` | 自定义角色上传每阶段耗时 | ~45s | 直调云函数 PCM 链路，输出 processMs/sfMs/totalMs 用于优化热点分析 |

#### B2. TCB 调用（依赖 `tcb` CLI + 云环境，5 个）

| 编号 | 文件 | 测什么 | 备注 |
|---|---|---|---|
| B2-01 | `cloudfunction-integration.test.js` | 全链路 10 步云函数集成 | getAuth→10步顺序调用所有鉴权函数 |
| B2-02 | `cloudfunction-real.test.js` | edge-tts-proxy 冒烟 | 正常/空/speed=0.8 真实验证 |
| B2-03 | `integration.test.js` | story 多场景(6种prompt) | 含内容过滤、空输入default |
| B2-04 | `quota-tdd.test.js` | 会员额度 TDD | 需先配 member_daily_quota=9，含 DB 清理 |
| B2-05 | `story-mock.test.js` | 故事生成基础 | 固定提示词验证 code/title/text |

**B 分类小结**：13 个文件，总时长 ~10-15 分钟。

---

### C. 过期/废弃（已于 2026-06-20 清理）✅

> **已删除**：共 19 个文件
> - `test/unit/`（13 个）— 自定义 describe/it CommonJS，3 周+ 未维护
> - `test/ui/`（6 个，含 check-homepage.js）— automator 早期版本，被 B1 替代
> - `ai_test_runner.js`（项目根）— 引用不存在路径 `miniprogram/app.json`

清理理由：
1. `npm test` 不跑这些
2. 3 周以上未维护
3. 自定义 test 框架与 vitest 脱节
4. 部分源文件已删除/重构

---

### D. 基础设施（4 个）

| 文件 | 作用 |
|---|---|
| `wx-mock.ts` | 微信 `wx` 全局对象 mock |
| `setup.ts` | vitest 全局 beforeEach/afterEach |
| `wx-auto.sh` | 启动 IDE 脚本（项目根 `/usr/local/bin/wx-auto.sh` 是主版本）|
| `AGENTS.md` | 测试铁律（connect 模式、data over UI、超时）|

---

## §2 必要性分析与去重建议

### 2.1 重复覆盖（建议合并）

#### 重叠 1: "prompt<7字拒绝" 被测 3 次

| 文件 | 覆盖粒度 |
|---|---|
| `makestory-controller.test.ts:14` | 1 个 it()：status=Idle |
| `session-manager.test.ts:169` | 1 个 it()：onError 被调 + status=Idle |
| `makestory-short-prompt.test.ts` | **15 个 it()** 覆盖 5 个分组（输入/trim/副作用/resume/消息）|

**建议**：
- `makestory-short-prompt.test.ts` 是**超集**，已包含前两个文件的覆盖能力
- 可在合适时机删 `makestory-controller.test.ts:14` 和 `session-manager.test.ts:169-178` 整组
- 短期保留：不动，避免一次改动太大

#### 重叠 2: logger 跨 3 个文件

| 文件 | it() | 关注点 |
|---|---:|---|
| `logger-core.test.ts` | 16 | 率限、批缓冲、条目构建（纯函数）|
| `logger-user-action.test.ts` | 43 | 业务日志、AppState、上下文完整性 |
| `startup-logs.test.ts` | 13 | 启动日志序列 |

**建议**：
- 三个文件关注点不重叠（核心 vs 业务 vs 启动序列），**保留**
- 重点关注：`logger-user-action.test.ts` 是项目最大单测文件（677 行），值得保留作回归基线

#### 重叠 3: makeStory e2e 并存

| 文件 | 行数 | 风格 |
|---|---:|---|
| `makestory-e2e.auto.test.js` | 108 | 穿透沙箱一次跑通（精简）|
| `makestory-normal-flow.e2e.test.js` | 324 | 7 阶段分项断言（结构化）|

**建议**：
- 短期并存 — 用户正在重构前者，先不动
- 长期：合并为一个，按"分阶段断言"重写

### 2.2 极简测试（建议补强）

#### `makestory-controller.test.ts`（24 行，2 个 it()）

只测了 makeStory < 7 字符 + >= 7 字符两个**最浅**的 case，**没有覆盖**：
- setCredentials / preload / startRecording / stop / pause / resume / playStory / getLastPrompt / getStatus / getAudioUrls / updateSpeed / updateBgmRatio / destroy / updateCallbacks

**建议**：至少补强以下 5 个：
- `controller.setCredentials` 后 makeStory 透传新凭证
- `controller.playStory({ audioUrls: [] })` 不创建 session
- `controller.pause/resume` 透传到 manager
- `controller.getLastPrompt` 读 storage
- `controller.updateCallbacks` 替换 manager 回调

#### `story-session.test.ts`（114 行，7 个 it()）

只测了状态初始值和 create 时的回调注入，**没有覆盖**：
- 状态机转换（Generating→Playing→Complete）
- pause/resume/destroy
- onError 路径
- TTS 失败的 fallback

**建议**：本文件可考虑**降级**为 `story-session.smoke.test.ts`（冒烟），把状态机测试合并到 `session-manager.test.ts` 或新 `makestory-session.test.ts`。

### 2.3 过时测试（已于 2026-06-20 清理 ✅）

已删除 19 个过期文件：

| 目录 | 文件数 | 删除原因 |
|------|:---:|---|
| `test/unit/` | 13 | 自定义 `describe/it` CommonJS，`npm test` 不跑，3 周+ 未维护，引用已删除源文件 |
| `test/ui/` | 6 | automator 早期版本，与 B1 测试重复 |
| `ai_test_runner.js` (根) | 1 | 引用不存在的 `miniprogram/app.json` |

如需恢复其中某些用例，应先迁移到 `test/<service>.test.ts` vitest 格式。

---

## §3 用例覆盖分析

### 3.1 核心业务路径覆盖矩阵

| 业务路径 | 单元覆盖 | 集成覆盖 | e2e 覆盖 |
|---|---|---|---|
| **ASR 录音→识别** | session-manager.test ✓ | - | startup-automator ✓ |
| **makeStory 文字入口** | makestory-short-prompt ✓ makestory-controller ✓ | - | makestory-normal-flow ✓ makestory-e2e.auto ✓ |
| **LLM 流式生成** | - ❌ | - ❌（已删，需新建） | - |
| **TTS 音频生成** | - ❌ | - | makestory-normal-flow ✓ (间接) |
| **TTS 目录并发** | - ❌ | - | ❌（已修但无回归）|
| **音频播放队列** | audioQueue.test ✓ | - | makestory-normal-flow ✓ |
| **分享链接 makeStory** | makestory-prompt-share ✓ | - | - ❌ |
| **启动链路日志** | startup-logs ✓ logger-user-action ✓ | - | startup-automator ✓ |
| **云函数 (12个)** | test/<name>/index.test.ts ✓ | cloudfunction-integration ✓ | - |
| **会员/配额** | checkMembership.consumeQuota test ✓ + migrate-membership ✓ | quota-tdd.test.js ✓ | - |
| **声音克隆** | voice-manager ✓ | - | - |
| **UI 像素** | - | - | subtitle-display, subtitle-optimization ✓ |

### 3.2 覆盖缺口（建议补）

| 缺口 | 风险等级 | 建议 |
|---|---|---|
| **LLM 流式生成**无 vitest 单测 | 高 | 新建 `test/llm.stream.test.ts`（需从 LLM 服务源码重写，原 unit/ 已删）|
| **TTS 服务** 无 vitest 单测 | 中 | 至少覆盖：目录并发（已修 bug 回归）、单次失败重试、多次失败熔断 |
| **TTS 目录并发** 无回归测试 | 高 | 必补 P1 #16（c42e89a 修复）|
| **makeStory 中断旧 session** 无 | 中 | 补 P0 #5（连续 makeStory）|
| **LLM IGNORE** 无 | 中 | 补 P0 #9 |
| **状态机转换序列** 无 | 中 | 补 P2 #20 |
| **分享链接 e2e** 无 | 中 | 加一条 `share-link-makeStory.e2e.test.js` (B1 系列) |
| **声音克隆 e2e** 无 | 低 | 加一条 `voice-manager.e2e.test.js` (B1 系列) |

---

## §4 运行建议

### 4.1 按场景的运行组合

| 场景 | 命令 | 耗时 | 通过标准 |
|---|---|---:|---|
| **提交前 (pre-commit)** | `npm test` | ~30s | 全绿 |
| **本地开发 (单测调试)** | `npm run test:watch -- <pattern>` | 即时 | 当前文件全绿 |
| **PR 验收 (CI 必跑)** | `npm test` + `node test/startup-automator.test.js` | ~70s | 全绿 |
| **发布前 (发版冒烟)** | A 全跑 + B 全跑 | ~15min | 全绿 + IDE 日志无 ERROR |
| **紧急修复 (Bug 验证)** | 仅跑该 bug 相关单测 + 必要的 e2e | 1-3min | 绿 |

### 4.2 CI 集成建议

最小化 CI 配置（已具备条件）：
```yaml
# 1. Node 单测（必跑）
- run: npm test
- run: npx vitest run --reporter=verbose

# 2. e2e（建议但非必跑，需 GUI 环境）
- run: /usr/local/bin/wx-auto.sh /data/work/idear/saygoodlight
- run: sleep 15
- run: node test/makestory-e2e.auto.test.js
- run: node test/startup-automator.test.js

# 3. 云函数冒烟（按需，建议每日一次）
- run: node test/cloudfunction-integration.test.js
```

### 4.3 pre-commit hook 建议

```bash
#!/bin/sh
# .git/hooks/pre-commit
npm test -- --bail=1
```

`--bail=1` 遇第一个失败立即停，节省时间。

### 4.4 清理记录（已于 2026-06-20 完成 ✅）

| 删除目标 | 文件数 | 状态 |
|---|---|---|
| `test/unit/*` | 13 | ✅ 已删 |
| `test/ui/*` | 6 | ✅ 已删 |
| `ai_test_runner.js` | 1 | ✅ 已删 |

**共清理 19 个过期文件**。如需恢复，参考 git 历史 `git log --oneline -- test/unit test/ui ai_test_runner.js`。

---

## §5 实际操作步骤

### 5.1 本地开发（日常）

```bash
# 进入项目根
cd /data/work/idear/saygoodlight

# 1. 跑所有 vitest 单测（30s 左右）
npm test

# 2. 跑单个文件（开发调试）
npx vitest run test/makestory-short-prompt.test.ts

# 3. 跑单个 describe
npx vitest run -t "短文本拒绝"

# 4. watch 模式
npm run test:watch
```

### 5.2 启动 IDE（automator 测试前置）

```bash
# 推荐：使用系统脚本启动（connect 模式友好）
/usr/local/bin/wx-auto.sh /data/work/idear/saygoodlight

# 等 IDE 就绪（看到控制台打印"项目打开成功"）
sleep 12

# 验证端口
ss -tlnp | grep 9420
```

### 5.3 跑 e2e（automator 类）

```bash
# 1. 确保 IDE 已启动
ss -tlnp | grep 9420 || /usr/local/bin/wx-auto.sh /data/work/idear/saygoodlight
sleep 12

# 2. 跑单个 e2e
node test/makestory-normal-flow.e2e.test.js

# 3. 跑启动链路 e2e
node test/startup-automator.test.js

# 4. 看日志
tail -f debug/debug.log
```

### 5.4 跑云函数 TCB 测试

```bash
# 前置：tcb CLI 已登录
tcb login

# 跑云函数集成
node test/cloudfunction-integration.test.js

# 跑配额 TDD（先确保云配置 member_daily_quota=9）
node test/quota-tdd.test.js
```

### 5.5 一键跑全部（推荐脚本）

可在 `scripts/run-all-tests.sh` 封装：

```bash
#!/bin/bash
set -e
cd /data/work/idear/saygoodlight

echo "===== 1. vitest 单元测试 ====="
npm test

echo "===== 2. 启动 IDE ====="
/usr/local/bin/wx-auto.sh /data/work/idear/saygoodlight
sleep 15

echo "===== 3. 启动链路 e2e ====="
node test/startup-automator.test.js

echo "===== 4. makeStory 正常流程 e2e ====="
node test/makestory-normal-flow.e2e.test.js

echo "===== 5. makeStory 穿透沙箱 e2e ====="
node test/makestory-e2e.auto.test.js

echo "===== 6. 字幕显示 e2e ====="
node test/subtitle-display.auto.test.js

echo "===== 7. 设置页 e2e ====="
node test/settings.test.js

echo "✅ 全部测试通过"
```

---

## §6 已知问题与维护建议

### 6.1 已知问题

1. ~~**`ai_test_runner.js` / `test/unit/` / `test/ui/`** — 已于 2026-06-20 清理~~ ✅
3. **e2e 测试靠 IDE console 日志** — 任何日志格式改动（如 log-std.md）都会破坏 e2e 断言
4. **没有 e2e 失败时的截图/录屏** — 建议加 `miniProgram.screenshot()` 保存到 `debug/`
5. **TTS 目录并发 bug (c42e89a) 没有自动化回归** — 必须在 e2e 中显式断言

### 6.2 维护建议

1. **每加一个新云函数 = 同步加一个 `test/<funcname>/index.test.ts`**
2. **每改一个 service = 同步更新对应 test**（特别留意 `services/tts.service.ts`, `services/session-manager.ts`）
3. **每修一个 bug = 必须加 1 个回归 it()**（不允许"修了但没测"）
4. **e2e 必须有 `process.exit(0/1)` 硬性熔断**（已在 AGENTS.md 写明）
5. **每加 1 个 e2e = 在本 RUNBOOK 表格登记**（不要让 e2e 默默增长）

### 6.3 待办（优先级 P0/P1/P2）

| P | 任务 | 状态 |
|---|---|---|
| P0 ✅ | 删 `test/unit/` + `test/ui/` + `ai_test_runner.js` | 已完成 (2026-06-20) |
| P0 | 修复 `npm test` 14 文件失败（云函数 mock 异常）| 待执行 |
| P0 | 补 TTS 目录并发回归测试（c42e89a 回归）| 待执行 |
| P1 | 新建 `test/llm.stream.test.ts`（LLM 流式生成 vitest 单测）| 待执行 |
| P1 | 补 Controller 层包装测试（setCredentials / updateCallbacks）| 待执行 |
| P1 | 补 LLM IGNORE 路径回归测试 | 待执行 |
| P2 | 补状态机转换序列测试 | 待执行 |
| P2 | 补 makeStory 连续调用打断测试 | 待执行 |
| P2 | 合并 makestory-e2e.auto.test.js 和 makestory-normal-flow.e2e.test.js | 待执行 |

---

## 附录 A: 文件清单速查

```
test/
├── AGENTS.md                              # 测试铁律
├── wx-mock.ts                             # wx 全局 mock
├── setup.ts                               # vitest setup
├── wx-auto.sh                             # IDE 启动脚本
│
│  ── A 类（自动跑，npm test）──
├── audioQueue.test.ts                     A1
├── logger-core.test.ts                    A1
├── logger-user-action.test.ts             A1
├── makestory-controller.test.ts           A1
├── makestory-prompt-share.test.ts         A1
├── makestory-short-prompt.test.ts         A1 (新增)
├── session-manager.test.ts                A1
├── startup-logs.test.ts                   A1
├── story-session.test.ts                  A1
├── upload-log.test.ts                     A1
├── baidu-asr-key/index.test.ts            A2
├── checkMembership/index.test.ts          A2
├── consumeQuota/index.test.ts             A2
├── edge-tts-proxy/index.test.ts           A2
├── edge-tts-proxy/rate-limit.test.ts      A2
├── get-api-key/index.test.ts              A2
├── getAuth/index.test.ts                  A2
├── getConfig/index.test.ts                A2
├── getOpenid/index.test.ts                A2
├── migrate-membership/index.test.ts       A2 (新增 6-20)
├── redeemCode/index.test.ts               A2
├── uploadLog/index.test.ts                A2
├── voice-manager/index.test.ts            A2 (新增 6-20)
│
│  ── B 类（手动跑，依赖 IDE/云）──
├── cloudfunction-integration.test.js      B2
├── cloudfunction-real.test.js             B2
├── integration.test.js                    B2
├── quota-tdd.test.js                      B2
├── story-mock.test.js                     B2
├── audio_test.js                          B2
├── makestory-e2e.auto.test.js             B1
├── makestory-normal-flow.e2e.test.js      B1 (新增)
├── startup-automator.test.js              B1
├── subtitle-display.auto.test.js          B1
├── subtitle-optimization.test.js          B1
├── settings.test.js                       B1
├── makestory-playback-control.test.js     B1
│
│  ── C 类（已于 2026-06-20 清理 ✅）──
│   (test/unit/ 13 files, test/ui/ 6 files, ai_test_runner.js — 已删除)
```

---

## 附录 B: 快速决策表

| 我想... | 用这个 |
|---|---|
| 跑所有单测 | `npm test` |
| 跑某个文件 | `npx vitest run test/X.test.ts` |
| 跑某个用例 | `npx vitest run -t "name"` |
| 跑 e2e | `node test/X.e2e.test.js`（需 IDE 9420）|
| 跑云函数 TCB | `node test/cloudfunction-*.test.js`（需 tcb 登录）|
| 看测试铁律 | `test/AGENTS.md` |
| 删过期测试 | 已完成 (2026-06-20) — 清理了 19 个文件 |
| 补回归测试 | 看 §3.2 |
| 设置 CI | 看 §4.2 |
| 排查测试 | 看 §6.1 |
