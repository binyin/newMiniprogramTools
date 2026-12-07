# 用户端手机号校验实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在用户端"设置"页与"下单"页对手机号输入做严格格式校验：去全部空白 → 限数字 → 限 11 位 → 匹配 `^1[3-9]\d{9}$`；非空且不合法时输入框下方红字提示、按钮禁用、提交时弹 Toast 拦截。

**Architecture:** 抽公共工具 `miniprogram/utils/phone.js` 导出 `sanitizePhone` / `isValidPhone` / `PHONE_REGEX`；`setting.js` 与 `user/index.js` 复用，实时维护 `phoneError`，WXML 渲染红字，提交前再校验。

**Tech Stack:** 原生微信小程序 + Node 测试脚本（仅依赖 `assert`）。

## Global Constraints

- 北京时间 (UTC+8) 仍适用但与本任务无关；保持现有 AGENTS.md 约定。
- 不引入新依赖、不动云函数、不动管理员登录页、不修改既有未跟踪文件。
- 任务完成后必须 `git commit`，不写"其他必要修改"以外的代码。
- 测试脚本以 `[TEST_SUCCESS]` 行作为通过标志。

---

## File Structure

- Create `miniprogram/utils/phone.js` —— 公共清洗与校验函数。
- Modify `miniprogram/pages/user/setting.js` —— 引入 `phoneUtils`，维护 `phoneError`，保存前校验。
- Modify `miniprogram/pages/user/setting.wxml` —— 输入框下方加 `wx:if="{{phoneError}}"` 红字。
- Modify `miniprogram/pages/user/setting.wxss` —— 新增 `.input-error` 样式。
- Modify `miniprogram/pages/user/index.js` —— 同款引入与维护 `phoneError` / `phoneDisabled`，下单前校验。
- Modify `miniprogram/pages/user/index.wxml` —— 同款红字行。
- Modify `miniprogram/pages/user/index.wxss` —— 新增 `.input-error`（若已存在则复用；否则新增）。
- Create `tests/phone-utils-test.js` —— Node 单元测试。

---

### Task 1: 新增公共 phoneUtils 与单元测试

**Files:**
- Create: `miniprogram/utils/phone.js`
- Create: `tests/phone-utils-test.js`

**Interfaces:**
- Produces: `PHONE_REGEX = /^1[3-9]\d{9}$/`
- Produces: `sanitizePhone(raw: string|undefined|null): string`
- Produces: `isValidPhone(rawOrSanitized: string|undefined|null): boolean`

- [ ] **Step 1: 编写失败测试 `tests/phone-utils-test.js`**

```js
const assert = require('assert')
const { sanitizePhone, isValidPhone, PHONE_REGEX } = require('../miniprogram/utils/phone.js')

assert.strictEqual(sanitizePhone('  138 0013 8000  '), '13800138000', 'sanitize 应去除首尾与中间空格')
assert.strictEqual(sanitizePhone('a1b2c3'), '123', 'sanitize 应剔除字母')
assert.strictEqual(sanitizePhone('138001380001234'), '13800138000', 'sanitize 应截断到 11 位')
assert.strictEqual(sanitizePhone(' 138 0013 8000 abc '), '13800138000', 'sanitize 应同时去空格与字母')
assert.strictEqual(sanitizePhone('　138　0013　8000　'), '13800138000', 'sanitize 应去除全角空格')

assert.strictEqual(isValidPhone(''), true, '空字符串应合法')
assert.strictEqual(isValidPhone(' 138 0013 8000 '), true, '清洗后合法')
assert.strictEqual(isValidPhone('13800138000'), true, '11 位 1 开头第二位 3-9 应合法')
assert.strictEqual(isValidPhone('12345678901'), false, '第二位非 3-9 应非法')
assert.strictEqual(isValidPhone('12345'), false, '位数不足应非法')
assert.strictEqual(isValidPhone('1380013800a'), false, '清洗后仍不合法应非法')
assert.strictEqual(isValidPhone('23800138000'), false, '首位非 1 应非法')
assert.ok(PHONE_REGEX instanceof RegExp, 'PHONE_REGEX 应是正则')

console.log('[TEST_SUCCESS] 手机号工具函数校验通过')
```

- [ ] **Step 2: 运行测试，确认失败**

