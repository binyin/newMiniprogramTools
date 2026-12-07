# 店长端历史订单「普通/高级查询」Tab 设计

## 目标

把现有「店长端历史订单」页面顶部的两块信息（新客户 / 大客户）从「常驻附加仪表区」改造成与「普通查询」并列的顶级 Tab。高级 Tab 下只加载选中那一类；普通 Tab 保留原筛选状态。

## 范围

### 在范围内

- 顶部新增平级 Tab：「普通查询」「高级查询」，默认选中「普通查询」
- 高级 Tab 内二级单选：「新客户」「大客户」，默认「新客户」
- 切换 Tab 保留后台筛选状态（`queryDays` / `viewMode` / `customDateStart` / `customDateEnd`），切回恢复
- 高级 Tab 按 `highTab` 单侧按需加载（已加载缓存跳过）
- 云函数 `getCustomerHighlights` 增加 `event.type` 参数；缺省或 `'all'` 保持现有行为
- 点击用户复用 `openCustomerHighlights`（展示该用户全部订单）

### 不在范围内

- 不修改 7/30/90/自定义筛选；不动现有 4 视图模式；不动既有未跟踪文件
- 不引入新依赖

## 标签文案

- 二级单选项：「新客户」「大客户」

## 数据 / 状态

### 页面 data 新增字段

| 字段 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `queryType` | `'normal' \| 'advanced'` | `'normal'` | 顶部一级 Tab |
| `highTab` | `'new' \| 'top'` | `'new'` | 高级 Tab 内二级单选 |

`newCustomers` / `topCustomers` 已在上一轮（`2026-07-23-admin-history-customer-highlights`）加入；保持不变。

### 云函数 `getCustomerHighlights`

- 入参 `event.type`：`'new' | 'top' | 'all'`，缺省视为 `'all'`
- 分支：
  - `type === 'new'`：只查 `users` 集合（按 `create_time >= now - 30*86400000` 过滤、降序、取前 10），`topCustomers` 返回 `[]`
  - `type === 'top'`：只查 `orders` 集合（按 `date` 30 天窗口 + 用户批量补 nickname），`newCustomers` 返回 `[]`
  - `type === 'all'` 或缺省：现有双查行为（向后兼容）
- 错误处理：捕获异常后返回 `{ success: false, message: '获取新客户/大客户失败' }`；前端 toast 兜底

### 前端封装 `getCustomerHighlights`

- 签名：`getCustomerHighlights({ type } = {})`，传入 `type` 时透传到云函数 `event.type`
- 未传或 `type === 'all'` 不带 type 入参（云函数维持现状）
- 失败统一返回 `{ newCustomers: [], topCustomers: [] }`，让页面继续渲染空状态而非阻塞 UI

## UI / 交互

### 顶层结构

```
顶部 [普通查询 | 高级查询]  (query-type-tabs)
├─ 普通查询: 现状 filter-bar + 订单列表 (不变)
└─ 高级查询: [新客户 | 大客户]  (advanced-tabs)
            └─ 单一高亮列（highlights-col.single）
```

- 一级 Tab：`viewMode-tabs` 风格，2 个 tab，左对齐
- 二级 Tab：「新客户」「大客户」同样 `viewMode-tabs` 风格
- 高级区仅渲染单列（不再并列两块），复用现有 `.highlights-*` 样式
- 渲染边界：高级区整体包在 `wx:if="{{queryType === 'advanced'}}"`

### 交互

| 动作 | 结果 |
|------|------|
| 进入页面 | 默认 `queryType='normal'`，不主动拉高级数据 |
| 切到「高级查询」 | 若当前 `newCustomers`/`topCustomers` 为空则按 `highTab` 单侧加载；否则复用 |
| 切到「新客户」 | 若 `newCustomers` 已加载，跳过；否则 `getCustomerHighlights({type:'new'})` |
| 切到「大客户」 | 同上，type='top' |
| 切回「普通查询」 | 保留并复用现有 `queryDays/viewMode/customDate*`，不重置；不重拉历史订单 |
| 点击用户 | 复用 `openCustomerHighlights(e)` |

### 样式新增（仅 3 组）

- `.query-type-tabs` —— 一级 Tab 容器
- `.advanced-tabs` —— 二级 Tab 容器
- `.highlights-col.single` —— 单列样式（无 flex 拆分；沿用原 `.highlights-col` 圆角/底色）

其余 `.highlights-row / .highlights-avatar / .highlights-avatar-placeholder / .highlights-name / .highlights-meta / .highlights-empty` 一律复用，不重复定义。

### 占位行

- 高级 Tab 列表不足 10 时继续用 `wx:for="{{[].constructor(10 - currentList.length)}}"` 填充空行，保持列高稳定
- 单列；不再为另一侧补占位

## 错误与回退

- 云函数失败 → 前端仍渲染空状态（默认 `[]`），Toast「获取新客户/大客户失败」
- 高级 → 普通 切换不重置任何筛选状态；普通筛选状态变更不影响高级区
- 已加载数据缓存：`newCustomers` / `topCustomers` 任一侧非空即视为已加载；不再二次拉取

## 测试

### 既有

- `tests/getCustomerHighlights-test.js` —— 聚合层 `aggregateNewCustomers` / `aggregateTopCustomers` / `formatMD`，保持通过

### 新增

- `tests/getCustomerHighlights-type-test.js` —— Node 单测，模拟云函数 `event.type` 三分支（`new` / `top` / `all`）：
  - 验证 `type='new'` 时 `topCustomers.length === 0` 且 `newCustomers` 走聚合
  - 验证 `type='top'` 时 `newCustomers.length === 0` 且 `topCustomers` 走聚合
  - 验证 `type='all'` 维持现状（双查）
  - 实现方式：把 `db.collection('users')` / `db.collection('orders')` 包成可注入桩；`aggregateNewCustomers` / `aggregateTopCustomers` 走真聚合
  - 终行：`[TEST_SUCCESS] 新客户大客户 type 分支校验通过`

## 改动文件

- 修改 `miniprogram/pages/admin/history.js` —— 新增 `queryType` / `highTab` data；新增 `switchQueryType` / `switchHighTab` 方法；`loadHighlights` 改按需加载
- 修改 `miniprogram/pages/admin/history.wxml` —— 顶部插入 `query-type-tabs`；高级区整体 `wx:if` 包裹，并改成单列；二级 `advanced-tabs` 顶部
- 修改 `miniprogram/pages/admin/history.wxss` —— 追加 `.query-type-tabs` / `.advanced-tabs` / `.highlights-col.single`
- 修改 `miniprogram/utils/db.js` —— `getCustomerHighlights` 签名 `(opts = {})` 并透传 `type`
- 修改 `cloudfunctions/getCustomerHighlights/index.js` —— 入口增加 `event.type` 分支；缺省 = all
- 新增 `tests/getCustomerHighlights-type-test.js` —— 三分支单测

## 兼容性

- 云函数 `event.type` 缺省行为与现有保持一致（同时返回新客户 + 大客户），对老调用方零影响
- 前端 `getCustomerHighlights()` 不传参时亦保持现状

## 全局约束

- 北京时间 (UTC+8) 用于"近 30 天"窗口计算
- 不重写现有 7/30/90/自定义时间筛选；不动现有 4 视图
- 不动既有 LSP 警告（`history.js` 的 `forEach` 回调返回值警告）
- 每完成一任务立即 `git commit`；测试脚本以 `[TEST_SUCCESS]` 行作为通过标志