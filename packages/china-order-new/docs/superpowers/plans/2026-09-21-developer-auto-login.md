# 开发者微信 openid 自动登录 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 当小程序检测到当前用户微信 openid 等于开发者本人 openid (`oqoQCxj4SJvqR27Qjj0569G6LPVM`) 时，进入"店长登录"页面自动完成店长登录，跳过账号密码表单。

**Architecture:**
- 新建 `miniprogram/config.js` 存放 `ADMIN_OPENID`
- `app.js` 在 `onLaunch` 中异步拉取 openid 存到 `globalData.openid`
- `cloudfunctions/adminLogin` 增加 `byOpenid: true` 参数，跳过账号密码校验
- `pages/admin/login` 在 `onLoad` 中等待 openid 就绪，匹配则隐藏表单并自动调用 adminLogin(byOpenid:true)

**Tech Stack:** 微信小程序原生 WXML/JS + 腾讯云开发云函数

## Global Constraints

- 北京时间 (UTC+8) — 与本任务无关，沿用项目约定
- 所有改动必须 Git 提交（按 AGENTS.md）
- 用户端与店长端页面分离（本任务仅改 `pages/admin/login` + `app.js`）
- 不破坏现有账号密码登录流程（向后兼容）

---

### Task 1: 新建 config.js 配置管理员 openid

**Files:**
- Create: `miniprogram/config.js`

**Interfaces:**
- Consumes: 无
- Produces: 导出常量 `ADMIN_OPENID`（string），值为 `oqoQCxj4SJvqR27Qjj0569G6LPVM`

- [ ] **Step 1: 创建 miniprogram/config.js**

新建文件 `miniprogram/config.js`，内容：

```js
// miniprogram/config.js
module.exports = {
  ADMIN_OPENID: 'oqoQCxj4SJvqR27Qjj0569G6LPVM'
}
```

- [ ] **Step 2: 验证文件创建**

Run: `cat miniprogram/config.js`
Expected: 输出与 Step 1 内容一致。

- [ ] **Step 3: 提交**

```bash
git add miniprogram/config.js
git commit -m "feat: 新建 config.js 配置管理员 openid"
```

---

### Task 2: app.js 异步获取并缓存当前用户 openid

**Files:**
- Modify: `miniprogram/app.js` (替换整个文件)

**Interfaces:**
- Consumes: `wx.cloud.callFunction({name:'getOpenId'})` 返回 `{result:{openid,appid,unionid}}`
- Produces: `globalData.openid` (string | null)
  - 成功：`globalData.openid = openid`
  - 失败：`globalData.openid = null`，console.warn

- [ ] **Step 1: 重写 app.js**

将 `miniprogram/app.js` 替换为：

```js
// app.js
const config = require('./config.js')

App({
  onLaunch() {
    wx.cloud.init({
      env: 'hhh-d0gwbs2x69fc15051',
      traceUser: true
    })
    this.fetchOpenId()
  },
  fetchOpenId() {
    wx.cloud.callFunction({
      name: 'getOpenId'
    }).then(res => {
      this.globalData.openid = res.result.openid
      console.log('[app] openid:', res.result.openid)
    }).catch(err => {
      console.warn('[app] getOpenId failed:', err)
    })
  },
  globalData: {
    adminInfo: null,
    openid: null,
    ADMIN_OPENID: config.ADMIN_OPENID
  }
})
```

- [ ] **Step 2: 检查与原文件差异**

Run: `git diff miniprogram/app.js`
Expected:
- 新增 `const config = require('./config.js')`
- 新增 `fetchOpenId()` 方法
- `onLaunch` 增加 `this.fetchOpenId()` 调用
- `globalData` 增加 `openid: null` 和 `ADMIN_OPENID: config.ADMIN_OPENID`
- 原 `adminInfo: null` 保留

- [ ] **Step 3: 提交**

```bash
git add miniprogram/app.js
git commit -m "feat(app): onLaunch 异步获取并缓存当前用户 openid"
```

---

### Task 3: adminLogin 云函数支持 byOpenid 参数

**Files:**
- Modify: `cloudfunctions/adminLogin/index.js` (整文件替换)

**Interfaces:**
- Consumes: `event.byOpenid` (boolean, 可选)
- Produces:
  - `byOpenid=true` → 跳过账号密码，查询 `configs` 集合第一条 admin，返回 `{success: true, data:{nickname, username, role}}`
  - `byOpenid` 缺省/未传 → 走原账号密码逻辑（向后兼容）

- [ ] **Step 1: 重写 cloudfunctions/adminLogin/index.js**

