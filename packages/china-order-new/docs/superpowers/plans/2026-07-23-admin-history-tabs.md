# 店长端历史订单「普通/高级查询」Tab 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把店长端历史订单页面顶部「新客户 / 大客户」从常驻仪表区改造成与「普通查询」并列的顶级 Tab；高级 Tab 下二级单选「新客户 / 大客户」按需加载；点击用户复用 `openCustomerHighlights`。

**Architecture:** 云函数 `getCustomerHighlights` 增加 `event.type` 参数并按 `new / top / all` 三分支早返回（向后兼容缺省）；前端 `utils/db.js` 透传 type；页面新增 `queryType / highTab` 状态 + 顶部双层 Tab + 高级区单列渲染；复用既有 `openCustomerHighlights` 和 `.highlights-*` 样式。

**Tech Stack:** 微信小程序原生 + CloudBase 云函数 + Node 单元测试（仅依赖 `assert`）。

## Global Constraints

- 北京时间 (UTC+8) 用于"近 30 天"窗口计算。
- 不重写现有时间筛选（7/30/90/自定义）；不动现有 4 个视图；不动既有未跟踪文件。
- 不引入新依赖。
- 每完成一任务立即 `git commit`；每个测试脚本以 `[TEST_SUCCESS]` 行作为通过标志。
- 不动既有 LSP 警告（`history.js` 的 `forEach` 回调返回值警告）。
- 二级单选项文案：**新客户 / 大客户**（明确写在文案里）。
- 云函数 `getCustomerHighlights` 缺省 `event.type` 或 `'all'` 必须保持现状双查行为（向后兼容）。

---

## File Structure

- Create `tests/getCustomerHighlights-type-test.js` —— Node 单测，模拟云函数 `event.type` 三分支。
- Modify `cloudfunctions/getCustomerHighlights/index.js` —— 入口根据 `event.type` 走对应分支；缺省/非法 = all（双查）。
- Modify `miniprogram/utils/db.js` —— `getCustomerHighlights(opts)` 透传 `type`。
- Modify `miniprogram/pages/admin/history.js` —— 新增 `queryType / highTab`；新增 `switchQueryType / switchHighTab`；`loadHighlights` 改按需加载；`onLoad` 不再主动拉高级数据。
- Modify `miniprogram/pages/admin/history.wxml` —— 顶部插入 `query-type-tabs`；高级区整体 `wx:if` 包裹并改为单列渲染；二级 `advanced-tabs` 顶部。
- Modify `miniprogram/pages/admin/history.wxss` —— 追加 `.query-type-tabs / .advanced-tabs / .highlights-col.single`。

---

### Task 1: 云函数 `event.type` 三分支 + Node 单测

**Files:**
- Modify: `cloudfunctions/getCustomerHighlights/index.js`
- Create: `tests/getCustomerHighlights-type-test.js`

**Interfaces:**
- Consumes: `aggregateNewCustomers`, `aggregateTopCustomers` from `./lib/aggregate.js`（已存在）。
- Produces:
  - `event.type === 'new'` → `{ success:true, newCustomers: [...≤10], topCustomers: [] }`
  - `event.type === 'top'` → `{ success:true, newCustomers: [], topCustomers: [...≤10] }`
  - `event.type === 'all'` / 缺省 / 其它 → `{ success:true, newCustomers, topCustomers }`（现状双查行为）
  - 抛错 → `{ success:false, message:'获取新客户/大客户失败' }`

- [ ] **Step 1: 编写失败测试 `tests/getCustomerHighlights-type-test.js`**

