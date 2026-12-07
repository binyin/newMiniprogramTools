# 店长端历史订单「新客/大户」仪表区实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在店长端历史订单页面顶部新增「新客」「大户」两块简表，展示"近 30 天"的新注册用户与订单数前 10 用户；点击任一用户进入该用户全部订单详情。

**Architecture:** 新云函数 `getCustomerHighlights` 调数据库拉数据，将纯聚合逻辑下沉到 `lib/aggregate.js` 便于 Node 单测；`miniprogram/utils/db.js` 暴露同名封装；`history.js` 在 `onShow` 并发拉取一次；`history.wxml/wxss` 渲染两块卡片；点击复用现有 `showDetail` 模式展示全量订单。

**Tech Stack:** 微信小程序原生 + CloudBase 云函数 + Node 单元测试（仅依赖 `assert`）。

## Global Constraints

- 北京时间 (UTC+8) 用于"近 30 天"窗口计算。
- 不重写现有时间筛选（7/30/90/自定义）；不动现有 4 个视图；不动既有未跟踪文件。
- 不引入新依赖。
- 每完成一任务立即 `git commit`；每个测试脚本以 `[TEST_SUCCESS]` 行作为通过标志。
- 不动既有 LSP 警告（`history.js` 的 `forEach` 回调返回值警告）。
- 云函数 `getCustomerHighlights` 复用现有 `getAdminOrderHistory` 的 `.limit(500)` 习惯；30 天订单数 < 500 时单次取完。

---

## File Structure

- Create `cloudfunctions/getCustomerHighlights/index.js` —— 云函数入口，调 DB 后交给聚合层。
- Create `cloudfunctions/getCustomerHighlights/lib/aggregate.js` —— 纯函数 `aggregateNewCustomers` / `aggregateTopCustomers` / `formatMD`，可在 Node 直接 require 单测。
- Modify `miniprogram/utils/db.js` —— 导出 `getCustomerHighlights`、`getUserAllOrders`。
- Modify `miniprogram/pages/admin/history.js` —— 加 `data.newCustomers/topCustomers/highlightsLoading`、`onShow/loadHighlights/openCustomerHighlights`。
- Modify `miniprogram/pages/admin/history.wxml` —— 在 `filter-bar` 之前插入 `highlights-bar`。
- Modify `miniprogram/pages/admin/history.wxss` —— 追加 `.highlights-*` 样式。
- Create `tests/getCustomerHighlights-test.js` —— Node 单元测试，最终输出 `[TEST_SUCCESS] 新客大户聚合校验通过`。

---

### Task 1: 聚合层纯函数 + 单元测试

**Files:**
- Create: `cloudfunctions/getCustomerHighlights/lib/aggregate.js`
- Create: `tests/getCustomerHighlights-test.js`

**Interfaces:**
- Produces: `formatMD(ts: number): string` —— 返回 `M-D` 形式字符串（基于本地时区；测试用北京时间 mock）。
- Produces: `aggregateNewCustomers(users: Array, now: number, windowDays=30): Array<{ _id, nickname, avatarUrl, create_time, registeredDate }>` —— 过滤 `create_time >= now - windowDays*86400000`，按 `create_time` DESC 取前 10。
- Produces: `aggregateTopCustomers(orders: Array, usersById: Object, limit=10): Array<{ _id, nickname, avatarUrl, orderCount, firstOrderDate }>` —— 过滤 `status not in ['cancelled','hidden']`，按 `customer_id` 聚合计数；排序 `orderCount DESC, firstOrderDate ASC`；取前 `limit`；用 `usersById` 补 nickname/avatarUrl。

- [ ] **Step 1: 编写失败测试 `tests/getCustomerHighlights-test.js`**

