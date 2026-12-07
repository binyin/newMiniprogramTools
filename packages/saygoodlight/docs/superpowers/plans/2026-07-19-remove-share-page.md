# 删除独立分享页面实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除独立分享页面和主页分享入口，同时保留微信原生菜单分享、分享参数协议及接收逻辑。

**Architecture:** 主页继续作为系统分享的唯一发起页和分享卡落地页。删除独立页面的路由、模板、样式和页面控制器，并把旧页面 E2E 测试改为静态回归测试，验证页面不可达而系统分享方法仍存在。

**Tech Stack:** 微信小程序 WXML/JavaScript/JSON、Node.js、Vitest、TypeScript。

## Global Constraints

- 不改变 `onShareAppMessage`、`onShareTimeline`、`ShareQueryBuilder`、分享接收和分享奖励逻辑。
- 保留分享逻辑测试，不保留独立分享页面。
- 不增加新依赖，不创建替代分享页面或替代应用内分享按钮。
- 所有修改完成后运行项目现有测试和 TypeScript 检查。
- 完成实现后按项目规则提交 Git。

---

### Task 1: 建立页面移除回归测试

**Files:**
- Modify: `test/story-detail-make-story.e2e.test.js`
- Test: `test/story-detail-make-story.e2e.test.js`

**Interfaces:**
- Consumes: `app.json` 的 `pages` 数组、`pages/index/index.wxml` 和 `pages/index/index.js` 源码。
- Produces: 一个可直接用 Node.js 执行的静态回归测试，验证独立页面和主页入口已删除、系统分享逻辑保留。

- [ ] **Step 1: 将旧页面 E2E 改为静态失败测试**

用以下完整测试替换原文件内容：

```javascript
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const SHARE_DIR = path.join(ROOT, 'pages/share')

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function main() {
  const appConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const indexWxml = fs.readFileSync(path.join(ROOT, 'pages/index/index.wxml'), 'utf8')
  const indexJs = fs.readFileSync(path.join(ROOT, 'pages/index/index.js'), 'utf8')

  assert(!fs.existsSync(SHARE_DIR), 'pages/share 目录必须删除')
  assert(!appConfig.pages.includes('pages/share/share'), 'app.json 不得注册分享页')
  assert(!indexWxml.includes('share-icon'), '主页不得保留分享图标')
  assert(!indexWxml.includes('onTapShare'), '主页不得绑定独立分享页入口')
  assert(!/onTapShare\s*\(/.test(indexJs), '主页不得保留独立分享页跳转方法')
  assert(/onShareAppMessage\s*\(/.test(indexJs), '主页必须保留系统会话分享')
  assert(/onShareTimeline\s*\(/.test(indexJs), '主页必须保留系统朋友圈分享')
  assert(/ShareQueryBuilder\.build/.test(indexJs), '主页必须保留分享参数构建')
  assert(/\/pages\/index\/index/.test(indexJs), '分享卡必须继续落地主页')

  console.log('[TEST_SUCCESS] 独立分享页已删除，系统分享逻辑保留')
}

try {
  main()
} catch (error) {
  console.error('[TEST_FAILED]', error.message)
  process.exit(1)
}
```

- [ ] **Step 2: 运行测试并确认先失败**

Run: `node test/story-detail-make-story.e2e.test.js`

Expected: FAIL，错误为 `pages/share 目录必须删除`，证明测试覆盖当前尚未删除的页面。

- [ ] **Step 3: 提交测试基线**

```bash
git add test/story-detail-make-story.e2e.test.js
git commit -m "test(share): 覆盖独立分享页移除行为"
```

---

### Task 2: 删除独立页面和主页入口

**Files:**
- Modify: `app.json:2-6`
- Modify: `pages/index/index.wxml:3-12`
- Modify: `pages/index/index.js:329-349`
- Delete: `pages/share/share.js`
- Delete: `pages/share/share.json`
- Delete: `pages/share/share.wxml`
- Delete: `pages/share/share.wxss`
- Test: `test/story-detail-make-story.e2e.test.js`

**Interfaces:**
- Consumes: Task 1 的静态回归断言。
- Produces: 仅通过微信原生菜单调用 `onShareAppMessage()` 和 `onShareTimeline()` 的主页分享能力。

- [ ] **Step 1: 从页面注册表移除分享页**

将 `app.json` 的页面数组改为：

```json
"pages": [
  "pages/index/index",
  "pages/settings/settings"
],
```

- [ ] **Step 2: 从主页标题栏移除分享图标**