```js
const assert = require('assert')
const path = require('path')

// 用 Node 直接 require 云函数入口前，先把 wx-server-sdk 桩出来，
// 让 `cloud.init / cloud.database` 不抛错；并把 collection 桩成可注入的
// 单测 driver。
const Module = require('module')
const originalResolve = Module._resolveFilename
const originalLoad = Module._load

let driver = null
Module._load = function (request, parent, ...rest) {
  if (request === 'wx-server-sdk') {
    return {
      init() {},
      DYNAMIC_CURRENT_ENV: 'mock-env',
      database() {
        return {
          command: {
            gte(v) { return { __gte: v, lte(other) { return { __gte: v, __lte: other } } } },
            lte(v) { return { __lte: v } },
            in(arr) { return { __in: arr } }
          },
          collection(name) {
            return {
              name,
              _driver: driver,
              where(cond) { return this },
              orderBy() { return this },
              limit() { return this },
              async get() {
                if (!this._driver || !this._driver[this.name]) return { data: [] }
                const data = this._driver[this.name].filter(rec => matchCond(cond, rec)) || []
                return { data }
              }
            }
          }
        }
      }
    }
  }
  return originalLoad.call(this, request, parent, ...rest)
}

function matchCond(cond, rec) {
  if (!cond) return true
  if (cond.__gte !== undefined && (rec.create_time === undefined || rec.create_time < cond.__gte)) return false
  if (cond.__lte !== undefined && (rec.create_time === undefined || rec.create_time > cond.__lte)) return false
  if (cond.__in && !cond.__in.includes(rec._id)) return false
  if (typeof cond === 'string') return rec._id === cond
  return true
}

const handlerPath = path.resolve(__dirname, '../cloudfunctions/getCustomerHighlights/index.js')
delete require.cache[handlerPath]
const handler = require(handlerPath)

// --- helper data ---
const NOW = Date.now()
const usersNew = [
  { _id: 'u1', nickname: '甲', create_time: NOW - 1 * 86400000 },
  { _id: 'u2', nickname: '乙', create_time: NOW - 5 * 86400000 },
  { _id: 'u3', nickname: '丙', create_time: NOW - 60 * 86400000 } // 超出窗口
]
const orders30d = [
  { customer_id: 'u1', date: '2026-07-22', status: 'pending' },
  { customer_id: 'u2', date: '2026-07-21', status: 'completed' }
]
const usersById = {
  u1: { _id: 'u1', nickname: '甲' },
  u2: { _id: 'u2', nickname: '乙' }
}

// --- branch: type='new' ---
driver = {
  users: usersNew,
  orders: orders30d
}
;(async () => {
  const r1 = await handler.main({ type: 'new' }, {})
  assert.strictEqual(r1.success, true, 'type=new 应成功')
  assert.strictEqual(r1.newCustomers.length, 2, 'type=new 应只查 users，u3 超出窗口')
  assert.strictEqual(r1.topCustomers.length, 0, 'type=new 不应返回 topCustomers')

  // --- branch: type='top' ---
  driver = {
    users: usersById,
    orders: orders30d
  }
  const r2 = await handler.main({ type: 'top' }, {})
  assert.strictEqual(r2.success, true, 'type=top 应成功')
  assert.strictEqual(r2.newCustomers.length, 0, 'type=top 不应返回 newCustomers')
  assert.strictEqual(r2.topCustomers.length, 2, 'type=top 应返回 topCustomers')

  // --- branch: type='all' (向后兼容) ---
  driver = {
    users: usersNew,
    orders: orders30d
  }
  const r3 = await handler.main({ type: 'all' }, {})
  assert.strictEqual(r3.success, true, 'type=all 应成功')
  assert.ok(r3.newCustomers.length >= 1, 'type=all 双查应返回 newCustomers')
  assert.ok(r3.topCustomers.length >= 1, 'type=all 双查应返回 topCustomers')

  // --- branch: 缺省 type (向后兼容) ---
  const r4 = await handler.main({}, {})
  assert.strictEqual(r4.success, true, '缺省 type 应成功')
  assert.ok(r4.newCustomers.length >= 1, '缺省 type 双查应返回 newCustomers')
  assert.ok(r4.topCustomers.length >= 1, '缺省 type 双查应返回 topCustomers')

  // --- branch: 非法 type 视为 all ---
  const r5 = await handler.main({ type: 'bogus' }, {})
  assert.strictEqual(r5.success, true, '非法 type 应视为 all')
  assert.ok(r5.newCustomers.length >= 1, '非法 type 应返回 newCustomers')

  console.log('[TEST_SUCCESS] 新客户大客户 type 分支校验通过')
  Module._load = originalLoad
  process.exit(0)
})().catch(err => {
  console.error(err)
  process.exit(1)
})
```

