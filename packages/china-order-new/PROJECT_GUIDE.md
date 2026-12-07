# 馒头店点单核销助手 Pro - 开发架构与规范手册

## 1. 项目概况
- **目标**：实现极简点单与老板单手实时核销。
- **环境**：Ubuntu 24.04 / 微信小程序原生框架 / 云开发。
- **核心逻辑**：基于"模板-发布-订单"三层模型。

---

## 2. 目录结构说明 (Directory Structure)

```
miniprogram/
├── app.js, app.json, app.wxss
├── pages/
│   ├── user/      # 用户端页面
│   │   ├── index.js, history.js, setting.js
│   └── admin/     # 店长端页面 (需登录)
│       ├── login.js, orders.js, menu.js, products.js, history.js
├── utils/
│   ├── db.js      # 数据库操作封装
│   └── logger.js  # 日志工具
└── images/

cloudfunctions/
├── getUserTodayOrder/      # 用户-当日订单
├── getUserOrderHistory/    # 用户-历史订单(90天)
├── getAdminTodayOrders/    # 管理员-当日订单
├── getAdminOrderHistory/   # 管理员-历史订单(日期+用户过滤)
├── createOrder/            # 创建订单
├── publishMenu/            # 发布菜单
├── cancelOrder/            # 取消订单
├── cancelOrderItem/        # 取消订单项
├── undoCancel/             # 撤销取消
├── deleteOrder/            # 删除订单
├── adminLogin/             # 管理员登录
├── saveUser/               # 保存用户信息
├── cleanupDb/              # 清理数据库
├── initDb/                 # 初始化数据库
├── getSystemConfig/        # 获取系统配置
├── setSystemConfig/        # 设置系统配置
├── logUserAction/          # 记录用户操作
├── queryUsers/             # 查询用户
├── getLatestMenuTime/      # 获取最新菜单时间
└── common-layer/           # 公共层
```

---

## 3. 数据库集合 (Collections)

### 3.1 products 集合（产品模板库）
| 字段名 | 类型 | 用途 |
|--------|------|------|
| `_id` | string | 产品ID，自动生成 |
| `name` | string | 产品名称 |
| `price` | number | 产品价格 |
| `unit` | string | 计量单位（如：个、份） |
| `image_url` | string | 产品图片URL |

### 3.2 active_menu 集合（发布菜单）
| 字段名 | 类型 | 用途 |
|--------|------|------|
| `_id` | string | 菜单ID，自动生成 |
| `date` | string | 菜单日期（YYYY-MM-DD） |
| `items` | array | 产品ID数组 |
| `publish_time` | number | 发布时间戳 |
| `menu_id` | string | 菜单标识（如：menu_2024-01-01） |
| `_openid` | string | 发布者openid |
| `create_time` | serverDate | 创建时间 |
| `update_time` | serverDate | 更新时间 |

### 3.3 orders 集合（订单记录）
| 字段名 | 类型 | 用途 |
|--------|------|------|
| `_id` | string | 订单ID，自动生成 |
| `customer_id` | string | 客户openid |
| `items` | array | 订单项数组 |
| `items[].name` | string | 产品名称 |
| `items[].num` | number | 数量 |
| `items[].product_id` | string | 产品ID |
| `items[].item_status` | string | 订单项状态（pending/cancelled） |
| `items[].image_url` | string | 产品图片URL |
| `total_price` | number | 订单总价 |
| `status` | string | 订单状态（pending/cancelled/hidden） |
| `date` | string | 订单日期（YYYY-MM-DD） |
| `menu_id` | string | 关联菜单ID |
| `menu_publish_time` | number | 菜单发布时间戳 |
| `create_time` | number | 创建时间戳 |
| `create_time_str` | string | 创建时间字符串（HH:mm） |
| `customer_nickname` | string | 客户昵称（从users表补全） |
| `customer_avatar` | string | 客户头像（从users表补全） |

### 3.4 users 集合（用户信息）
| 字段名 | 类型 | 用途 |
|--------|------|------|
| `_id` | string | 用户ID（openid） |
| `nickname` | string | 用户昵称 |
| `avatarUrl` | string | 用户头像URL |
| `phone` | string | 用户手机号 |
| `create_time` | number | 创建时间戳 |
| `update_time` | number | 更新时间戳 |

### 3.5 configs 集合（权限配置）
| 字段名 | 类型 | 用途 |
|--------|------|------|
| `_id` | string | 配置ID，自动生成 |
| `username` | string | 登录账号（手机号） |
| `password` | string | 登录密码 |
| `nickname` | string | 昵称 |
| `role` | string | 角色（admin） |