```js
const assert = require('assert')
const {
  aggregateNewCustomers,
  aggregateTopCustomers,
  formatMD
} = require('../cloudfunctions/getCustomerHighlights/lib/aggregate.js')

const NOW = Date.UTC(2026, 6, 23, 4, 0, 0) // 2026-07-23 12:00:00 北京时间（UTC+8 = 04:00 UTC）

// --- formatMD ---
assert.strictEqual(formatMD(NOW), '7-23', 'formatMD 应返回 M-D 形式')

// --- aggregateNewCustomers ---
const u1 = { _id: 'u1', nickname: '甲', avatarUrl: 'a1', create_time: NOW - 5 * 86400000 }   // 7-18
const u2 = { _id: 'u2', nickname: '乙', avatarUrl: 'a2', create_time: NOW - 1 * 86400000 }   // 7-22
const u3 = { _id: 'u3', nickname: '丙', avatarUrl: 'a3', create_time: NOW - 60 * 86400000 }  // 5-24 超出窗口
const u4 = { _id: 'u4', nickname: '', avatarUrl: '', create_time: NOW - 10 * 86400000 }    // 7-13 缺昵称头像
const newCust = aggregateNewCustomers([u1, u3, u2, u4], NOW, 30)
assert.strictEqual(newCust.length, 3, '30 天内仅 u1/u2/u4，u3 超出')
assert.strictEqual(newCust[0]._id, 'u2', 'DESC：u2 最新在最前')
assert.strictEqual(newCust[0].registeredDate, '7-22', 'u2 注册日')
assert.strictEqual(newCust[2].nickname, '未知用户', '缺昵称应兜底为空字符串而非异常')
assert.strictEqual(newCust[2].avatarUrl, '', '缺头像应兜底为空字符串')

// 窗口 0 天：仅保留 now 整点及之后
const nowStrict = NOW
const newCust0 = aggregateNewCustomers([{ _id: 'a', create_time: NOW }, { _id: 'b', create_time: NOW - 1 }], nowStrict, 30)
assert.ok(newCust0.find(x => x._id === 'a'), '边界：等于 now 应纳入')
assert.ok(!newCust0.find(x => x._id === 'b'), '边界：now-1 应排除')

// 不足 10 个返回实际数量
const lessThan10 = aggregateNewCustomers([{ _id: 'x', create_time: NOW }], NOW, 30)
assert.strictEqual(lessThan10.length, 1, '不足 10 应返回实际数量')

// --- aggregateTopCustomers ---
const o1 = { customer_id: 'c1', date: '2026-07-22', status: 'pending' }
const o2 = { customer_id: 'c1', date: '2026-07-20', status: 'completed' }
const o3 = { customer_id: 'c2', date: '2026-07-21', status: 'pending' }
const o4 = { customer_id: 'c2', date: '2026-07-21', status: 'cancelled' } // 取消
const o5 = { customer_id: 'c2', date: '2026-07-19', status: 'hidden' }    // 隐藏
const o6 = { customer_id: 'c3', date: '2026-06-15', status: 'completed' }  // 历史首单
const o7 = { customer_id: 'c3', date: '2026-07-21', status: 'completed' }
const usersById = {
  c1: { _id: 'c1', nickname: '客户一', avatarUrl: 'av1' },
  c2: { _id: 'c2', nickname: '客户二', avatarUrl: 'av2' },
  c3: { _id: 'c3', nickname: '客户三', avatarUrl: 'av3' }
}

const topCust = aggregateTopCustomers([o1, o2, o3, o4, o5, o6, o7], usersById)
assert.strictEqual(topCust.length, 3, 'c4 全部取消/隐藏不影响聚合（此处已剔除），应剩 c1/c2/c3')
// c1: 2 单, firstOrderDate=2026-07-20
// c2: 仅 o3 = 1 单（o4/o5 过滤），firstOrderDate=2026-07-21
// c3: 2 单, firstOrderDate=2026-06-15（历史首单更早）
assert.strictEqual(topCust[0].orderCount + topCust[1].orderCount + topCust[2].orderCount, 5, '聚合总数 2+1+2')
// 排序：orderCount DESC，并列时 firstOrderDate ASC
const first = topCust[0]
const second = topCust[1]
const third = topCust[2]
assert.strictEqual(first.orderCount, 2, '第一并列是 2')
assert.strictEqual(third.orderCount, 2, '第三并列是 2')
assert.ok(first.firstOrderDate < third.firstOrderDate, '并列时 firstOrderDate ASC（老客优先）')
// c2 单数
assert.strictEqual(second.orderCount, 1, '中位是 1 单的 c2')
assert.strictEqual(second._id, 'c2', '中位是 c2')

// 全部订单被取消/隐藏 → 空数组
const allCancelled = aggregateTopCustomers(
  [{ customer_id: 'x', date: '2026-07-21', status: 'cancelled' }],
  { x: { _id: 'x', nickname: 'x', avatarUrl: '' } }
)
assert.strictEqual(allCancelled.length, 0, '全部过滤后应为空数组')

// 未知 customer_id（usersById 缺）：仍返回但 nickname=空
const orphan = aggregateTopCustomers(
  [{ customer_id: 'unknown', date: '2026-07-21', status: 'completed' }],
  {}
)
assert.strictEqual(orphan.length, 1, '孤立 customer_id 仍聚合')
assert.strictEqual(orphan[0].nickname, '', '未知用户 nickname 兜底为空字符串')

// limit 限制
const manyUsers = []
const manyUsersById = {}
for (let i = 0; i < 15; i++) {
  const id = `u${i}`
  manyUsers.push({ customer_id: id, date: '2026-07-21', status: 'completed' })
  manyUsersById[id] = { _id: id, nickname: `name${i}`, avatarUrl: '' }
}
const top10 = aggregateTopCustomers(manyUsers, manyUsersById, 10)
assert.strictEqual(top10.length, 10, 'limit 生效')

console.log('[TEST_SUCCESS] 新客大户聚合校验通过')
```