- [ ] **Step 2: 运行测试，确认失败**

```bash
node --check tests/getCustomerHighlights-type-test.js && node tests/getCustomerHighlights-type-test.js
```

期望：失败（云函数入口还未读 `event.type`，并且当前实现没有暴露 `handler.main`）。看到 `handler.main is not a function` 或类似 `success:false` 即视为 RED。

- [ ] **Step 3: 修改 `cloudfunctions/getCustomerHighlights/index.js` 支持 `event.type` 分支**

替换 `exports.main = async () => {` 为：

```js
exports.main = async (event = {}) => {
  const type = event.type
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

    if (type === 'new') {
      return { success: true, newCustomers, topCustomers: [] }
    }

    const orderRes = await db.collection('orders')
      .where({ date: _.gte(dateStart30).lte(todayStr) })
      .limit(500)
      .get()
    const orders = orderRes.data || []

    if (type === 'top') {
      const customerIds = [...new Set(orders.map(o => o.customer_id).filter(Boolean))]
      const usersById = await fetchUsersById(customerIds)
      const topCustomers = aggregateTopCustomers(orders, usersById, 10)
      return { success: true, newCustomers: [], topCustomers }
    }

    const customerIds = [...new Set(orders.map(o => o.customer_id).filter(Boolean))]
    const usersById = await fetchUsersById(customerIds)
    const topCustomers = aggregateTopCustomers(orders, usersById, 10)
    return { success: true, newCustomers, topCustomers }
  } catch (err) {
    console.error('[getCustomerHighlights] error:', err)
    return { success: false, message: '获取新客户/大客户失败' }
  }
}

async function fetchUsersById(customerIds) {
  const usersById = {}
  if (customerIds.length === 0) return usersById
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
  return usersById
}
```

> 说明：把原本散在 try 块内的"用户批量补 nickname"逻辑抽到 `fetchUsersById` 顶层函数，三条分支复用；保持原有 `.limit(500)` 与 30 天窗口过滤；`type='new'` 直接早返回不查 orders；`type='top'` 跳过 newCustomers；其它走 all。

- [ ] **Step 4: 运行测试，确认通过**

```bash
node --check cloudfunctions/getCustomerHighlights/index.js && node tests/getCustomerHighlights-type-test.js
```

期望：输出 `[TEST_SUCCESS] 新客户大客户 type 分支校验通过`。

- [ ] **Step 5: 提交**

```bash
git add cloudfunctions/getCustomerHighlights/index.js tests/getCustomerHighlights-type-test.js
git commit -m "feat(highlights): add type branch in getCustomerHighlights"
```

---

### Task 2: `miniprogram/utils/db.js` 透传 `type`

**Files:**
- Modify: `miniprogram/utils/db.js` `getCustomerHighlights` 函数体

**Interfaces:**
- Produces: `getCustomerHighlights(opts = {}): Promise<{ newCustomers, topCustomers }>`，`opts.type` 不为空字符串且不为 `'all'` 时透传 `{ type: opts.type }` 到 `wx.cloud.callFunction`。

- [ ] **Step 1: 替换 `getCustomerHighlights` 函数体**

