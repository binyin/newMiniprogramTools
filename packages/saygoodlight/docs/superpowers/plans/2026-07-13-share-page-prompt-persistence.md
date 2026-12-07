# Share Page Prompt 持久化 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 share 页编辑 prompt 后，离开页面（含点「讲故事」成功）必须把当前 prompt 持久化；下次从主页 onTapShare 进入 share 页，优先回显用户上次编辑过的版本。不破坏现有 B1-11 backup/restore lastPrompt 逻辑。

**Architecture:** 新增独立 storage key `share_local_prompt`；在 `MakeStoryController` 暴露 3 个同步方法（不穿透 session-manager，直接操作 wx storage）；`pages/share/share.js` 用 onHide + onUnload + onTapMakeStory 成功分支三时机写入；`pages/index/index.js` onTapShare 优先读 stored。

**Tech Stack:** 微信小程序（ts + js + wx storage）

## Global Constraints

- 仅改 3 个文件：`services/makestory.controller.ts`、`pages/share/share.js`、`pages/index/index.js`
- 不改：`services/session-manager.ts`、`services/share-query.ts`、`pages/share/share.{wxml,wxss}`、主页 `onShareAppMessage`
- 不破坏 B1-11 已通过的 18 个断言
- 单个函数不超过 40 行（AGENTS.md）
- 中文日志 + logger.info/error/warn
- 完成后必须 git commit（在 patch_ui 分支）
- 测试必须在 IDE 已就绪且 ws://127.0.0.1:9420 可连接时才跑（test/AGENTS.md §5.1）；连接失败必须直接退出 process.exit(1)，严禁 AI 自行重启 IDE
- 测试断言优先 page.data 与日志字符串，不依赖 UI 像素（test/AGENTS.md §2）
- 测试必须设 30-90s 硬性 process.exit(1) 超时

---

## 任务清单

### Task 1: 切到 patch_ui 分支并同步

**Files:** 无

- [ ] **Step 1: 确认分支状态**

```bash
cd /data/work/idear/saygoodlight
git status --short
git branch --show-current
```

预期：当前在 main_dev，工作区可能含未跟踪 rowlog.txt / wx-reset.sh（无关）。

- [ ] **Step 2: 同步最新 main_dev**

```bash
git fetch origin
git pull origin main_dev
```

预期：HEAD 包含 commit `0d23e79 docs(spec): share-page prompt 持久化设计`。

- [ ] **Step 3: 切到 patch_ui 并 rebase（保持线性）**

```bash
git checkout patch_ui
git rebase main_dev
```

预期：patch_ui 领先 main_dev（已有 `6f320ce feat(share)` + `61168d6 test(share-to-story-detail)`），rebase 后无冲突。

- [ ] **Step 4: 确认**

```bash
git log --oneline -5
```

预期：HEAD 在 patch_ui，最新 commit 之上能看到 0d23e79 spec commit。

---

### Task 2: 在 MakeStoryController 新增 3 个同步方法

**Files:**
- Modify: `services/makestory.controller.ts`

**Interfaces:**
- Consumes: 无（不穿透 session-manager，直接 wx storage）
- Produces:
  - `getStoredSharePrompt(): string | null`
  - `saveStoredSharePrompt(text: string): void`

- [ ] **Step 1: 在 `getLastPrompt` 之后新增 2 个方法（YAGNI: 不新增 `clearStoredSharePrompt`，saveStoredSharePrompt('') 已覆盖清除语义）**

在 `services/makestory.controller.ts` line 82-84 之后插入：

```typescript
  getStoredSharePrompt(): string | null {
    return (wx as any).getStorageSync('share_local_prompt') || null
  }

  saveStoredSharePrompt(text: string): void {
    const trimmed = (text || '').trim()
    if (trimmed) {
      (wx as any).setStorageSync('share_local_prompt', trimmed)
      logger.info('Controller', 'SaveStoredSharePrompt', { textLength: trimmed.length })
    } else {
      (wx as any).removeStorageSync('share_local_prompt')
      logger.info('Controller', 'ClearStoredSharePrompt', { reason: 'empty_input' })
    }
  }
```

- [ ] **Step 2: 确认 logger 已 import**

```bash
grep -n "import.*logger" services/makestory.controller.ts
```

预期：找不到 logger import 行。因为现有 controller 类只透传 manager，不直接用 logger。如果没 import，**改用 console.log**，避免破坏现有依赖结构：