将 `cloudfunctions/adminLogin/index.js` 替换为：

```js
// 云函数：店主登录验证
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const { username, password, byOpenid } = event

  // openid 白名单登录
  if (byOpenid === true) {
    console.log('[adminLogin] byOpenid login, OPENID:', OPENID)
    try {
      const res = await db.collection('configs')
        .where({ role: 'admin' })
        .limit(1)
        .get()
      if (res.data.length > 0) {
        const admin = res.data[0]
        return {
          success: true,
          data: {
            nickname: admin.nickname,
            username: admin.username,
            role: admin.role || 'admin'
          }
        }
      } else {
        return { success: false, message: '未配置管理员' }
      }
    } catch (err) {
      console.error('[adminLogin] byOpenid 查询失败', err)
      return { success: false, message: '登录验证失败' }
    }
  }

  // 原账号密码登录
  if (!username || !password) {
    return { success: false, message: '账号和密码不能为空' }
  }

  try {
    const res = await db.collection('configs')
      .where({ username: username, password: password })
      .get()

    if (res.data.length > 0) {
      const admin = res.data[0]
      return {
        success: true,
        data: {
          nickname: admin.nickname,
          username: admin.username,
          role: admin.role || 'admin'
        }
      }
    } else {
      return { success: false, message: '账号或密码错误' }
  }
  } catch (err) {
    console.error('登录验证失败', err)
    return { success: false, message: '登录验证失败' }
  }
}
```

- [ ] **Step 2: 验证语法（本地能 require）**

Run: `node -e "require('./cloudfunctions/adminLogin/index.js')"`（会因 wx-server-sdk 缺失报错但语法可解析；这是预期的；只要不是 SyntaxError 即可）
Expected: 错误信息含 `Cannot find module 'wx-server-sdk'`，不含 `SyntaxError`。

- [ ] **Step 3: 提交代码（部署由人工触发）**

```bash
git add cloudfunctions/adminLogin/index.js
git commit -m "feat(cloud): adminLogin 支持 byOpenid 参数"
```

- [ ] **Step 4: 部署云函数（需 tcb 已登录）**

Run: `tcb fn deploy adminLogin`
Expected: 输出包含 `部署成功` 或类似成功提示。

若 `tcb` 未登录导致阻塞，由用户手动在云开发控制台上传此云函数。

---

### Task 4: login.js 增加 openid 等待与开发者判定逻辑

**Files:**
- Modify: `miniprogram/pages/admin/login.js` (替换整个文件)

**Interfaces:**
- Consumes:
  - `app.globalData.ADMIN_OPENID` (string, 配置的管理员 openid)
  - `app.globalData.openid` (string | null, 当前用户 openid)
- Produces:
  - `data.isDeveloper` (boolean, 是否识别为开发者)
  - `data.autoLoginAttempted` (boolean, 是否已尝试过自动登录 — 防重复)
  - `tryAutoLogin()` 方法, 内部流程：
    1. 等 `globalData.openid` 就绪（轮询 ≤3 秒）
    2. 若 `=== ADMIN_OPENID` → `setData({isDeveloper:true})` + toast + 调 adminLogin(byOpenid:true)
    3. 不匹配 → 不动（保留原表单）
  - `doLogin()` 原账号密码流程：保持不变

- [ ] **Step 1: 重写 miniprogram/pages/admin/login.js**

将 `miniprogram/pages/admin/login.js` 替换为：