```bash
node --check tests/phone-utils-test.js && node tests/phone-utils-test.js
```

期望：`Error: Cannot find module '../miniprogram/utils/phone.js'`（模块未创建）。

- [ ] **Step 3: 实现 `miniprogram/utils/phone.js`**

```js
const PHONE_REGEX = /^1[3-9]\d{9}$/

function sanitizePhone(raw) {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/\D/g, '')
    .slice(0, 11)
}

function isValidPhone(rawOrSanitized) {
  const s = sanitizePhone(rawOrSanitized)
  return s.length === 0 || PHONE_REGEX.test(s)
}

module.exports = { sanitizePhone, isValidPhone, PHONE_REGEX }
```

- [ ] **Step 4: 重新运行测试，确认通过**

```bash
node --check miniprogram/utils/phone.js && node tests/phone-utils-test.js
```

期望：输出 `[TEST_SUCCESS] 手机号工具函数校验通过`。

- [ ] **Step 5: 提交**

```bash
git add miniprogram/utils/phone.js tests/phone-utils-test.js
git commit -m "feat(utils): add phone sanitize and validation helpers"
```

---

### Task 2: 设置页接入手机号校验

**Files:**
- Modify: `miniprogram/pages/user/setting.js`
- Modify: `miniprogram/pages/user/setting.wxml`
- Modify: `miniprogram/pages/user/setting.wxss`

**Interfaces:**
- Consumes: `sanitizePhone`, `isValidPhone`, `PHONE_REGEX`
- Produces: data 字段 `phoneError: boolean`；`saveProfile` 在 `phoneError===true` 时弹 Toast 并 return。

- [ ] **Step 1: 修改 `setting.js` 头部引入**

将 `setting.js:1` 后插入：

```js
const { sanitizePhone, isValidPhone, PHONE_REGEX } = require('../../utils/phone.js')
```

（保留原文件首行注释。）

- [ ] **Step 2: 重写 `onPhoneInput`**

将 `setting.js:85-90` 的 `onPhoneInput` 整段替换为：

```js
  onPhoneInput(e) {
    const phone = sanitizePhone(e.detail.value)
    this.setData({
      'userProfile.phone': phone,
      phoneError: phone.length > 0 && !PHONE_REGEX.test(phone)
    })
  },
```

- [ ] **Step 3: 在 `saveProfile` 顶部拦截**

将 `setting.js:92-100` 的 `saveProfile` 函数体开头（即 `const { nickname, avatarUrl, phone } = this.data.userProfile` 之后、`console.log` 之前）插入：

```js
    if (this.data.phoneError) {
      wx.showToast({ title: '请输入正确的 11 位手机号', icon: 'none' })
      return
    }
```

- [ ] **Step 4: `setting.wxml` 加红字**

定位到 `setting.wxml:15-16` 的 `<input class="info-input" type="number" ...>` 行，在其后新增：

```xml
        <view wx:if="{{phoneError}}" class="input-error">请输入正确的 11 位手机号</view>
```

- [ ] **Step 5: `setting.wxss` 新增样式**

在 `setting.wxss` 文件末尾新增：

```css
.input-error {
  color: #ff4d4f;
  font-size: 26rpx;
  margin-top: 8rpx;
}
```

- [ ] **Step 6: 语法检查**

```bash
node --check miniprogram/pages/user/setting.js
```

期望：无输出（通过）。

- [ ] **Step 7: 提交**

```bash
git add miniprogram/pages/user/setting.js miniprogram/pages/user/setting.wxml miniprogram/pages/user/setting.wxss
git commit -m "feat(user-setting): validate phone format"
```

---

### Task 3: 下单页接入手机号校验

**Files:**
- Modify: `miniprogram/pages/user/index.js`
- Modify: `miniprogram/pages/user/index.wxml`
- Modify: `miniprogram/pages/user/index.wxss`（仅当样式不存在）

**Interfaces:**
- Consumes: `sanitizePhone`, `isValidPhone`, `PHONE_REGEX`
- Produces: data 字段 `phoneError: boolean`；下单函数在 `phoneError===true` 时弹 Toast 并 return。

- [ ] **Step 1: 在 `index.js` 头部引入**

查找 `index.js` 中第一行 `const app = getApp()`（或类似入口），在其上方/附近添加：

