# Share 页 Prompt 编辑持久化

**Date:** 2026-07-13
**Status:** Draft
**Branch:** patch_ui
**Related Change:** `openspec/changes/share-to-story-detail`（已实施，B1-11 通过）

## 背景与目标

`pages/share` 已重构为「故事详情」页（B1-11），用户在 textarea 中可自由编辑 prompt。但当前存在持久化缺口：

- 用户编辑后**没有点「讲故事」按钮**直接关闭页面 → 编辑丢失
- 用户**点过「讲故事」但 navigateBack 失败** → 也丢
- 下次从主页 onTapShare 进入 share 页 → 拿到的 prompt 仍是 controller 内部 `lastPrompt`，不是用户上次编辑过的版本

修复目标：
1. 分享页编辑后离开（含点「讲故事」成功）必须把当前 prompt 持久化
2. 下次从主页 onTapShare 进入 share 页，**优先**回显用户上次编辑过的版本
3. **不**破坏现有 B1-11 已通过的隔离逻辑（分享页编辑不污染主页 `lastPrompt`）

## 范围

| 文件 | 改动 |
|---|---|
| `services/makestory.controller.ts` | 新增 2 个同步方法：`getStoredSharePrompt` / `saveStoredSharePrompt`（`saveStoredSharePrompt('')` 即清除语义） |
| `pages/share/share.js` | `onLoad` 增加 share_local_prompt 回落；`onHide` + `onUnload` 双兜底保存；`onTapMakeStory` 成功分支追加保险丝保存 |
| `pages/index/index.js` | `onTapShare` 构造 query 时优先 `controller.getStoredSharePrompt()`，缺则 fallback 到 `controller.getLastPrompt()` |
| `test/story-detail-make-story.e2e.test.js` | 新增 5-7 个断言验证持久化路径 |

**不改**：
- `services/session-manager.ts` 的 `saveLastPrompt` / `startSessionFromPrompt`
- `services/share-query.ts`
- `pages/share/share.{wxml,wxss}`
- 主页 `onShareAppMessage`（继续读 `controller.getLastPrompt()`，因为只有真正生成过的 prompt 才能 share）

## 数据存储

### Key

新增独立 storage key：

```
share_local_prompt
```

**不与 `lastPrompt` 共用**——避免污染主页 session。

### 写入语义

| 输入 | 行为 |
|---|---|
| 非空字符串 | `wx.setStorageSync('share_local_prompt', text)` |
| 空字符串 | `wx.removeStorageSync('share_local_prompt')`（清除） |

清除后下次读取返回 `''`/`null`。

## API 设计

挂在 `MakeStoryController` 上（与 `getLastPrompt` 同层、同步、同风格）。**只 2 个方法**（YAGNI：清除语义用 `saveStoredSharePrompt('')` 表达，不单独立 `clearStoredSharePrompt`）：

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

**注意**：直接挂在 controller，**不穿透 session-manager**——因为这 3 个方法不依赖 session state，纯 wx storage 操作。session-manager 仍保持干净。

**logger tag**：统一 `Controller`（与现有 `getLastPrompt` 同源）。

## 调用方改造

### 1. `pages/share/share.js`

#### onLoad (line 23-32)

```javascript
onLoad(options) {
  const optionPrompt = (options && options.prompt) ? decodeURIComponent(options.prompt) : ''
  const storedPrompt = (() => {
    try {
      const app = getApp()
      return (app && app.controller && typeof app.controller.getStoredSharePrompt === 'function')
        ? (app.controller.getStoredSharePrompt() || '')
        : ''
    } catch (e) {
      logger.warn('Share', 'getStoredSharePrompt failed', e, {})
      return ''
    }
  })()
  const finalPrompt = optionPrompt || storedPrompt
  // ...
  this.setData({
    prompt: finalPrompt.substring(0, MAX_PROMPT_LENGTH),
    fromOpenid
  })
  logger.info('Share', 'page onLoad', {
    promptLength: this.data.prompt.length,
    hasFromOpenid: !!fromOpenid,
    promptSource: optionPrompt ? 'options' : (storedPrompt ? 'storage' : 'empty')
  })
}
```