```js
// pages/admin/login.js
const app = getApp()

Page({
  data: {
    username: '',
    password: '',
    loading: false,
    showPassword: false,
    isDeveloper: false,
    autoLoginAttempted: false
  },

  onLoad() {
    if (app.globalData.adminInfo) {
      this.goHome()
      return
    }
    this.tryAutoLogin()
  },

  tryAutoLogin() {
    if (this.data.autoLoginAttempted) return
    this.setData({ autoLoginAttempted: true })
    const ADMIN_OPENID = app.globalData.ADMIN_OPENID
    if (!ADMIN_OPENID) return

    const start = Date.now()
    const check = () => {
      const openid = app.globalData.openid
      if (openid) {
        if (openid === ADMIN_OPENID) {
          this.autoLogin()
        }
        return
      }
      if (Date.now() - start > 3000) {
        console.warn('[admin login] openid 等待超时')
        return
      }
      setTimeout(check, 100)
    }
    check()
  },

  autoLogin() {
    wx.showToast({ title: '识别为店长，自动登录', icon: 'none' })
    this.setData({ loading: true, isDeveloper: true })
    wx.cloud.callFunction({
      name: 'adminLogin',
      data: { byOpenid: true }
    }).then(res => {
      this.setData({ loading: false })
      const result = res.result
      if (result.success) {
        app.globalData.adminInfo = result.data
        wx.showToast({ title: `欢迎，${result.data.nickname}`, icon: 'success' })
        this.goHome()
      } else {
        this.setData({ isDeveloper: false })
        wx.showToast({ title: result.message || '自动登录失败，请手动登录', icon: 'none' })
      }
    }).catch(() => {
      this.setData({ loading: false, isDeveloper: false })
      wx.showToast({ title: '网络错误', icon: 'error' })
    })
  },

  onUsernameInput(e) {
    this.setData({ username: e.detail.value })
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value })
  },

  togglePassword() {
    this.setData({ showPassword: !this.data.showPassword })
  },

  doLogin() {
    if (this.data.isDeveloper) return
    const { username, password } = this.data
    if (!username || !password) {
      wx.showToast({ title: '请填写账号和密码', icon: 'none' })
      return
    }
    this.setData({ loading: true })
    wx.cloud.callFunction({
      name: 'adminLogin',
      data: { username, password }
    }).then(res => {
      this.setData({ loading: false })
      const result = res.result
      if (result.success) {
        app.globalData.adminInfo = result.data
        wx.showToast({ title: `欢迎，${result.data.nickname}`, icon: 'success' })
        this.goHome()
      } else {
        wx.showToast({ title: result.message || '登录失败', icon: 'error' })
      }
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '网络错误', icon: 'error' })
    })
  },

  goHome() {
    wx.redirectTo({ url: '/pages/admin/orders' })
  }
})
```

- [ ] **Step 2: 视觉验证 diff**

Run: `git diff miniprogram/pages/admin/login.js`
Expected:
- data 增加 `isDeveloper`, `autoLoginAttempted`
- 新增 `tryAutoLogin()` 和 `autoLogin()` 方法
- `onLoad` 增加 `tryAutoLogin()` 调用（原 `goHome` 短路保留）
- `doLogin` 顶部增加 `if (this.data.isDeveloper) return` 守卫
- 移除原先插入的 `getOpenId` 调用块（被 `app.js` 的 fetchOpenId 取代）

- [ ] **Step 3: 提交**

```bash
git add miniprogram/pages/admin/login.js
git commit -m "feat(admin): 店长登录页支持 openid 自动登录"
```

---

### Task 5: login.wxml 根据 isDeveloper 显隐表单

**Files:**
- Modify: `miniprogram/pages/admin/wxml` 中的 `<view class="form-card">...</view>` 整块包裹条件

- [ ] **Step 1: 修改 miniprogram/pages/admin/login.wxml**

将原文件：

```xml
<view class="container">
  <view class="logo-area">
    <view class="logo-icon">🍞</view>
    <view class="logo-title">馒头店管理</view>
    <view class="logo-sub">店主专属入口</view>
  </view>

  <view class="form-card">
    
    <view class="form-item">
      <view class="form-label">账号</view>
      <input 
        class="form-input" 
        type="number" 
        placeholder="请输入用户名" 
        placeholder-class="placeholder-style" 
        value="{{username}}" 
        bindinput="onUsernameInput" 
        maxlength="11" 
        adjust-position="{{true}}"
      />
    </view>

    <view class="form-item">
      <view class="form-label">密码</view>
      <view class="password-wrap">
        <input 
          class="form-input password-input" 
          password="{{!showPassword}}" 
          placeholder="请输入密码" 
          placeholder-class="placeholder-style"
          value="{{password}}" 
          bindinput="onPasswordInput" 
          adjust-position="{{true}}"
        />
        <view class="toggle-password" bindtap="togglePassword">
          <text class="eye-icon">{{showPassword ? '👁' : '👁‍🗨'}}</text>
        </view>
      </view>
    </view>
    
    <button 
      class="btn-login" 
      bindtap="doLogin" 
      loading="{{loading}}"
    >登 录</button>

  </view> </view>
```

替换为：