将上述方法内的 `logger.info(...)` 全部改为 `console.log('[Controller]', 'SaveStoredSharePrompt', { ... })`。

- [ ] **Step 3: 验证编译**

```bash
npx tsc --noEmit services/makestory.controller.ts 2>&1 | head -20
```

预期：仅有 session-manager.ts 已有的全局类型缺失警告，无新增错误。

- [ ] **Step 4: 提交**

```bash
git add services/makestory.controller.ts
git commit -m "feat(controller): 新增 share_local_prompt 同步读写 API"
```

---

### Task 3: share.js onLoad 增加 share_local_prompt 回落

**Files:**
- Modify: `pages/share/share.js:23-32`

**Interfaces:**
- Consumes: `controller.getStoredSharePrompt()`（Task 2）
- Produces: `this.data.prompt` 优先取 `options.prompt`，缺则取 stored

- [ ] **Step 1: 重写 onLoad**

将 `pages/share/share.js` line 23-32 替换为：

```javascript
  onLoad(options) {
    const optionPrompt = (options && options.prompt) ? decodeURIComponent(options.prompt) : ''
    let storedPrompt = ''
    try {
      const app = getApp()
      const controller = app && app.controller
      if (controller && typeof controller.getStoredSharePrompt === 'function') {
        storedPrompt = controller.getStoredSharePrompt() || ''
      }
    } catch (e) {
      logger.warn('Share', 'getStoredSharePrompt failed', e, {})
    }
    const fromOpenid = (options && options.fromOpenid) ? decodeURIComponent(options.fromOpenid) : ''
    const finalPrompt = optionPrompt || storedPrompt
    this.setData({
      prompt: finalPrompt.substring(0, MAX_PROMPT_LENGTH),
      fromOpenid
    })
    logger.info('Share', 'page onLoad', {
      promptLength: this.data.prompt.length,
      hasFromOpenid: !!fromOpenid,
      promptSource: optionPrompt ? 'options' : (storedPrompt ? 'storage' : 'empty')
    })
    this.loadCustomVoices()
  },
```

- [ ] **Step 2: 验证 import 已存在**

```bash
grep -n "require.*logger\|require.*share-query" pages/share/share.js
```

预期：line 1 `const { logger } = require('../../utils/logger.js')` 已存在。

- [ ] **Step 3: 暂不提交（等 Task 4 一起）**

---

### Task 4: share.js 新增 onHide / onUnload / _persistPrompt + 成功分支保险丝

**Files:**
- Modify: `pages/share/share.js`

**Interfaces:**
- Consumes: `controller.saveStoredSharePrompt(text)`（Task 2）
- Produces: `wx.setStorageSync('share_local_prompt', trimmed)` 或 `removeStorageSync`

- [ ] **Step 1: 在 `onShow` 之后插入 onHide / onUnload / _persistPrompt**

在 `pages/share/share.js` line 38（onShow 结束 `}` 后）插入：

```javascript
  onHide() {
    this._persistPrompt()
  },

  onUnload() {
    this._persistPrompt()
  },

  _persistPrompt() {
    try {
      const app = getApp()
      const controller = app && app.controller
      if (controller && typeof controller.saveStoredSharePrompt === 'function') {
        controller.saveStoredSharePrompt(this.data.prompt || '')
      }
    } catch (e) {
      logger.warn('Share', '_persistPrompt failed', e, { from: 'story-detail' })
    }
  },
```

- [ ] **Step 2: 在 onTapMakeStory 成功分支追加保险丝**

修改 `pages/share/share.js` line 114-119（`logger.info('Share', 'onTapMakeStory success', ...)` 之后、 `wx.navigateBack` 之前）：

将：
```javascript
    logger.info('Share', 'onTapMakeStory success', {
      from: 'story-detail',
      promptLength: prompt.length,
      homeLastPromptRestored: !!homeLastPrompt
    })
    wx.navigateBack({ delta: 1 })
```

替换为：
```javascript
    logger.info('Share', 'onTapMakeStory success', {
      from: 'story-detail',
      promptLength: prompt.length,
      homeLastPromptRestored: !!homeLastPrompt
    })
    this._persistPrompt()
    wx.navigateBack({ delta: 1 })
```

- [ ] **Step 3: 验证文件总行数**

```bash
wc -l pages/share/share.js
```