将：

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
```

替换为：

```js
function getCustomerHighlights(opts = {}) {
  const type = opts && opts.type
  const data = (type && type !== 'all') ? { type } : {}
  return wx.cloud.callFunction({
    name: 'getCustomerHighlights',
    data
  }).then(res => {
    if (res.result && res.result.success) {
      return {
        newCustomers: res.result.newCustomers || [],
        topCustomers: res.result.topCustomers || []
      }
    }
    return { newCustomers: [], topCustomers: [] }
  }).catch(() => ({ newCustomers: [], topCustomers: [] }))
}
```

- [ ] **Step 2: 语法检查**

```bash
node --check miniprogram/utils/db.js
```

期望：无输出（成功）。

- [ ] **Step 3: 提交**

```bash
git add miniprogram/utils/db.js
git commit -m "feat(db): pass type to getCustomerHighlights"
```

---

### Task 3: `pages/admin/history.js` 新增状态与按需加载

**Files:**
- Modify: `miniprogram/pages/admin/history.js`

**Interfaces:**
- 新增 data：`queryType='normal'`、`highTab='new'`。
- 新增方法 `switchQueryType(e)`：仅切换 `queryType`，并在需要时按 `highTab` 单侧加载（缓存命中跳过）。
- 新增方法 `switchHighTab(e)`：切换 `highTab` 并按需加载。
- 修改 `loadHighlights()`：行为兼容——无 type 参数（all），仍可独立调用做全量刷新；`onLoad` 不再调用 `loadHighlights()`，由切到高级时按需触发。

- [ ] **Step 1: 修改 require 与 data**

替换 `miniprogram/pages/admin/history.js:3`：

```js
const { getAdminOrderHistory, getCustomerHighlights, getUserAllOrders } = require('../../utils/db')
```

替换 data 块（保留现有全部字段）—— 在 `highlightsLoading: false,` 之后新增：

```js
queryType: 'normal',
highTab: 'new',
```

- [ ] **Step 2: 修改 `onLoad` 不再主动拉高级数据**

替换 `onLoad`：

```js
onLoad() {
  this.checkLogin()
  this.loadOrderMode()
},
```

- [ ] **Step 3: 在 `openCustomerHighlights` 之后新增两个方法**

在 `openCustomerHighlights(e)` 函数体的末尾 `},` 后插入：

```js

switchQueryType(e) {
  const { type } = e.currentTarget.dataset
  if (type !== 'normal' && type !== 'advanced') return
  if (type === this.data.queryType) return
  this.setData({ queryType: type })
  if (type === 'advanced') {
    const tab = this.data.highTab
    const loaded = tab === 'new'
      ? (this.data.newCustomers || []).length > 0
      : (this.data.topCustomers || []).length > 0
    if (!loaded) {
      this.loadHighlights({ type: tab })
    }
  }
},

switchHighTab(e) {
  const { tab } = e.currentTarget.dataset
  if (tab !== 'new' && tab !== 'top') return
  if (tab === this.data.highTab) return
  this.setData({ highTab: tab })
  const loaded = tab === 'new'
    ? (this.data.newCustomers || []).length > 0
    : (this.data.topCustomers || []).length > 0
  if (!loaded) {
    this.loadHighlights({ type: tab })
  }
},