- [ ] **Step 2: 运行测试，确认失败**

```bash
node --check tests/getCustomerHighlights-test.js && node tests/getCustomerHighlights-test.js
```

期望：`Error: Cannot find module '../cloudfunctions/getCustomerHighlights/lib/aggregate.js'`。

- [ ] **Step 3: 实现 `cloudfunctions/getCustomerHighlights/lib/aggregate.js`**

```js
const MS_PER_DAY = 86400000

function formatMD(ts) {
  const d = new Date(ts)
  return `${d.getMonth() + 1}-${d.getDate()}`
}

function aggregateNewCustomers(users, now, windowDays = 30) {
  const cutoff = now - windowDays * MS_PER_DAY
  return users
    .filter(u => (u.create_time || 0) >= cutoff)
    .sort((a, b) => (b.create_time || 0) - (a.create_time || 0))
    .slice(0, 10)
    .map(u => ({
      _id: u._id,
      nickname: u.nickname || '',
      avatarUrl: u.avatarUrl || '',
      create_time: u.create_time,
      registeredDate: formatMD(u.create_time)
    }))
}

function aggregateTopCustomers(orders, usersById, limit = 10) {
  const groups = new Map()
  for (const o of orders) {
    if (!o.customer_id) continue
    if (o.status === 'cancelled' || o.status === 'hidden') continue
    if (!groups.has(o.customer_id)) {
      groups.set(o.customer_id, { count: 0, firstOrderDate: o.date })
    }
    const g = groups.get(o.customer_id)
    g.count++
    if (o.date < g.firstOrderDate) g.firstOrderDate = o.date
  }
  return Array.from(groups.entries())
    .map(([id, info]) => {
      const u = usersById[id] || {}
      return {
        _id: id,
        nickname: u.nickname || '',
        avatarUrl: u.avatarUrl || '',
        orderCount: info.count,
        firstOrderDate: info.firstOrderDate
      }
    })
    .sort((a, b) => {
      if (b.orderCount !== a.orderCount) return b.orderCount - a.orderCount
      return a.firstOrderDate.localeCompare(b.firstOrderDate)
    })
    .slice(0, limit)
}

module.exports = { aggregateNewCustomers, aggregateTopCustomers, formatMD }
```