### 3.6 user_logs 集合（用户操作日志）
| 字段名 | 类型 | 用途 |
|--------|------|------|
| `_id` | string | 日志ID，自动生成 |
| `user_id` | string | 用户openid |
| `action` | string | 操作类型 |
| `result` | string | 操作结果（success/failed） |
| `details` | object | 操作详情 |
| `create_time` | number | 创建时间戳 |

---

## 4. 云函数接口 (Cloud Functions)

### 4.1 createOrder（创建订单）
- **输入**：`{ items: [{product_id, name, num}], total_price: number, date?: string }`
- **输出**：`{ success: boolean, data?: {orderId: string}, message?: string }`
- **功能**：创建新订单，验证库存，记录日志

### 4.2 getUserTodayOrder（获取用户当日订单）
- **输入**：`{ date?: string }`
- **输出**：`{ success: boolean, data: array, message?: string }`
- **功能**：获取指定日期的用户订单，补全用户信息

### 4.3 getUserOrderHistory（获取用户历史订单）
- **输入**：`{ days?: number }`（默认90天）
- **输出**：`{ success: boolean, data: array, message?: string }`
- **功能**：获取用户历史订单（最近N天）

### 4.4 getAdminTodayOrders（获取管理员当日订单）
- **输入**：`{ date?: string }`
- **输出**：`{ success: boolean, data: array, message?: string }`
- **功能**：获取指定日期的所有订单，补全用户信息

### 4.5 getAdminOrderHistory（获取管理员历史订单）
- **输入**：`{ days?: number, startDate?: string, endDate?: string, customerId?: string }`
- **输出**：`{ success: boolean, data: array, message?: string }`
- **功能**：获取所有历史订单，支持日期和用户过滤

### 4.6 publishMenu（发布菜单）
- **输入**：`{ items: [{product_id}], date?: string }`
- **输出**：`{ success: boolean, data?: {date: string, count: number}, message?: string }`
- **功能**：发布或更新当日菜单

### 4.7 cancelOrder（取消订单）
- **输入**：`{ orderId: string }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：取消订单，更新订单状态

### 4.8 adminLogin（管理员登录）
- **输入**：`{ username: string, password: string }`
- **输出**：`{ success: boolean, data?: {nickname, username, role}, message?: string }`
- **功能**：验证管理员身份

### 4.9 saveUser（保存用户信息）
- **输入**：`{ nickname: string, avatarUrl?: string, phone?: string }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：创建或更新用户信息

### 4.10 cancelOrderItem（取消订单项）
- **输入**：`{ orderId: string, productId: string }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：取消订单中的单个产品

### 4.11 undoCancel（撤销取消）
- **输入**：`{ orderId: string }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：撤销订单取消操作

### 4.12 deleteOrder（删除订单）
- **输入**：`{ orderId: string }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：删除订单记录

### 4.13 cleanupDb（清理数据库）
- **输入**：`{ collection: string, days?: number }`
- **输出**：`{ success: boolean, data?: {count: number}, message?: string }`
- **功能**：清理旧数据

### 4.14 initDb（初始化数据库）
- **输入**：无
- **输出**：`{ success: boolean, message?: string }`
- **功能**：初始化数据库集合

### 4.15 getSystemConfig（获取系统配置）
- **输入**：无
- **输出**：`{ success: boolean, data?: object, message?: string }`
- **功能**：获取系统配置

### 4.16 setSystemConfig（设置系统配置）
- **输入**：`{ key: string, value: any }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：设置系统配置

### 4.17 logUserAction（记录用户操作）
- **输入**：`{ action: string, details?: object }`
- **输出**：`{ success: boolean, message?: string }`
- **功能**：记录用户操作日志

### 4.18 queryUsers（查询用户）
- **输入**：`{ keyword?: string }`
- **输出**：`{ success: boolean, data: array, message?: string }`
- **功能**：查询用户信息

### 4.19 getLatestMenuTime（获取最新菜单时间）
- **输入**：无
- **输出**：`{ success: boolean, data?: {date: string, publish_time: number}, message?: string }`
- **功能**：获取最新菜单发布时间

---

## 5. 环境说明
- 本地有部署 CloudBase CLI，尽量使用他，少手动操作。
- 部署云函数：`tcb fn deploy <functionName>`
- 或通过小程序开发工具上传
