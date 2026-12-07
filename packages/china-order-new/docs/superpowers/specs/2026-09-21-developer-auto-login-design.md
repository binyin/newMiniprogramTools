# 开发者微信 openid 自动登录 - 设计

日期: 2026-09-21
状态: 已批准，待执行

## 背景

当前店长登录流程 (`pages/admin/login`) 需要手动输入账号密码。开发者希望当小程序检测到当前用户微信 openid 等于开发者本人 openid 时，自动完成店长登录，跳过账号密码输入。

- 开发者 openid: `oqoQCxj4SJvqR27Qjj0569G6LPVM`
- 普通用户流程不变
- 仅作用于 `/pages/admin/login` 页面

## 目标

1. 开发者本人打开小程序，进入"店长登录"页面时自动登录（无账号密码表单）
2. 普通用户走原有账号密码登录流程
3. openid 异步获取，启动后即可用

## 改动文件

| 文件 | 操作 | 说明 |
|------|------|------|
| `miniprogram/config.js` | 新建 | 导出 `ADMIN_OPENID` 常量 |
| `miniprogram/app.js` | 修改 | `onLaunch` 异步调用 `getOpenId`，存入 `globalData.openid` |
| `miniprogram/pages/admin/login.js` | 修改 | `onLoad` 检测 openid，匹配则自动登录；新增 `data.isDeveloper` |
| `cloudfunctions/adminLogin/index.js` | 修改 | 支持 `byOpenid: true` 参数，跳过账号密码校验 |

## 数据流

```
[小程序启动]
    app.js onLaunch
    └─ fetchOpenId() (异步，不阻塞)
        ├─ 成功 → globalData.openid = openid
        └─ 失败 → console.warn，globalData.openid 仍为 null

[用户点击"店长登录"] → 进入 /pages/admin/login
    onLoad:
    ├─ 若 app.globalData.adminInfo 已存在 → 直接 goHome()
    ├─ 若 globalData.openid === ADMIN_OPENID
    │   ├─ setData({ isDeveloper: true, loading: true })
    │   ├─ 显示 toast "识别为店长，自动登录"
    │   └─ 调 wx.cloud.callFunction({ name:'adminLogin', data:{ byOpenid:true }})
    │       ├─ 成功 → adminInfo = res.data → goHome()
    │       └─ 失败 → setData({ isDeveloper:false }) + toast "请手动登录"
    └─ 否则（openid 还未拿到 或 不匹配）
        └─ 等 openid 就绪后再次判定；期间正常显示账号密码表单

[普通用户 doLogin] → 保持原账号密码流程不变
```

## 关键设计决策

### 1. openid 配置位置
- 新建 `miniprogram/config.js`，导出 `ADMIN_OPENID` 常量
- 优点：独立文件，便于维护；不污染 `app.js` 业务逻辑
- 权衡：明文写在客户端，可被反编译获取；考虑到本项目为单店小程序，店长账号密码本就在 `configs` 集合，安全等级一致，可接受

### 2. 自动登录触发时机
- `onLoad` 中检测 `globalData.openid`
- 若 openid 还未拿到（异步未完成），用一个 Promise 缓存机制等待；超时（3秒）后放弃自动登录，进入普通流程
- 不在 `doLogin` 中再判定，因为要"打开就自动登录"，用户无需任何操作

### 3. 表单显隐
- 用 `data.isDeveloper` 控制：`isDeveloper === true` 时不渲染账号密码 input / 登录按钮
- 仍保留页面背景/标题，开发者看到"识别为店长，正在自动登录..."文案

### 4. 云函数兼容
- `cloudfunctions/adminLogin/index.js` 新增参数 `byOpenid`
- 当 `byOpenid === true` 时：
  - 不校验 `username/password`
  - 查询 `configs` 集合（`role === 'admin'` 优先，取第一条）作为返回数据
  - 记录调用日志：`console.log('[adminLogin] byOpenid login, OPENID:', OPENID)`
- 不传 `byOpenid` 时，走原账号密码逻辑（向后兼容）

### 5. 失败回退
- `getOpenId` 云函数失败 → `globalData.openid = null` → 用户走普通登录
- `adminLogin({byOpenid:true})` 失败 → 移除 `isDeveloper` 标志，显示账号密码表单，提示"自动登录失败，请手动登录"
- configs 集合为空 → 返回 `{success:false, message:'未配置管理员'}` → 走失败回退

## UI 变化

`pages/admin/login.wxml`（若存在需同步修改）：
- 整个表单外层加 `wx:if="{{!isDeveloper}}"`
- 新增自动登录视图：`wx:if="{{isDeveloper}}"` 显示"识别为店长，正在自动登录..."

## 接口契约

### `getOpenId` 云函数
无需改动，返回 `{ openid, appid, unionid }`

### `adminLogin` 云函数
入参新增可选 `byOpenid: boolean`：
- `byOpenid: true` → 跳过账号密码，查询 configs 第一条作为管理员返回
- 不传 → 原账号密码逻辑

返回结构不变：
```js
{ success: true, data: { nickname, username, role } }
// 或
{ success: false, message: '...' }
```

## 错误处理

| 场景 | 行为 |
|------|------|
| `getOpenId` 失败 | `globalData.openid = null`，普通登录流程 |
| openid 3 秒内未拿到 | 放弃自动登录，进入普通流程 |
| 开发者 openid 匹配但 adminLogin 失败 | 显示账号密码表单 + toast 提示 |
| configs 集合无数据 | adminLogin 返回失败，UI 回退 |
| 普通用户输入错误账号密码 | 原逻辑不变 |

## 测试验证

1. 真机扫码（开发者微信号）：进入店长登录页 → 应自动跳转 orders
2. 真机扫码（其他微信号）：进入店长登录页 → 应显示账号密码表单
3. 开发者账号密码手动登录仍可用（手动模式下表单可见）
4. automator 脚本验证 `page.data.isDeveloper === true` + 跳转

## 不在本次范围

- 多店长 openid 白名单
- 服务端验证 openid（仅前端比较）
- 加密存储 openid
- 把 `getOpenId` 云函数从 OpenAPI 迁出（保持现状）

## 风险

- 客户端反编译可获取 `ADMIN_OPENID`，但 configs 表里也是明文密码，安全等级一致
- 一旦开发者换微信号，需手动更新 `config.js` 并重新部署