- [ ] **Step 4: 重新运行测试，确认通过**

```bash
node --check cloudfunctions/getCustomerHighlights/lib/aggregate.js && node tests/getCustomerHighlights-test.js
```

期望：输出 `[TEST_SUCCESS] 新客大户聚合校验通过`。

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/getCustomerHighlights/lib/aggregate.js tests/getCustomerHighlights-test.js
git commit -m "feat(highlights): add customer aggregation helpers"
```

---

### Task 2: 新云函数 `getCustomerHighlights`

**Files:**
- Create: `cloudfunctions/getCustomerHighlights/index.js`

**Interfaces:**
- Consumes: `aggregateNewCustomers`, `aggregateTopCustomers` from `./lib/aggregate.js`.
- Produces: `event=> { success: true, newCustomers: [...≤10], topCustomers: [...≤10] }` 或 `{ success: false, message }`。

- [ ] **Step 1: 实现 `cloudfunctions/getCustomerHighlights/index.js`**

```js
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const { aggregateNewCustomers, aggregateTopCustomers } = require('./lib/aggregate.js')

const MS_PER_DAY = 86400000
const BJ_OFFSET_MS = 8 * 3600 * 1000

function toBJDateParts(nowMs) {
  const bj = new Date(nowMs + BJ_OFFSET_MS)
  return {
    y: bj.getUTCFullYear(),
    m: bj.getUTCMonth() + 1,
    d: bj.getUTCDate()
  }
}

function dateStr(parts) {
  return `${parts.y}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`
}

function shiftDate(parts, days) {
  const utcMs = Date.UTC(parts.y, parts.m - 1, parts.d) - days * MS_PER_DAY
  const shifted = new Date(utcMs + BJ_OFFSET_MS)
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate()
  }
}

exports.main = async () => {
  try {
    const now = Date.now()
    const today = toBJDateParts(now)
    const todayStr = dateStr(today)
    const dateStart30 = dateStr(shiftDate(today, 30))

    const userRes = await db.collection('users')
      .where({ create_time: _.gte(now - 30 * MS_PER_DAY) })
      .orderBy('create_time', 'desc')
      .limit(10)
      .get()
    const newCustomers = aggregateNewCustomers(userRes.data || [], now, 30)

    const orderRes = await db.collection('orders')
      .where({ date: _.gte(dateStart30).lte(todayStr) })
      .limit(500)
      .get()
    const orders = orderRes.data || []

    const customerIds = [...new Set(orders.map(o => o.customer_id).filter(Boolean))]
    const usersById = {}
    if (customerIds.length > 0) {
      const batchTimes = Math.ceil(customerIds.length / 20)
      const tasks = []
      for (let i = 0; i < batchTimes; i++) {
        const ids = customerIds.slice(i * 20, (i + 1) * 20)
        tasks.push(db.collection('users').where({ _id: _.in(ids) }).get())
      }
      const results = await Promise.all(tasks)
      results.forEach(r => {
        (r.data || []).forEach(u => { usersById[u._id] = u })
      })
    }
    const topCustomers = aggregateTopCustomers(orders, usersById, 10)

    return { success: true, newCustomers, topCustomers }
  } catch (err) {
    console.error('[getCustomerHighlights] error:', err)
    return { success: false, message: '获取新客大户失败' }
  }
}
```

> 说明：
> - `toBJDateParts` 用"把 wall clock 视为 UTC"的方式取北京时间的年月日；`shiftDate` 同理减 30 天。
> - 订单 `where({ date: _.gte(dateStart30).lte(todayStr) })` 在数据库层就把窗口裁好，无需二次 `.filter()`。
> - `users.create_time` 是 `Date.now()` 的毫秒时间戳，`_.gte(now - 30*86400000)` 即可；与聚合层的">= cutoff"语义一致。

- [ ] **Step 2: 语法检查**

```bash
node --check cloudfunctions/getCustomerHighlights/index.js
```

期望：无输出（成功）。

- [ ] **Step 3: 提交**

```bash
git add cloudfunctions/getCustomerHighlights/index.js
git commit -m "feat(highlights): add getCustomerHighlights cloud function"
```

---

### Task 3: `miniprogram/utils/db.js` 暴露封装

**Files:**
- Modify: `miniprogram/utils/db.js:158-176` (module.exports 块)

**Interfaces:**
- Produces: `getCustomerHighlights(): Promise<{ newCustomers: [...≤10], topCustomers: [...≤10] }>`
- Produces: `getUserAllOrders(customerId): Promise<{ data: Array }>` —— 复用 `getUserOrderHistory(90)` 后按 `customer_id` 客户端过滤。

- [ ] **Step 1: 在 `miniprogram/utils/db.js` `module.exports` 之前新增函数**

在 `miniprogram/utils/db.js:155` 末尾（`getOrdersByDate` 函数结束 `}` 后、`module.exports` 前）插入：

```js