loadHighlights(opts = {}) {
  const { type } = opts
  this.setData({ highlightsLoading: true })
  getCustomerHighlights(type ? { type } : {}).then(({ newCustomers, topCustomers }) => {
    const patch = { highlightsLoading: false }
    if (type === 'new') patch.newCustomers = newCustomers
    else if (type === 'top') patch.topCustomers = topCustomers
    else {
      patch.newCustomers = newCustomers
      patch.topCustomers = topCustomers
    }
    this.setData(patch)
  }).catch(() => {
    this.setData({ highlightsLoading: false })
  })
},
```

> 说明：`loadHighlights` 兼容旧调用（无参 = all 双查）。`switchQueryType` / `switchHighTab` 在缓存命中时跳过调用，避免重复拉取；缓存策略只看长度（>0 视为已加载）。已存在的 `openCustomerHighlights` 不动；`onShow` 中现有的 `this.loadHighlights()` 调用一并删除（高级数据按需触发）。

- [ ] **Step 4: 修改 `onShow` 不再调 `loadHighlights`**

替换 `onShow`：

```js
onShow() {
  if (app.globalData.adminInfo) {
    this.loadData()
  }
},
```

- [ ] **Step 5: 语法检查**

```bash
node --check miniprogram/pages/admin/history.js
```

期望：无输出（成功）。

- [ ] **Step 6: 提交**

```bash
git add miniprogram/pages/admin/history.js
git commit -m "feat(admin-history): add queryType and on-demand loading"
```

---

### Task 4: `history.wxml` 顶部双层 Tab + 高级区单列

**Files:**
- Modify: `miniprogram/pages/admin/history.wxml`

**Interfaces:**
- 顶部 `query-type-tabs` 二选一：普通 / 高级。
- 普通区与高级区互斥渲染（`wx:if`）。
- 高级区：顶部 `advanced-tabs` 二选一（新客户 / 大客户），下面单列 `highlights-col.single` 渲染对应数组。

- [ ] **Step 1: 在 `wx:else` 块最顶端插入一级 Tab**

将：

```xml
  <view wx:else>
    <view class="highlights-bar">
      <view class="highlights-col">
        <view class="highlights-title">新客</view>
        ...
      </view>

      <view class="highlights-col">
        <view class="highlights-title">大户</view>
        ...
      </view>
    </view>

    <view class="filter-bar">
```

替换为：

```xml
  <view wx:else>
    <view class="query-type-tabs">
      <view class="tab {{queryType === 'normal' ? 'active' : ''}}"
            bindtap="switchQueryType" data-type="normal">普通查询</view>
      <view class="tab {{queryType === 'advanced' ? 'active' : ''}}"
            bindtap="switchQueryType" data-type="advanced">高级查询</view>
    </view>

    <view wx:if="{{queryType === 'normal'}}">
      <view class="filter-bar">
```

并把原 `highlights-bar` / 双列内容临时移到下面（先保留原文作为「普通区」不再展示的内容）。具体步骤：把原 `highlights-bar` 整块连同 `<view class="filter-bar">` 整体下移到「普通查询」块内，并把整块替换为占位（后续步骤会再覆盖）。

> 简化做法：直接做替换，把上一版 `highlights-bar` 双列块从 `wx:else` 顶部删除；只在普通区内保留 `filter-bar + 订单列表`。高级区用单独 `wx:if="{{queryType === 'advanced'}}"` 块单列渲染。

> 由于该文件改动较大，下面给完整替换目标。请直接执行替换，不分多步：

将整个 `<view wx:else>` ... `</view>`（即从第 31 行起到与对应 `</view>` 结束的整块）整体替换为：

```xml
  <view wx:else>
    <view class="query-type-tabs">
      <view class="tab {{queryType === 'normal' ? 'active' : ''}}"
            bindtap="switchQueryType" data-type="normal">普通查询</view>
      <view class="tab {{queryType === 'advanced' ? 'active' : ''}}"
            bindtap="switchQueryType" data-type="advanced">高级查询</view>
    </view>

    <block wx:if="{{queryType === 'normal'}}">
      <view class="filter-bar">
        <view class="view-mode-tabs">
          <view class="tab {{viewMode === 'day' ? 'active' : ''}}" bindtap="switchViewMode" data-mode="day">按日</view>
          <view class="tab {{viewMode === 'week' ? 'active' : ''}}" bindtap="switchViewMode" data-mode="week">按周</view>
          <view class="tab {{viewMode === 'month' ? 'active' : ''}}" bindtap="switchViewMode" data-mode="month">按月</view>
          <view class="tab {{viewMode === 'customer' ? 'active' : ''}}" bindtap="switchViewMode" data-mode="customer">按用户</view>
        </view>
        <view class="query-days-tabs">
          <view class="tab {{queryDays === 7 ? 'active' : ''}}" bindtap="onQueryChange" data-days="7">近7天</view>
        </view>
      </view>
      <!-- 既有订单列表块保持原样（detail-list 等） -->
    </block>

    <block wx:if="{{queryType === 'advanced'}}">
      <view class="advanced-tabs">
        <view class="tab {{highTab === 'new' ? 'active' : ''}}"
              bindtap="switchHighTab" data-tab="new">新客户</view>
        <view class="tab {{highTab === 'top' ? 'active' : ''}}"
              bindtap="switchHighTab" data-tab="top">大客户</view>
      </view>

      <view wx:if="{{highTab === 'new'}}" class="highlights-col single">
        <view class="highlights-title">新客户（近30天）</view>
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

      <view wx:if="{{highTab === 'top'}}" class="highlights-col single">
        <view class="highlights-title">大客户（近30天）</view>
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
    </block>
  </view>