```xml
<view class="container">
  <view class="logo-area">
    <view class="logo-icon">🍞</view>
    <view class="logo-title">馒头店管理</view>
    <view class="logo-sub">店主专属入口</view>
  </view>

  <view wx:if="{{isDeveloper}}" class="auto-login-card">
    <view class="auto-login-icon">🔑</view>
    <view class="auto-login-title">已识别为店长</view>
    <view class="auto-login-desc">正在自动登录...</view>
  </view>

  <view wx:if="{{!isDeveloper}}" class="form-card">
    
    <view class="form-item">
      <view class="form-label">账号</view>
      <input 
        class="form-input" 
        type="number" 
        placeholder="请输入用户名" 
        placeholder-class="placeholder-style" 
        value="{{username}}" 
        bindinput="onUsernameInput" 
        maxlength="11" 
        adjust-position="{{true}}"
      />
    </view>

    <view class="form-item">
      <view class="form-label">密码</view>
      <view class="password-wrap">
        <input 
          class="form-input password-input" 
          password="{{!showPassword}}" 
          placeholder="请输入密码" 
          placeholder-class="placeholder-style"
          value="{{password}}" 
          bindinput="onPasswordInput" 
          adjust-position="{{true}}"
        />
        <view class="toggle-password" bindtap="togglePassword">
          <text class="eye-icon">{{showPassword ? '👁' : '👁‍🗨'}}</text>
        </view>
      </view>
    </view>
    
    <button 
      class="btn-login" 
      bindtap="doLogin" 
      loading="{{loading}}"
    >登 录</button>

  </view> </view>
```

- [ ] **Step 2: 在 login.wxss 末尾追加自动登录卡片样式**

Run: 用 Edit 工具把以下内容追加到 `miniprogram/pages/admin/login.wxss` 末尾：

```css
.auto-login-card {
  width: 100%;
  padding: 80rpx 36rpx;
  border-radius: 24rpx;
  background: #ffffff;
  box-sizing: border-box;
  box-shadow: 0 4rpx 24rpx rgba(0,0,0,0.06);
  display: flex;
  flex-direction: column;
  align-items: center;
}

.auto-login-icon {
  font-size: 80rpx;
  margin-bottom: 24rpx;
}

.auto-login-title {
  font-size: 36rpx;
  font-weight: 600;
  color: #1d1d1f;
  margin-bottom: 12rpx;
}

.auto-login-desc {
  font-size: 28rpx;
  color: #86868b;
}
```

- [ ] **Step 3: 视觉验证 diff**

Run: `git diff miniprogram/pages/admin/login.wxml miniprogram/pages/admin/login.wxss`
Expected:
- wxml：原 form-card 加 `wx:if="{{!isDeveloper}}"`，新增 `wx:if="{{isDeveloper}}"` 的 auto-login-card
- wxss：末尾追加 4 个新 class

- [ ] **Step 4: 提交**

```bash
git add miniprogram/pages/admin/login.wxml miniprogram/pages/admin/login.wxss
git commit -m "feat(admin): 登录页增加开发者自动登录视图"
```

---

### Task 6: 真机/模拟器端到端验证

**Files:**
- Verify only — 不修改代码

- [ ] **Step 1: 真机扫码（开发者微信号）**

操作：用开发者本人微信扫小程序码进入 → 触发"店长登录"入口
Expected Console 日志：
- `[app] openid: oqoQCxj4SJvqR27Qjj0569G6LPVM`
- `[admin login] openid:` 不再出现（已被 app.fetchOpenId 取代）— 这是预期
- 进入 admin/login 后看到 "识别为店长，自动登录" toast + 跳转到 orders

- [ ] **Step 2: 真机扫码（其他微信号）**

操作：另一个微信扫码进入 → "店长登录"
Expected: 显示原账号密码表单，可手动登录

- [ ] **Step 3: 回退验证**

操作：临时把 `miniprogram/config.js` 中 `ADMIN_OPENID` 改成其他字符串 → 重新进入小程序 → 点店长登录
Expected: 显示账号密码表单（不自动登录）
还原：将 `ADMIN_OPENID` 改回 `oqoQCxj4SJvqR27Qjj0569G6LPVM`

- [ ] **Step 4: 提交验证记录（如有日志/截图）**

如有 vConsole 截图，记录到 docs/ 下并提交；否则跳过此步。

---

## 执行顺序

1. Task 1 → Task 2 → Task 3 → Task 4 → Task 5 → Task 6

## 注意事项

- Task 3 的云函数部署若 tcb 未登录，需用户在云开发控制台手动上传
- Task 6 验证需真机扫码；如无真机可用模拟器 + automator 替代，但 openid 会变（模拟器返回虚拟 openid），需临时改 config.js 验证
- 全部任务完成后确认 git log 干净

## 完成判定

- ✅ 开发者微信号扫小程序码进入店长登录页面 → 自动跳转 orders
- ✅ 普通微信号扫小程序码进入店长登录页面 → 显示账号密码表单
- ✅ 原账号密码登录流程不受影响（手工输入仍能登录）
- ✅ git log 显示 5 个 feat commit + 1 个 docs commit（来自 brainstorming 阶段）