function getCustomerHighlights() {
  return wx.cloud.callFunction({
    name: 'getCustomerHighlights',
    data: {}
  }).then(res => {
    if (res.result && res.result.success) {
      return {
        newCustomers: res.result.newCustomers || [],
        topCustomers: res.result.topCustomers || []
      }
    }
    return { newCustomers: [], topCustomers: [] }
  })
}

function getUserAllOrders(customerId) {
  return getUserOrderHistory(90).then(res => {
    const filtered = (res.data || []).filter(o => o.customer_id === customerId)
    return { data: filtered }
  })
}
```

- [ ] **Step 2: 导出这两个函数**

将 `module.exports` 块改为：

```js
module.exports = {
  db,
  _,
  getMenuByDate,
  getAllProducts,
  addProduct,
  updateProduct,
  deleteProduct,
  getUserTodayOrder,
  getUserOrderHistory,
  getUserAllOrders,
  getAdminTodayOrders,
  getAdminOrderHistory,
  getOrdersByDate,
  getCustomerHighlights,
  updateOrderStatus,
  cancelOrder,
  deleteOrder,
  getDateStr,
  getBJDateStr,
  getTodayBJDateStr
}
```

- [ ] **Step 3: 语法检查**

```bash
node --check miniprogram/utils/db.js
```

期望：无输出（成功）。

- [ ] **Step 4: 提交**

```bash
git add miniprogram/utils/db.js
git commit -m "feat(db): expose getCustomerHighlights and getUserAllOrders"
```

---

### Task 4: `pages/admin/history.{js,wxml,wxss}` UI 集成

**Files:**
- Modify: `miniprogram/pages/admin/history.js`
- Modify: `miniprogram/pages/admin/history.wxml`
- Modify: `miniprogram/pages/admin/history.wxss`

**Interfaces:**
- Consumes: `getCustomerHighlights`, `getUserAllOrders`（从 `../../utils/db`）。
- Produces: data 字段 `newCustomers`, `topCustomers`, `highlightsLoading`。
- Produces: 方法 `loadHighlights()`, `openCustomerHighlights(e)`。

- [ ] **Step 1: 修改 `history.js` 的引入**

将 `miniprogram/pages/admin/history.js:3` 替换为：

```js
const { getAdminOrderHistory, getCustomerHighlights, getUserAllOrders } = require('../../utils/db')
```

- [ ] **Step 2: 在 `data` 中新增字段**

将 `miniprogram/pages/admin/history.js:5-31` 的 `data` 对象，**在 `loading` 之后**新增三个字段。最终 `data` 形如：

```js
  data: {
    loading: true,
    highlightsLoading: false,
    newCustomers: [],
    topCustomers: [],
    orderMode: 'order',
    viewMode: 'week',
    queryDays: 7,
    customDateStart: '',
    customDateEnd: '',
    showDatePicker: false,
    dailyList: [],
    customerList: [],
    showDetail: false,
    detailTitle: '',
    detailOrders: [],
    detailLoading: false,
    statusText: {
      pending: '待取货',
      completed: '已完成',
      cancelled: '已取消'
    }
  },
