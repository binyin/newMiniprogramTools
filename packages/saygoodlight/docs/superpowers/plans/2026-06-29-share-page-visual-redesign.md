# Share Page 视觉重设计 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `pages/share` 分享配置页从"纯黑白对比极简风"调整为"低饱和暖灰风"（对齐设置页 #1C1C1E 卡片风格），加强选中态对比，保持极简布局

**Architecture:** 仅样式层重设计。`.wxss` 调整颜色 token 与选中态样式；`.wxml` 在 `.checkbox` 内加一个对勾 view。业务逻辑（`.js`）零改动。`share-query.ts` 与云函数不动。

**Tech Stack:** 微信小程序 WXML/WXSS

## Global Constraints

- 仅改 `pages/share/share.wxss` 与 `pages/share/share.wxml` 两个文件
- `pages/share/share.js` 不动
- 颜色严格对齐设置页：`#1C1C1E` (卡片) / `#2C2C2E` (item) / `#0A84FF` (选中/CTA) / `#8E8E93` (iOS 三级灰)
- 单个函数不超过 40 行（约束来自 AGENTS.md）
- 完成后必须 git 提交
- 必须在 patch_ui 分支实施（AGENTS.md 规定设计改动走 patch_ui）

---

## 任务清单

### Task 1: 切换到 patch_ui 分支并创建 worktree（如果在 worktree 环境）

**Files:** 无

- [ ] **Step 1: 确认当前在 main_dev 切到 patch_ui**

```bash
cd /data/work/idear/saygoodlight
git status --short
git branch --show-current
```

如果当前不是 main_dev，先 `git checkout main_dev && git pull`。

- [ ] **Step 2: 切到 patch_ui 分支**

```bash
git fetch origin
git checkout patch_ui
git pull origin patch_ui
```

如果 patch_ui 不存在：

```bash
git checkout -b patch_ui
git push -u origin patch_ui
```

- [ ] **Step 3: 提交准备确认**

```bash
git log --oneline -3
git status
```

预期：HEAD 在 patch_ui 或新分支上，工作区状态包含 share 视觉重设计文档（已 commit）。

---

### Task 2: 重写 share.wxss 颜色与选中态

**Files:**
- Modify: `pages/share/share.wxss`

**完整重写内容**（覆盖原文件 165 行）：

- [ ] **Step 1: 备份当前 share.wxss**

```bash
cp pages/share/share.wxss /tmp/share.wxss.bak
```

- [ ] **Step 2: 写入新版 share.wxss**

写入 `pages/share/share.wxss`：

```css
/* 沉浸式低饱和暖灰底色（对齐 settings.wxss） */
page {
  background-color: #000000;
  background-image: linear-gradient(to bottom, #1C1C1E 0%, #000000 60px);
  background-repeat: no-repeat;
  color: #F2F2F7;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
  box-sizing: border-box;
}

.container {
  min-height: 100vh;
  padding: 80rpx 48rpx 120rpx 48rpx;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

/* ==========================================
   重点 1：头部
   ========================================== */
.header {
  margin-bottom: 100rpx;
}

.title {
  font-size: 44rpx;
  font-weight: 600;
  letter-spacing: -1px;
  color: rgba(255, 255, 255, 0.95);
}

.subtitle {
  font-size: 26rpx;
  color: rgba(235, 235, 245, 0.55);
  margin-top: 12rpx;
}

/* ==========================================
   重点 2：视觉核心（输入区卡片化）
   ========================================== */
.central-section {
  flex: 1;
  margin-bottom: 80rpx;
}

.prompt-input {
  background: #1C1C1E;
  border-radius: 24rpx;
  padding: 32rpx;
  position: relative;
}

.prompt-textarea {
  width: 100%;
  font-size: 38rpx;
  line-height: 1.7;
  color: #ffffff;
  min-height: 200rpx;
}

.prompt-counter {
  font-size: 22rpx;
  color: rgba(235, 235, 245, 0.30);
  margin-top: 24rpx;
  font-variant-numeric: tabular-nums;
}

/* ==========================================
   重点 3：底部控制台（卡片化）
   ========================================== */
.control-panel {
  background: #1C1C1E;
  border-radius: 32rpx;
  padding: 12rpx 32rpx;
  margin-bottom: 60rpx;
}

.voice-section {
  margin: 24rpx 0;
  border-bottom: 0.5px solid rgba(255, 255, 255, 0.08);
  padding-bottom: 28rpx;
}

.voice-slider {
  white-space: nowrap;
  width: 100%;
}

.voice-item {
  display: inline-block;
  padding: 12rpx 32rpx;
  border-radius: 100rpx;
  background: #2C2C2E;
  margin-right: 16rpx;
  transition: all 0.25s ease;
  border: 1px solid transparent;
  min-width: 144rpx;
  text-align: center;
}

.voice-item.active {
  background: rgba(10, 132, 255, 0.15);
  border-color: #0A84FF;
}

.voice-item.active .voice-name {
  color: #ffffff;
  font-weight: 500;
}

.voice-name {
  font-size: 26rpx;
  color: #8E8E93;
}

/* ==========================================
   权限开关行
   ========================================== */
.checkbox-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 0 24rpx 0;
}

.checkbox-row.disabled {
  opacity: 0.35;
}

.checkbox-label {
  font-size: 28rpx;
  color: rgba(235, 235, 245, 0.55);
}

.checkbox {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  border: 2rpx solid rgba(235, 235, 245, 0.4);
  position: relative;
  transition: all 0.2s ease;
}

.checkbox.checked {
  background: #0A84FF;
  border-color: #0A84FF;
  border-radius: 50%;
}

.checkmark {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  color: #ffffff;
  font-size: 24rpx;
  line-height: 1;
  font-weight: 700;
}

/* ==========================================
   重点 4：终点操作
   ========================================== */
.footer {
  text-align: center;
}

.share-btn {
  background: #ffffff;
  color: #000000;
  border-radius: 100rpx;
  font-size: 30rpx;
  font-weight: 600;
  padding: 24rpx 0;
  letter-spacing: 0.5px;
  margin-bottom: 20rpx;
}

.share-btn::after {
  border: none;
}

.hint {
  font-size: 22rpx;
  color: rgba(235, 235, 245, 0.40);
}
```