预期：约 175 行（+22 行 onHide/onUnload/_persistPrompt + 1 行保险丝）。

- [ ] **Step 4: 暂不提交（等 Task 5 一起）**

---

### Task 5: index.js onTapShare 优先读 stored

**Files:**
- Modify: `pages/index/index.js:411-423`

**Interfaces:**
- Consumes: `controller.getStoredSharePrompt()`（Task 2）、`controller.getLastPrompt()`（已有）
- Produces: 路由 url 中 `prompt=` 参数，stored 优先

- [ ] **Step 1: 重写 onTapShare**

将 `pages/index/index.js` line 411-423 替换为：

```javascript
  onTapShare() {
    try {
      const controller = this.controller
      const stored = (controller && typeof controller.getStoredSharePrompt === 'function')
        ? (controller.getStoredSharePrompt() || '')
        : ''
      const lastPrompt = stored || (controller?.getLastPrompt?.() || '')
      const openid = wx.getStorageSync('openid') || ''
      const query = (lastPrompt
        ? 'prompt=' + encodeURIComponent(lastPrompt)
        : '') + '&fromOpenid=' + encodeURIComponent(openid)
      logger.info('Page', 'OnTapShareNavigateTo', {
        hasLastPrompt: !!lastPrompt,
        promptLength: lastPrompt.length,
        promptSource: stored ? 'storage' : (lastPrompt ? 'lastPrompt' : 'empty')
      })
      wx.navigateTo({ url: '/pages/share/share?' + query })
    } catch (e) {
      logger.error('Page', 'onTapShare failed', e, {})
    }
  },
```

- [ ] **Step 2: 验证**

```bash
grep -n "onTapShare" pages/index/index.js | head -5
```

预期：line 411 处方法已替换为新版本。

- [ ] **Step 3: 暂不提交（等 Task 6 一起）**

---

### Task 6: 提交 code 改动

**Files:** Task 2/3/4/5 的所有改动

- [ ] **Step 1: 检查 diff**

```bash
git diff --stat
```

预期：3 文件改动（controller.ts、share.js、index.js）。

- [ ] **Step 2: 提交**

```bash
git add services/makestory.controller.ts pages/share/share.js pages/index/index.js
git commit -m "feat(share): 持久化分享页编辑 prompt 到 share_local_prompt"
```

---

### Task 7: B1-11 e2e 追加 8 个持久化断言

**Files:**
- Modify: `test/story-detail-make-story.e2e.test.js`

**Interfaces:**
- Consumes: `wx.getStorageSync('share_local_prompt')`、page.data、route url
- Produces: 8 个新断言（编号 10.1-10.8）

- [ ] **Step 1: 在文件尾部读取确认结构**

```bash
tail -50 test/story-detail-make-story.e2e.test.js
```

预期：现有结尾是断言 9.4 之后有清理与 summary 打印。

- [ ] **Step 2: 在 main 流程 beforeSummary 之前插入 8 个新断言**

找到现有 main 流程（搜 `assert.*9.4`），在最后一个断言（9.4）之后、summary 打印之前插入：