#### onHide + onUnload（新增两个生命周期钩子）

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
}
```

#### onTapMakeStory 成功分支（line 119 navigateBack 之前）

在原有 `logger.info('Share', 'onTapMakeStory success', ...)` 之后、 `wx.navigateBack({delta: 1})` 之前：

```javascript
try {
  this._persistPrompt()  // 保险丝：即便 controller.makeStory 成功也再写一次
} catch (e) {
  logger.warn('Share', 'post-success persist failed', e, { from: 'story-detail' })
}
```

**不**破坏原有 backup/restore lastPrompt 逻辑（line 86 / line 105-113）。

### 2. `pages/index/index.js`

#### onTapShare (line 411-423)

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
}
```

#### onShareAppMessage (line 566-574)

**不**改——保持只读 `controller.getLastPrompt()`，因为分享给朋友的 prompt 必须是「已经成功生成过的」。

## 数据流时序

### 场景 A：用户编辑 + 点「讲故事」成功

```
1. share.onLoad → 读 options.prompt（首次为空，则回落 share_local_prompt）
2. 用户输入 → onInputPrompt 更新 data.prompt（不入 storage）
3. 点击「讲故事」→ onTapMakeStory:
   a. 备份 lastPrompt
   b. controller.makeStory(prompt) → session-manager.saveLastPrompt(text)
   c. _persistPrompt() → share_local_prompt = prompt（保险丝）
   d. 恢复 lastPrompt
   e. navigateBack
4. share.onUnload → _persistPrompt()（再写一次，最稳）
```

### 场景 B：用户编辑 + 直接关闭（不点按钮）

```
1. share.onLoad → 读 options.prompt / share_local_prompt
2. 用户输入
3. 用户按左上角返回 / 切到后台 → onUnload / onHide 触发:
   _persistPrompt() → share_local_prompt = 当前 data.prompt
4. 下次主页 onTapShare → 读 share_local_prompt → 带回 share 页 onLoad
```

### 场景 C：share 编辑 + 主页刷新页面

```
1. 主页 onTapShare → controller.getStoredSharePrompt() 非空 → 构造 query.prompt = stored
2. 主页 navigateTo share 页 → options.prompt = stored
3. share.onLoad → options.prompt 非空 → 直接用它，**不**再读 storage（避免重复）
4. 用户可继续编辑；onUnload → saveStoredSharePrompt(新值)
```

## 不破坏的现有逻辑

| 现有逻辑 | 状态 |
|---|---|
| `pages/share/share.js` `onTapMakeStory` 内 `backup/restore lastPrompt`（line 86 / line 105-113） | **保留** |
| `services/session-manager.ts` `startSessionFromPrompt` 内 `saveLastPrompt`（line 420） | **保留** |
| `services/session-manager.ts` `saveLastPrompt` / `getLastPrompt` 公共 API | **保留** |
| `services/makestory.controller.ts` 现有 `getLastPrompt` | **保留** |
| 主页 `onShareAppMessage` 读 `getLastPrompt` | **保留** |
| 接收方路径 `_handleShareEntry` + `controller.makeStory({type:'shared',...})` | **保留** |
| B1-11 已通过的 18 个断言 | **继续通过** |

## 测试

### 单元测试（vitest）

不新增单元测试——controller 的 3 个新方法是纯 wx storage 封装，集成测试覆盖即可。

### E2E 测试（test/story-detail-make-story.e2e.test.js）

新增 5 个断言（编号接 B1-11 现有 18 个之后）：