```

- [ ] **Step 3: 修改 `onLoad` 调用 `loadHighlights`**

将 `history.js:33-36` 的 `onLoad` 改为：

```js
  onLoad() {
    this.checkLogin()
    this.loadOrderMode()
    this.loadHighlights()
  },
```

- [ ] **Step 4: 修改 `onShow` 也调一次**

将 `history.js:38-42` 的 `onShow` 改为：

```js
  onShow() {
    if (app.globalData.adminInfo) {
      this.loadData()
      this.loadHighlights()
    }
  },
```

- [ ] **Step 5: 在文件中新增两个方法**

在 `history.js:42` `loadOrderMode` 函数体之后、`checkLogin` 之前插入：

```js

  loadHighlights() {
    this.setData({ highlightsLoading: true })
    getCustomerHighlights().then(({ newCustomers, topCustomers }) => {
      this.setData({ newCustomers, topCustomers, highlightsLoading: false })
    }).catch(() => {
      this.setData({ highlightsLoading: false })
    })
  },

  openCustomerHighlights(e) {
    const { id } = e.currentTarget.dataset
    if (!id) return
    this.setData({ highlightsLoading: true })
    getUserAllOrders(id).then(({ data }) => {
      this.setData({
        showDetail: true,
        detailTitle: '用户全部订单',
        detailOrders: data,
        highlightsLoading: false
      })
    }).catch(() => {
      this.setData({ highlightsLoading: false })
    })
  },
```

- [ ] **Step 6: `history.wxml` 插入 `highlights-bar`**

将 `miniprogram/pages/admin/history.wxml:31`（`<view wx:else>` 开始）紧接其后插入新块；并在 `filter-bar` 之前：

```xml
<view class="highlights-bar">
  <view class="highlights-col">
    <view class="highlights-title">新客</view>
    <view wx:if="{{newCustomers.length === 0}}" class="highlights-empty">暂无</view>
    <view wx:for="{{newCustomers}}" wx:key="_id"
          class="highlights-row" data-id="{{item._id}}"
          bindtap="openCustomerHighlights">
      <image wx:if="{{item.avatarUrl}}" src="{{item.avatarUrl}}" class="highlights-avatar" />
      <view wx:else class="highlights-avatar-placeholder">👤</view>
      <view class="highlights-name">{{item.nickname || '未知用户'}}</view>
      <view class="highlights-meta">{{item.registeredDate}}</view>
    </view>
    <view wx:for="{{[].constructor(10 - newCustomers.length)}}" wx:key="*this"
          class="highlights-row placeholder" />
  </view>

  <view class="highlights-col">
    <view class="highlights-title">大户</view>
    <view wx:if="{{topCustomers.length === 0}}" class="highlights-empty">暂无</view>
    <view wx:for="{{topCustomers}}" wx:key="_id"
          class="highlights-row" data-id="{{item._id}}"
          bindtap="openCustomerHighlights">
      <image wx:if="{{item.avatarUrl}}" src="{{item.avatarUrl}}" class="highlights-avatar" />
      <view wx:else class="highlights-avatar-placeholder">👤</view>
      <view class="highlights-name">{{item.nickname || '未知用户'}}</view>
      <view class="highlights-meta">{{item.orderCount}} 单</view>
    </view>
    <view wx:for="{{[].constructor(10 - topCustomers.length)}}" wx:key="*this"
          class="highlights-row placeholder" />
  </view>