- [ ] **Step 3: 验证无语法错误**

```bash
wc -l pages/share/share.wxss
```

预期：约 170 行。

- [ ] **Step 4: 提交样式**

```bash
cd /data/work/idear/saygoodlight
git add pages/share/share.wxss
git commit -m "style(share): 切换到低饱和暖灰风，对齐设置页 #1C1C1E"
```

---

### Task 3: 在 share.wxml 的 checkbox 内加对勾

**Files:**
- Modify: `pages/share/share.wxml`

- [ ] **Step 1: 定位 checkbox 元素**

```bash
grep -n "checkbox" /data/work/idear/saygoodlight/pages/share/share.wxml
```

预期找到这一行：
```
<view class="checkbox {{ allowSave ? 'checked' : '' }}"></view>
```

- [ ] **Step 2: 改为带对勾的版本**

在 `pages/share/share.wxml` 中，找到 `<view class="checkbox {{ allowSave ? 'checked' : '' }}"></view>`，改为：

```xml
<view class="checkbox {{ allowSave ? 'checked' : '' }}">
  <view class="checkmark" wx:if="{{ allowSave }}">✓</view>
</view>
```

- [ ] **Step 3: 验证修改**

```bash
grep -A 2 "checkbox {{ allowSave" /data/work/idear/saygoodlight/pages/share/share.wxml
```

预期看到对勾 view 在内。

- [ ] **Step 4: 提交结构**

```bash
cd /data/work/idear/saygoodlight
git add pages/share/share.wxml
git commit -m "feat(share): checkbox 选中时显示对勾"
```

---

### Task 4: 视觉验收

**Files:** 无（手动验收）

- [ ] **Step 1: 确认 share.js 未被改动**

```bash
cd /data/work/idear/saygoodlight
git diff --stat HEAD~2..HEAD
```

预期：仅 `share.wxml` + `share.wxss` 改动，`share.js` 不在 diff 列表中。

- [ ] **Step 2: 启动 IDE 模拟器**

```bash
cli  # 打开微信开发者工具
```

加载项目后导航到 `pages/share/share` 页面。

- [ ] **Step 3: 逐项核验**

按设计文档验收清单逐项核验：
- [ ] 背景非纯黑，整体为 #1C1C1E 灰系 + 顶部 60px 渐变
- [ ] 中央输入框在 #1C1C1E 卡片内
- [ ] 选中的 voice-item 是 #0A84FF 蓝边框 + 浅蓝底
- [ ] 选中的 checkbox 是 #0A84FF 蓝底 + 白色 ✓ 对勾
- [ ] 5-6 个声音时横向可滑动（创建 5-6 个测试声音验证）
- [ ] 默认音色时复选框置灰（opacity 0.35）且不可点

- [ ] **Step 4: 截图存档（可选）**

如有需要，在 IDE 模拟器中截 2-3 张图保存到 `docs/superpowers/screenshots/share-redesign-*.png`。

---

## 完成

实施完成后：
- patch_ui 分支包含 2 个新 commit（样式 + 结构）
- 验收清单全部通过
- 如有问题，向用户报告具体差异

**Next step:** 在真机上验证（设置页和分享页色温一致性）
