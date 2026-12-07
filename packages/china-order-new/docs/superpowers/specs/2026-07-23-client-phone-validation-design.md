# 用户端手机号格式校验

- 日期：2026-07-23
- 范围：客户端（用户端）"设置"页 + "下单"页手机号输入
- 不在范围内：管理员登录页、`saveUser` / `createOrder` 云函数

## 背景

现状：
- `pages/user/setting.wxml:15-16` 设置页有 `type="number"` 手机号输入框，`setting.js:85-90` 只做"非数字剔除 + 截到 11 位"，无格式校验。
- `pages/user/index.wxml:147-148` 下单页有相同模式电话输入，`index.js:319-377` 直接读 `customerPhone` 写入订单。
- 手机号"选填"，空字符串允许。

问题：用户可以输入 5 位、6 位甚至"12345abc"残留的非数字 + 字母被剔除后形成无效号码，并被保存 / 写入订单。

## 目标

- 输入过程中即时清洗：去全部空白、保留数字、限制 11 位。
- 清洗后非空且不合法时，输入框下方红字提示"请输入正确的 11 位手机号"。
- 提交（保存 / 下单）时若仍有错，再 `wx.showToast` 提示并阻断。
- 空值始终允许。

## 规则

- 清洗：`sanitizePhone(raw)` = `String(raw||'').replace(/\s+/g,'').replace(/\D/g,'').slice(0,11)`
  - 去除全部空白（含首尾、中间、全角空格 `\s`）
  - 仅保留数字
  - 截断到 11 位
- 合法性：`isValidPhone(sanitized)` = `^1[3-9]\d{9}$`
  - 空字符串 → 合法（选填）
  - 非空：必须 11 位、以 1 开头、第二位为 3-9

## 架构

新增 `miniprogram/utils/phone.js`：

```js
const PHONE_REGEX = /^1[3-9]\d{9}$/

function sanitizePhone(raw) {
  return String(raw || '').replace(/\s+/g, '').replace(/\D/g, '').slice(0, 11)
}

function isValidPhone(rawOrSanitized) {
  const s = sanitizePhone(rawOrSanitized)
  return s.length === 0 || PHONE_REGEX.test(s)
}

module.exports = { sanitizePhone, isValidPhone, PHONE_REGEX }
```

## 集成

### 设置页 (`pages/user/setting.js`)

- 顶部 `const { sanitizePhone, isValidPhone } = require('../../utils/phone.js')`
- `onPhoneInput(e)`：清洗后写入 `userProfile.phone`，并计算 `phoneError = cleaned.length > 0 && !PHONE_REGEX.test(cleaned)`，写入 data。
- `saveProfile()`：先于其他校验检查 `phoneError`；若为 true，`wx.showToast({ title: '请输入正确的 11 位手机号', icon: 'none' })` 并 return。
- 保存按钮 `disabled` 由 `phoneError` 控制（保留原有 disabled 条件合并）。

`setting.wxml`：
- 输入框下方新增 `<view wx:if="{{phoneError}}" class="input-error">请输入正确的 11 位手机号</view>`
- 在 `setting.wxss` 新增 `.input-error { color: #ff4d4f; font-size: 26rpx; margin-top: 8rpx; }`

### 下单页 (`pages/user/index.js`)

- 同样引入 `phoneUtils`。
- `onPhoneInput` 同步 `customerPhone` + `phoneError`。
- 下单函数（构造 `wx.cloud.callFunction` 之前）若 `phoneError===true` 弹 Toast 并 return。
- 提交按钮 `disabled` 加入 `phoneError` 条件。

`index.wxml`：电话输入下方增加同款红字行，复用 `.input-error`（如不存在则新增）。

## 数据流

1. 用户输入 → `onPhoneInput` → `sanitizePhone` → 写回 `data.phone` + `data.phoneError`。
2. WXML 根据 `phoneError` 渲染红字提示。
3. 用户点保存 / 下单 → 检查 `phoneError` → 若为 true 弹 Toast + return，否则照常。

## 测试

新增 `tests/phone-utils-test.js`（Node 脚本，仅依赖 `assert`）：

- `sanitizePhone` 去除全部空白（含首尾、中间、全角空格）✅
- `sanitizePhone` 剔除字母、符号 ✅
- `sanitizePhone` 截断到 11 位 ✅
- `isValidPhone('')` → true（空值合法）✅
- `isValidPhone(' 138 0013 8000 ')` → true（清洗后合法）✅
- `isValidPhone('13800138000')` → true ✅
- `isValidPhone('12345678901')` → false（第二位非 3-9）✅
- `isValidPhone('12345')` → false（位数不足）✅
- `isValidPhone('1380013800a')` → false（清洗后仍不合法）✅

运行：`node --check miniprogram/utils/phone.js && node tests/phone-utils-test.js`，最后一行打印 `[TEST_SUCCESS] 手机号工具函数校验通过`。

## 风险与权衡

- 前端正则可被绕过，故暂不动云函数。如未来需要严格性，可在 `saveUser` / `createOrder` 增加同款校验——本次明确不做。
- 已有非合法手机号记录（如历史 5 位号）保留，不做数据迁移。
- 不改管理员登录页（用户未要求；保持范围聚焦）。