```js
const { sanitizePhone, isValidPhone, PHONE_REGEX } = require('../../utils/phone.js')
```

如果文件已有 require 区，则合并到该区域顶部。

- [ ] **Step 2: 重写 `onPhoneInput`**

定位 `index.js` 中现存的 `onPhoneInput`（约 485 行附近），将函数体替换为：

```js
  onPhoneInput(e) {
    const phone = sanitizePhone(e.detail.value)
    this.setData({
      customerPhone: phone,
      phoneError: phone.length > 0 && !PHONE_REGEX.test(phone)
    })
  },
```

- [ ] **Step 3: 拦截下单函数**

定位提交订单的函数（搜索 `phone: phone || null` 附近的函数体，即 `index.js:319-377` 上下文中的 `submitOrder` 或类似名），在 `const phone = this.data.customerPhone || ''` 之后、组装 `wx.cloud.callFunction` 之前插入：

```js
    if (this.data.phoneError) {
      wx.showToast({ title: '请输入正确的 11 位手机号', icon: 'none' })
      return
    }
```

- [ ] **Step 4: `index.wxml` 加红字**

定位 `index.wxml:147-148` 的电话输入行（`<text class="input-label">电话</text>` 与 `<input ...>` 所在 `<view>` 块），在该 `<view>` 闭合标签之前新增：

```xml
        <view wx:if="{{phoneError}}" class="input-error">请输入正确的 11 位手机号</view>
```

- [ ] **Step 5: `index.wxss` 新增样式（若不存在）**

若 `index.wxss` 已存在 `.input-error`，跳过此步骤；否则在文件末尾新增：

```css
.input-error {
  color: #ff4d4f;
  font-size: 26rpx;
  margin-top: 8rpx;
}
```

- [ ] **Step 6: 语法检查**

```bash
node --check miniprogram/pages/user/index.js
```

期望：无输出（通过）。

- [ ] **Step 7: 提交**

```bash
git add miniprogram/pages/user/index.js miniprogram/pages/user/index.wxml miniprogram/pages/user/index.wxss
git commit -m "feat(user-order): validate phone format on checkout"
```

---

### Task 4: 最终验证

**Files:** 无新增。

- [ ] **Step 1: 全部回归测试**

```bash
node --check miniprogram/utils/phone.js \
  && node --check miniprogram/pages/user/setting.js \
  && node --check miniprogram/pages/user/index.js \
  && node tests/phone-utils-test.js \
  && node tests/menu-date-state-test.js \
  && node tests/menu-draft-state-test.js
```

期望：三次 `[TEST_SUCCESS]`，无 `node --check` 报错。

- [ ] **Step 2: 确认无未提交改动**

```bash
git status --short
```

期望：除已有的"未跟踪/已修改但与本任务无关"项外，无新增未跟踪文件（新增的 `phone.js`、`phone-utils-test.js` 已 commit）。

- [ ] **Step 3: 最终提交（如有遗漏）**

如 `git status` 显示还有未提交的本任务文件：

```bash
git add miniprogram/utils/phone.js tests/phone-utils-test.js \
        miniprogram/pages/user/setting.js miniprogram/pages/user/setting.wxml miniprogram/pages/user/setting.wxss \
        miniprogram/pages/user/index.js miniprogram/pages/user/index.wxml miniprogram/pages/user/index.wxss
git commit -m "chore(user): finalize phone validation rollout"
```

---

## Self-Review

- **Spec coverage:**
  - `sanitizePhone` 去空白 / 限数字 / 截断 → Task 1 实现 ✅
  - `isValidPhone` 空值合法 + `^1[3-9]\d{9}$` → Task 1 实现 ✅
  - 设置页实时校验 + 红字 + 保存拦截 → Task 2 ✅
  - 下单页实时校验 + 红字 + 下单拦截 → Task 3 ✅
  - 测试覆盖 → Task 1 测试 + Task 4 回归 ✅
- **Placeholder scan:** 无"TBD/TODO/稍后实现"等词；所有代码块完整。
- **Type/signature 一致性:** `sanitizePhone` / `isValidPhone` / `PHONE_REGEX` 在 Task 1 引入、Task 2 与 Task 3 一致引用；data 字段 `phoneError` 一致。