将 `pages/index/index.wxml` 标题栏改为：

```xml
<!-- 1. 标题栏：左设置 / 中标题 -->
<view class="header-minimal">
  <view class="icon-btn setting-icon" bindtap="toggleSettings">
    <image class="setting-icon-img" src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZ2h0PSI0OCIgaGVpZ2h0PSI0OCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiM4RkE4OUEiIHN0cm9rZS13aWR0aD0iMS44IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxjaXJjbGUgY3g9IjEyIiBjeT0iMTIiIHI9IjMiLz48cGF0aCBkPSJNMTkuNCAxNWExLjY1IDEuNjUgMCAwIDAgLjMzIDEuODJsLjA2LjA2YTIgMiAwIDEgMS0yLjgzIDIuODNsLS4wNi0uMDZhMS42NSAxLjY1IDAgMCAwLTEuODItLjMzIDEuNjUgMS42NSAwIDAgMC0xIDEuNTFWMjFhMiAyIDAgMCAxLTQgMHYtLjA5YTEuNjUgMS42NSAwIDAgMC0xLTEuNTEgMS42NSAxLjY1IDAgMCAwLTEuODIuMzNsLS4wNi4wNmEyIDIgMCAxIDEtMi44My0yLjgzbC4wNi0uMDZhMS42NSAxLjY1IDAgMCAwIC4zMy0xLjgyIDEuNjUgMS42NSAwIDAgMC0xLjUxLTFIM2EyIDIgMCAwIDEgMC00aC4wOWExLjY1IDEuNjUgMCAwIDAgMS41MS0xIDEuNjUgMS42NSAwIDAgMC0uMzMtMS44MmwtLjA2LS4wNmEyIDIgMCAxIDEgMi44My0yLjgzbC4wNi4wNmExLjY1IDEuNjUgMCAwIDAgMS44Mi4zM2gwYTEuNjUgMS42NSAwIDAgMCAxLTEuNTFWM2EyIDIgMCAwIDEgNCAwdi4wOWExLjY1IDEuNjUgMCAwIDAgMSAxLjUxaDBhMS42NSAxLjY1IDAgMCAwIDEuODItLjMzbC4wNi0uMDZhMiAyIDAgMSAxIDIuODMgMi44M2wtLjA2LjA2YTEuNjUgMS42NSAwIDAgMC0uMzMgMS44MnYwYTEuNjUgMS42NSAwIDAgMCAxLjUxIDFIMjFhMiAyIDAgMCAxIDAgNGgtLjA5YTEuNjUgMS42NSAwIDAgMC0xLjUxIDF6Ii8+PC9zdmc+" mode="aspectFit"></image>
  </view>
  <view class="header-title">{{displayTitle || 'Panda睡前故事'}}</view>
</view>
```

- [ ] **Step 3: 删除主页页面跳转方法**

从 `pages/index/index.js` 完整删除 `onTapShare()` 方法；不要修改 `onShareAppMessage()`、`onShareTimeline()` 或 `_refreshShareVoiceCache()`。

- [ ] **Step 4: 删除独立页面目录**

Run: `rm -rf -- pages/share`

Expected: `pages/share` 目录及四个页面文件被删除。

- [ ] **Step 5: 运行移除回归测试**

Run: `node test/story-detail-make-story.e2e.test.js`

Expected: PASS，并输出 `[TEST_SUCCESS] 独立分享页已删除，系统分享逻辑保留`。

- [ ] **Step 6: 运行分享逻辑测试**

Run: `npm test -- test/makestory-prompt-share.test.ts test/share-onload-query.test.ts test/share-receiver.test.ts test/share-voice-flow-e2e.test.ts test/session-manager-share.test.ts`

Expected: 所有指定测试 PASS；无找不到 `pages/share` 的错误。

- [ ] **Step 7: 运行完整自动测试**

Run: `npm test`

Expected: Vitest 测试全部 PASS。

- [ ] **Step 8: 运行 TypeScript 检查**

Run: `npx tsc --noEmit`

Expected: 命令退出码为 0，无 TypeScript 错误。

- [ ] **Step 9: 检查变更范围**

Run: `git status --short && git diff --check`

Expected: 仅包含计划中的页面、路由、主页入口和测试变更；`git diff --check` 无输出。

- [ ] **Step 10: 提交实现**

```bash
git add app.json pages/index/index.wxml pages/index/index.js pages/share test/story-detail-make-story.e2e.test.js
git commit -m "fix(share): 移除审核不通过的独立分享页"
```
