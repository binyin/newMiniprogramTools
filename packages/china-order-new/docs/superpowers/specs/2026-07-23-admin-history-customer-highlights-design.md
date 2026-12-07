# 店长端历史订单页面：新增"新客/大户"顶部仪表区

- 日期：2026-07-23
- 范围：店长端 `pages/admin/history` 页面 + 新云函数 `getCustomerHighlights`
- 不在范围内：现有时间维度（7/30/90/自定义）筛选逻辑；现有 4 个视图（按日/按周/按月/按用户）；`getAdminOrderHistory` 既有签名

## 背景

现状：
- `pages/admin/history.wxml:32-45` 顶部已有"按日/按周/按月/按用户"视图切换 + "近 7/30/90 天 / 自定义"时间筛选，全部即时生效。
- `pages/admin/history.js:7-31` `viewMode/queryDays/customDateStart/...` 状态变量已存在。
- `cloudfunctions/getAdminOrderHistory/index.js` 已支持按 `date` 区间查询并按 `customer_id` 过滤（`customerId` 参数已在签名里但 UI 未暴露）。
- `cloudfunctions/saveUser/index.js:62` 用户首次入库时已写 `create_time: Date.now()`，可作为"新客"判定依据。
- 数据库集合：`orders`（订单）、`users`（用户档案，含 `_id=OPENID`、`nickname`、`avatarUrl`、`create_time`）。

需求：店长希望在历史订单页面顶部一眼看到"近 30 天新增的 10 个新客"和"近 30 天订单数前 10 的大户"，方便快速运营。不引入新的查询维度，保持现有时间筛选逻辑不变。

## 目标

- 在历史订单页面顶部新增两个简洁区块："新客"、"大户"。
- 数据来自新云函数 `getCustomerHighlights`，独立于现有 `getAdminOrderHistory`。
- 点击任一用户项，进入该用户**全部历史订单详情**（与时间筛选无关）。
- 不动现有时间维度筛选、不动现有 4 个视图。

## 规则

### 时间窗口
- "近 30 天" = 当前北京时间 - 30 天 到 当前北京时间。
- 边界取北京时间的当日 00:00 起算与当日 23:59:59.999 止。
- 现有 `pages/admin/history.js:155-167` 中"指定日期范围"的 `loadDailyDataByRange` 与之无关，本特性只用固定"近 30 天"窗口。

### 新客
- 取 `users` 集合中 `create_time` 落在近 30 天内的用户。
- 按 `create_time` DESC（最新注册在前）。
- 最多取 10 个；不足 10 时按实际数量展示，留空占位。
- 展示字段：`avatarUrl`（无则 `👤` 占位）、`nickname`（无则 `未知用户`）、注册日（`M-D` 格式）。

### 大户
- 取 `orders` 集合中 `date` 落在近 30 天内的订单（按 `date` 字段字符串 `YYYY-MM-DD` 比较），过滤 `status in ['cancelled','hidden']`。
- 按 `customer_id` 分组计数（订单数）。
- 取订单数前 10；订单数并列时按该用户**历史首单日期**（最早一笔订单的 `date`）ASC 排（即老客优先）。
- 不足 10 个用户时按实际数量展示，留空占位。
- 展示字段：`avatarUrl`（无则 `👤`）、`nickname`（无则 `未知用户`）、近 30 天订单数（整数）。

### 详情入口
- 点击"新客"或"大户"任一用户项 → 复用现有 `openDetail` 模式展示该用户全部订单。
- 数据来源：调用 `getUserOrderHistory(days=90)`（已是用户端历史接口的封装，见 `pages/user/history.js`），与时间维度筛选完全独立。
- 复用现有 `detailOrders` 展示结构（`order-card` 样式，`statusText` 映射）。
- 当前阶段不区分订单状态过滤：cancelled/completed/pending 都展示（与现有"按用户"详情一致）。

## 架构

### 新增云函数 `getCustomerHighlights`

文件：`cloudfunctions/getCustomerHighlights/index.js`

```javascript
exports.main = async () => {
  // 1. 计算 BJ 当前时间 Tnow，T30 = Tnow - 30*24*3600*1000
  // 2. newCustomers: db.collection('users').where({ create_time: _.gte(T30) })
  //      .orderBy('create_time','desc').limit(10).get()
  //    → 映射 { _id, nickname, avatarUrl, create_time, registeredDate: 'M-D' }
  // 3. topCustomers:
  //    a) db.collection('orders').where({ date: _.gte(dateStr(T30)) }).limit(500).get()
  //    b) 过滤 status != 'cancelled' && status != 'hidden'
//    c) 按 customer_id 分组计数，排序 DESC，并列时按历史首单 date ASC，limit 10
    //    d) 用这 ≤10 个 _id 查 users 集合补全 nickname/avatarUrl
    //    → 映射 { _id, nickname, avatarUrl, orderCount, firstOrderDate }
  // 4. 返回 { success:true, newCustomers:[...≤10], topCustomers:[...≤10] }
}
```