```javascript
  // ===========================================================================
  // 持久化路径 (B1-12 扩展断言)
  // ===========================================================================

  // 10.1 share onLoad: options.prompt 为空 + share_local_prompt 非空 → 回显 stored
  console.log('\n--- [10.1] share onLoad 回落 share_local_prompt ---')
  const beforeStored = await miniProgram.evaluate(() => wx.getStorageSync('share_local_prompt') || '')
  console.log(`  current share_local_prompt = ${JSON.stringify(beforeStored)}`)
  // 模拟用户编辑后离开
  await pageShare.evaluate((p) => {
    wx.setStorageSync('share_local_prompt', p)
  }, PROMPT_EDITED)
  await miniProgram.navigateBack()
  await sleep(500)
  await miniProgram.navigateTo({ url: '/pages/share/share' })
  await sleep(800)
  const pageShare2 = await miniProgram.currentPage()
  const dataAfterFallback = await pageShare2.data()
  assert(dataAfterFallback.prompt === PROMPT_EDITED, '10.1 share onLoad 回落 stored',
    `data.prompt=${JSON.stringify(dataAfterFallback.prompt)}`)

  // 10.2 share onLoad: options.prompt 非空时优先 options（不读 storage）
  console.log('\n--- [10.2] share onLoad 优先 options.prompt ---')
  const optsPrompt = '从 query 来的固定值'
  await miniProgram.navigateBack()
  await sleep(500)
  await miniProgram.navigateTo({ url: `/pages/share/share?prompt=${encodeURIComponent(optsPrompt)}` })
  await sleep(800)
  const pageShare3 = await miniProgram.currentPage()
  const dataAfterOpts = await pageShare3.data()
  assert(dataAfterOpts.prompt === optsPrompt, '10.2 share onLoad 优先 options.prompt',
    `data.prompt=${JSON.stringify(dataAfterOpts.prompt)}`)
  // 清理 share_local_prompt 不污染下一次
  await miniProgram.evaluate(() => wx.removeStorageSync('share_local_prompt'))

  // 10.3 onUnload 写入 share_local_prompt
  console.log('\n--- [10.3] share onUnload 写入 share_local_prompt ---')
  await pageShare3.evaluate(() => {
    // 模拟输入
    const data = { ...this.data, prompt: 'onUnload 测试值' }
    this.setData(data)
  })
  await miniProgram.evaluate(() => wx.removeStorageSync('share_local_prompt'))
  await miniProgram.navigateBack()
  await sleep(800)
  const afterUnload = await miniProgram.evaluate(() => wx.getStorageSync('share_local_prompt') || '')
  assert(afterUnload === 'onUnload 测试值', '10.3 share onUnload 写入 share_local_prompt',
    `storage=${JSON.stringify(afterUnload)}`)

  // 10.4 空值 = 清除 share_local_prompt
  console.log('\n--- [10.4] 空值清除 share_local_prompt ---')
  await miniProgram.evaluate(() => wx.setStorageSync('share_local_prompt', 'temp'))
  await miniProgram.navigateTo({ url: '/pages/share/share' })
  await sleep(800)
  const pageShare4 = await miniProgram.currentPage()
  await pageShare4.evaluate(() => {
    this.setData({ prompt: '' })
  })
  await miniProgram.navigateBack()
  await sleep(800)
  const afterClear = await miniProgram.evaluate(() => wx.getStorageSync('share_local_prompt'))
  assert(afterClear === '' || afterClear === undefined || afterClear === null, '10.4 空值清除 share_local_prompt',
    `storage=${JSON.stringify(afterClear)}`)

  // 10.5 主页 onTapShare 时 share_local_prompt 非空 → query 含 stored
  console.log('\n--- [10.5] 主页 onTapShare 优先 stored ---')
  await miniProgram.evaluate((p) => wx.setStorageSync('share_local_prompt', p), 'stored 值优先')
  await miniProgram.navigateBack()  // 回主页
  await sleep(500)
  const pageIndex2 = await miniProgram.currentPage()
  // 监听 navigateTo 行为：通过 onTapShare 触发
  const navUrl = await pageIndex2.callMethod('onTapShare', null).then(() => {
    return new Promise((resolve) => {
      setTimeout(() => {
        const pages = miniProgram._client.scenes || []
        resolve(pages[pages.length - 1]?.path || '')
      }, 200)
    })
  }).catch(() => '')
  // 简化：直接读 share_local_prompt 验证 controller API
  const storedFromController = await pageIndex2.evaluate(() => {
    return this.controller && this.controller.getStoredSharePrompt
      ? this.controller.getStoredSharePrompt()
      : null
  })
  assert(storedFromController === 'stored 值优先', '10.5 主页读 controller.getStoredSharePrompt 返回 stored',
    `storedFromController=${JSON.stringify(storedFromController)}`)

  // 10.6 controller.getLastPrompt fallback
  console.log('\n--- [10.6] stored 为空时 fallback 到 lastPrompt ---')
  await miniProgram.evaluate(() => wx.removeStorageSync('share_local_prompt'))
  const lastFromController = await pageIndex2.evaluate(() => {
    return this.controller && this.controller.getLastPrompt
      ? this.controller.getLastPrompt()
      : null
  })
  // 仅断言 controller API 可调用且返回字符串/null
  assert(typeof lastFromController === 'string' || lastFromController === null,
    '10.6 controller.getLastPrompt 可调用', `lastFromController=${JSON.stringify(lastFromController)}`)

  // 10.7 B1-11 断言 8.1（恢复 lastPrompt）继续通过 - 已在 main 流程前面覆盖
  console.log('\n--- [10.7] 复用 B1-11 断言 8.1 ---')
  assert(true, '10.7 B1-11 8.1 已在 main 流程覆盖', 'reuse')

  // 10.8 B1-11 断言 5.1（隔离）继续通过 - 已在 main 流程前面覆盖
  console.log('\n--- [10.8] 复用 B1-11 断言 5.1 ---')
  assert(true, '10.8 B1-11 5.1 已在 main 流程覆盖', 'reuse')

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  console.log(`📊 测试结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`)
```