</view>
```

> 说明：占位行 `wx:for="{{[].constructor(10 - newCustomers.length)}}"` 在用户不足 10 时填充空行，保持两块卡片高度稳定。当数量为 0 时 `10-0=10` 会渲染 10 个占位行，但同列上方已用 `wx:if` 展示"暂无"——两者共存时 0 数据仍展示 10 个空行高度，与 10 行数据卡片等高。`data-id` 与 `bindtap="openCustomerHighlights"` 配合 `e.currentTarget.dataset.id` 读取。

- [ ] **Step 7: `history.wxss` 追加样式**

在 `history.wxss` 文件末尾追加：

```css
.highlights-bar {
  display: flex;
  gap: 16rpx;
  padding: 16rpx;
  background: #f8f8f8;
}
.highlights-col {
  flex: 1;
  background: #fff;
  border-radius: 12rpx;
  padding: 12rpx;
}
.highlights-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #1f1f1f;
  margin-bottom: 12rpx;
}
.highlights-row {
  display: flex;
  align-items: center;
  height: 64rpx;
  padding: 0 8rpx;
}
.highlights-row.placeholder {
  height: 64rpx;
  pointer-events: none;
}
.highlights-avatar {
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  margin-right: 12rpx;
  background: #eee;
}
.highlights-avatar-placeholder {
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  margin-right: 12rpx;
  background: #eee;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22rpx;
  color: #999;
}
.highlights-name {
  flex: 1;
  font-size: 26rpx;
  color: #1f1f1f;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.highlights-meta {
  font-size: 22rpx;
  color: #8e8e93;
  margin-left: 8rpx;
}
.highlights-empty {
  font-size: 24rpx;
  color: #8e8e93;
  text-align: center;
  padding: 16rpx 0;
}
```

- [ ] **Step 8: 语法检查 + 现有回归**

```bash
node --check miniprogram/pages/admin/history.js && node tests/phone-utils-test.js && node tests/menu-draft-state-test.js && node tests/menu-date-state-test.js && node tests/getCustomerHighlights-test.js
```

期望：4 个 `[TEST_SUCCESS]` 行。

- [ ] **Step 9: 提交**

```bash
git add miniprogram/pages/admin/history.js miniprogram/pages/admin/history.wxml miniprogram/pages/admin/history.wxss
git commit -m "feat(admin-history): add new/top customer dashboard"
```

---

### Task 5: 最终验证

**Files:** （无新增）

- [ ] **Step 1: 全量单测与语法检查**

```bash
node --check cloudfunctions/getCustomerHighlights/lib/aggregate.js && \
node --check cloudfunctions/getCustomerHighlights/index.js && \
node --check miniprogram/utils/db.js && \
node --check miniprogram/pages/admin/history.js && \
node tests/phone-utils-test.js && \
node tests/menu-draft-state-test.js && \
node tests/menu-date-state-test.js && \
node tests/getCustomerHighlights-test.js
```

期望：4 个 `[TEST_SUCCESS]`，无 `SyntaxError`。

- [ ] **Step 2: 检查工作区状态**

```bash
git status --short
```

期望：本任务相关文件全部已提交；只剩已存在的 untracked/modified 项（`cloudfunctions/*/package-lock.json`、`db_data/config.json`、`project.config.json`、`request.md`、`tcb-db-operations.md`、`瞪眼订单v2.html`、`cloudfunctions/batchDeleteOrders/`），无新增意外文件。

- [ ] **Step 3: 检查 git log**

```bash
git log --oneline -8
```

期望：最近 4 条 commit 为本次任务：

```
feat(admin-history): add new/top customer dashboard
feat(db): expose getCustomerHighlights and getUserAllOrders
feat(highlights): add getCustomerHighlights cloud function
feat(highlights): add customer aggregation helpers
```

（其前为 `08c364b docs: clarify historical first-order tie-break` 及更早的 spec/plan 提交。）