边界条件：
- 用户无 `avatarUrl` → 字段保留为空字符串，前端用 `👤` 占位。
- 用户无 `nickname` → 字段保留为空字符串，前端用 `未知用户`。
- 数据库分页：`.limit(500)` 与现有 `getAdminOrderHistory` 一致；30 天内订单数 < 500 时单次取完，否则记日志提示升级分页（不在本任务处理）。

### `miniprogram/utils/db.js` 新增封装

```javascript
function getCustomerHighlights() {
  return wx.cloud.callFunction({ name: 'getCustomerHighlights', data: {} })
    .then(res => {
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
  // 复用 getUserOrderHistory 即可，按 90 天上限
  return getUserOrderHistory(90).then(res => {
    const all = (res.data || []).filter(o => o.customer_id === customerId)
    return { data: all }
  })
}

module.exports 增加：getCustomerHighlights, getUserAllOrders
```

### `pages/admin/history.js` 改动

新增 `data` 字段：
```javascript
newCustomers: [],   // [{ _id, nickname, avatarUrl, registeredDate }]
topCustomers: [],   // [{ _id, nickname, avatarUrl, orderCount }]
highlightsLoading: false,
```

新增生命周期：
```javascript
onLoad() {
  this.checkLogin()
  this.loadOrderMode()
  this.loadHighlights()      // 新增
}

onShow() {
  if (app.globalData.adminInfo) {
    this.loadData()
    this.loadHighlights()    // 新增
  }
}

loadHighlights() {
  this.setData({ highlightsLoading: true })
  getCustomerHighlights().then(({ newCustomers, topCustomers }) => {
    this.setData({ newCustomers, topCustomers, highlightsLoading: false })
  }).catch(() => {
    this.setData({ highlightsLoading: false })
  })
}
```

新增点击处理：
```javascript
openCustomerHighlights(e) {
  const { id } = e.currentTarget.dataset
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
}
```

### `pages/admin/history.wxml` 改动

在 `filter-bar` 之前（即 `<view wx:else>` 内最前）插入：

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
    <!-- 占位行：保持卡片高度稳定 -->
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

### `pages/admin/history.wxss` 新增样式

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

## 测试

### 单元测试（Node，无外部依赖）

文件：`tests/getCustomerHighlights-test.js`（新增）

覆盖：
- 新客排序：`create_time` DESC 取前 10。
- 大户排序：订单数 DESC，并列时首单 ASC。
- 边界：取消/隐藏订单不计入大户订单数。
- 不足 10 时按实际返回。

输入：构造固定时间戳的 mock 订单 + 用户集合。Mock 时间 = `2026-07-23 12:00:00` BJ；窗口 = `[2026-06-23 12:00:00, 2026-07-23 12:00:00]`。

输出：验证返回的两个数组内容与排序。

最终输出 `[TEST_SUCCESS] 新客大户聚合校验通过`。

### 现有回归

`tests/phone-utils-test.js`、`tests/menu-draft-state-test.js`、`tests/menu-date-state-test.js` 必须继续通过。

## 关键边界

| 场景 | 行为 |
|---|---|
| 近 30 天内新用户 < 10 | 留空占位行（不显示"暂无"） |
| 近 30 天内新用户 = 0 | 显示"暂无" |
| 近 30 天内订单 = 0 | 大户显示"暂无" |
| 用户无头像 | `👤` 占位（与现有 setting 页一致） |
| 用户无昵称 | "未知用户" |
| `customer_id` 指向已无 `users` 记录 | 大户项 nickname 显示"未知用户"，头像显示 `👤`；详情照常打开 |
| 大户订单数并列 | 按该用户历史首单 date ASC（老客优先） |

## 不在范围

- 不重做时间维度筛选（7/30/90/自定义）逻辑。
- 不动现有 4 个视图（按日/按周/按月/按用户）。
- 不写服务端缓存，每次进页面重新调一次云函数（数据量小，可接受）。
- 不暴露"按用户单选"入口（`getAdminOrderHistory` 的 `customerId` 参数继续保留）。
- 不区分订单状态过滤详情（cancelled/completed/pending 全部展示）。
- 不支持自定义时间窗口（固定"近 30 天"）。
- 不做新客/大户的点击二级筛选（点击即看全量订单）。