```

> 说明：上面 `<block wx:if="{{queryType === 'normal'}}">` 块只示范替换头部；其后原本文件里的「filter-bar 中其它 query-days-tabs / 自定义 / dailyList / customerList」等所有内容必须**保持原样**紧接其后，最后用 `</block>` 关闭。具体的整体文件以 `history.wxml` 替换前的内容为准（filter-bar 与订单列表完全不动，只在外层加 `<block>` 包裹）。**实施时请整体重写 `history.wxml`，不要做局部 patch**，避免遗漏。

- [ ] **Step 2: 提交**

```bash
git add miniprogram/pages/admin/history.wxml
git commit -m "feat(admin-history): render query-type and advanced tabs"
```

---

### Task 5: `history.wxss` 追加 3 组样式

**Files:**
- Modify: `miniprogram/pages/admin/history.wxss`（末尾追加）

- [ ] **Step 1: 追加样式**

```bash
cat >> miniprogram/pages/admin/history.wxss <<'CSS_END'

.query-type-tabs,
.advanced-tabs {
  display: flex;
  gap: 8rpx;
  padding: 16rpx;
  background: #f8f8f8;
}
.query-type-tabs .tab,
.advanced-tabs .tab {
  padding: 12rpx 24rpx;
  font-size: 26rpx;
  color: #1f1f1f;
  background: #fff;
  border-radius: 8rpx;
}
.query-type-tabs .tab.active,
.advanced-tabs .tab.active {
  background: #1f1f1f;
  color: #fff;
}
.highlights-col.single {
  margin: 16rpx;
}
CSS_END
```

- [ ] **Step 2: 提交**

```bash
git add miniprogram/pages/admin/history.wxss
git commit -m "feat(admin-history): style query-type and advanced tabs"
```

---

### Task 6: 最终验证

**Files:** （无新增）

- [ ] **Step 1: 全量语法检查 + 既有测试**

```bash
node --check cloudfunctions/getCustomerHighlights/index.js && \
node --check miniprogram/utils/db.js && \
node --check miniprogram/pages/admin/history.js && \
node tests/phone-utils-test.js && \
node tests/menu-draft-state-test.js && \
node tests/menu-date-state-test.js && \
node tests/getCustomerHighlights-test.js && \
node tests/getCustomerHighlights-type-test.js
```

期望：5 个 `[TEST_SUCCESS]`，无 `SyntaxError`。

- [ ] **Step 2: 检查工作区状态**

```bash
git status --short
```

期望：本任务相关文件全部已提交；只剩已存在的 untracked/modified 项（`cloudfunctions/*/package-lock.json`、`db_data/config.json`、`project.config.json`、`request.md`、`tcb-db-operations.md`、`瞪眼订单v2.html`、`cloudfunctions/batchDeleteOrders/`），无新增意外文件。

- [ ] **Step 3: 检查 git log**

```bash
git log --oneline -8
```

期望：最近 5 条 commit 为本次任务：

```
feat(admin-history): style query-type and advanced tabs
feat(admin-history): render query-type and advanced tabs
feat(admin-history): add queryType and on-demand loading
feat(db): pass type to getCustomerHighlights
feat(highlights): add type branch in getCustomerHighlights
```

（其前为 `f3d6583 feat(admin-history): add new/top customer dashboard` 等上一版提交。）