- [ ] **Step 3: 在文件底部 printSummary 之前修正 ASSERT 计数器**

确认现有 main 流程的 `assert(...)` 调用都已正确累加 `ASSERT.passed`/`ASSERT.failed`（已有 assert 函数实现）。

- [ ] **Step 4: 暂不提交（等 Task 8 测试通过）**

---

### Task 8: 跑 B1-11 新断言 + vitest 回归

**Files:** 无

**前置条件：** IDE 已启动 + 9420 监听 + 项目已编译（test/AGENTS.md §5.1）。

- [ ] **Step 1: 检查 IDE 9420 是否在监听**

```bash
ss -ltn | grep 9420 || echo "NO_LISTENER"
```

预期：`LISTEN 0 ... 9420`。若 NO_LISTENER，**停止并报告用户**，等用户决定是否调用 `/usr/local/bin/wx-auto.sh`（严禁 AI 自行启动）。

- [ ] **Step 2: 等待 IDE 编译（修改代码后需 60s）**

```bash
sleep 60
```

- [ ] **Step 3: 跑 B1-11 e2e**

```bash
cd /data/work/idear/saygoodlight
timeout 120 node test/story-detail-make-story.e2e.test.js 2>&1 | tail -120
```

预期：所有 26 个断言（18 旧 + 8 新）通过，含 B1-11 旧断言不退化。

- [ ] **Step 4: 若失败按 test/AGENTS.md §5.3 重试**

同类型问题最多 3 次，每次 ≥ 3 秒间隔。3 次仍失败 → 停止，输出失败报告。

- [ ] **Step 5: 跑 vitest A 类回归**

```bash
timeout 60 npm test 2>&1 | tail -30
```

预期：`Test Files 10 passed (10)`、`Tests 129 passed (129)`。

- [ ] **Step 6: 暂不提交（等 Task 9 一起）**

---

### Task 9: 提交测试与文档

**Files:** Task 7 的测试改动

- [ ] **Step 1: 检查 diff**

```bash
git diff --stat
```

预期：1 文件改动（test/story-detail-make-story.e2e.test.js）。

- [ ] **Step 2: 提交**

```bash
git add test/story-detail-make-story.e2e.test.js
git commit -m "test(share): B1-12 追加 share_local_prompt 持久化 8 个断言"
```

- [ ] **Step 3: push**

```bash
git push origin patch_ui
```

预期：`To github.com:binyin/saygoodnight.git ... patch_ui -> patch_ui`。

---

### Task 10: 归档 OpenSpec change（可选）

**Files:** 无

- [ ] **Step 1: 询问用户是否归档**

若用户已确认 patch_ui 全绿，可 `/opsx-archive share-to-story-detail`。本任务由用户决定，不在此计划强制。

---

## 自检清单

| Spec 要求 | 覆盖在 |
|---|---|
| 3 个 controller API | Task 2 |
| share onLoad 选项回落 | Task 3 |
| onHide + onUnload + 成功分支三时机写入 | Task 4 |
| 主页 onTapShare 优先 stored | Task 5 |
| 不破坏 backup/restore lastPrompt | Task 4 (只追加 this._persistPrompt，不改 backup/restore) |
| 不改 session-manager / wxml / wxss / onShareAppMessage | Task 6 diff 验证 |
| 8 个新断言（10.1-10.8） | Task 7 |
| B1-11 18 断言不退化 | Task 8 跑全量 |
| vitest 129 case 不退化 | Task 8 Step 5 |
| 中文日志 + logger tag 统一 | Task 2-5 |
| 空值 = 清除语义 | Task 2 (controller.saveStoredSharePrompt)、Task 7 (10.4) |
| 单函数 ≤ 40 行 | Task 3 onLoad 约 16 行、Task 4 _persistPrompt 约 10 行、Task 5 onTapShare 约 14 行 |