| # | 断言 | 验证 |
|---|---|---|
| 10.1 | share onLoad 时 `options.prompt` 为空且 `share_local_prompt` 非空 → `data.prompt` = stored | 选项回落逻辑正确 |
| 10.2 | share onLoad 时 `options.prompt` 非空 → `data.prompt` = options（**不**读 storage） | 选项优先逻辑正确 |
| 10.3 | share onInputPrompt 后触发 `onUnload`，`wx.getStorageSync('share_local_prompt')` 等于编辑值 | onUnload 写入生效 |
| 10.4 | share 输入清空后 onUnload，`wx.getStorageSync('share_local_prompt')` 不存在（被 removeStorageSync） | 空值 = 清除语义 |
| 10.5 | index onTapShare 时 share_local_prompt 非空 → 路由 url 含 `prompt=` 等于 share_local_prompt | 主页优先 stored |
| 10.6 | index onTapShare 时 share_local_prompt 为空但 controller.lastPrompt 非空 → 路由 url 含 lastPrompt 值 | fallback 正常 |
| 10.7 | B1-11 断言 8.1（恢复 lastPrompt）继续通过 | 不破坏 backup/restore |
| 10.8 | B1-11 断言 5.1（隔离）继续通过 | 不破坏 prompt 污染防护 |

### 回归测试

| 测试 | 期望 |
|---|---|
| `test/makestory-normal-flow.e2e.test.js`（B1-03） | Phase 1-6 继续 PASS（Phase 5/7 的 tag 期望过时问题与本改动无关，不在本 PR 修复） |
| `test/story-detail-make-story.e2e.test.js`（B1-11） | 现有 18 + 新增 7 全部通过 |
| vitest A 类 10 文件 129 case | 全部 PASS |

## 错误处理

| 场景 | 处理 |
|---|---|
| `controller` 未 ready（onTapMakeStory / onLoad 早期） | 可选链 + `logger.warn`，不阻塞页面渲染；onLoad 时回落为空（分享页仍能正常进入） |
| `wx.setStorageSync` 抛异常（容量满 / 隐私授权未开） | `_persistPrompt` 内 try/catch + `logger.warn`，不影响主流程 |
| `wx.removeStorageSync` 抛异常（key 不存在） | 静默 catch + warn，不影响主流程 |
| `decodeURIComponent` 失败 | 沿用现有 fallback（options.prompt 为空时回落 storage） |

## 风险评估

| 风险 | 等级 | 缓解 |
|---|---|---|
| 主页看到分享页编辑过的 prompt（用户预期 vs 实现） | 中 | 设计上 B1「stored 优先」是用户主动确认的；onShareAppMessage 仍读 lastPrompt 保护分享给朋友的语义 |
| onHide + onUnload 双写性能开销 | 低 | 同步 wx storage，1ms 内 |
| 旧版本用户升级后 storage 中残留旧 lastPrompt 被当 stored 误用 | 低 | key 不同，物理隔离；不存在迁移问题 |
| controller 未 ready 时 share 页 onLoad 读到空 | 中 | 设计明确接受：未 ready = 空，由 onLoad 选项回落逻辑兜底；用户可手动编辑 |

## 实施顺序

1. `services/makestory.controller.ts` 新增 3 个方法 + logger
2. `pages/share/share.js` onLoad 改造 + 新增 onHide / onUnload / `_persistPrompt`
3. `pages/share/share.js` onTapMakeStory 成功分支加保险丝
4. `pages/index/index.js` onTapShare 改造
5. 测试：B1-11 e2e 追加 7 断言 → 跑 vitest + B1-11 → 跑 B1-03 回归
6. git commit（保持 patch_ui 单 commit 习惯）
7. git push origin patch_ui

## 不在范围内（deferred）

- 多设备同步（云端存储 share_local_prompt）— 当前设计是本地 wx storage
- 历史编辑记录（保留 N 个 prompt 历史）— 用户未要求
- 跨用户分享时携带编辑版本（接收方看到的还是 lastPrompt）— 设计上保持原样
- 自动保存防抖（每 500ms 写一次）— 用户明确要求 onUnload/onHide + 成功分支三时机，不引入 debounce