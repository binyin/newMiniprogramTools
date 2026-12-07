# 微信小程序"小微商户成本核算与定价工具"项目说明书

---

## 0. 本文档的定位与阅读方式

本文档是**给 AI 编码代理用的施工图**，不是产品文档。

- **唯一事实来源**：设计稿 `docs/design/demo-index.html`（视觉）、`成本核算与定价工具需求规格说明书 PRD.md`（算法与功能）。
- **冲突裁决规则**：视觉冲突 → 以 `docs/design/demo-index.html` 为准；算法/数值冲突 → 以 PRD 为准。
- **实现现状**：原生微信小程序（不使用 Uni-app、不使用云开发），已完成 3 Tab 骨架与全部核心算法，本文档描述的是**当前已落地的真实契约**，供后续扩展时对齐。

> ⚠️ 前置说明中的 Uni-app/NestJS 描述是**早期规划**，当前代码为**原生小程序 + 本地 Storage**。不要据此改造前端架构。

---

## 1. 硬性约束（违反即视为错误实现）

| 约束 | 说明 |
|---|---|
| 不使用云开发 | 禁止 `wx.cloud.*`。存储一律 `wx.setStorageSync`。 |
| 服务端仅"预留" | 不实现任何后端。`logic/api.ts` 保留 REST 契约，但 `USE_REMOTE = false`。 |
| 页面不得直接读写 Storage | 页面只通过 `logic/domain.ts`（内部走 `logic/storage.ts`）读写数据；网络方向统一走 `logic/api.ts`。 |
| logic-layer 用 TypeScript | 一律写在 `src/logic/*.ts`，**一个独立功能一个文件**；禁止在 `pages/` 里写业务逻辑。 |
| 契约先行 | 每个 TS 文件头必须写明「核心职责 / 输入 / 输出 / 参数描述」；先定接口再写实现，实现可自由重构。 |
| 测试只打接口边界 | 测 `src/logic` 对外导出的契约，不测内部实现细节。 |
| 运行时零 npm 依赖 | 小程序运行时不得 `import` 任何 npm 包；`package.json` 仅用于 TS 构建工具链。 |
| 视觉不得"再设计" | 新增 UI 必须复用 `app.wxss` 既有类名，禁止另起一套配色或尺寸。 |
| 算法不得在页面内计算 | 页面只做取数与渲染，所有公式集中在 `logic/calc.ts`。 |
| 金额统一两位小数 | 一律经 `round2()` 或 `fmt.money()`，禁止裸 `toFixed` 拼接。 |
| 禁止硬编码 | 常量、阈值、文案一律进 `logic/config.ts` 的 `APP_CONFIG`。 |
| 错误必须留痕 | 所有错误经 `logger.errorFrom(e, context)` 记录，context 需含模块名与关键入参。 |

---

## 2. 技术栈与目录结构

### 2.1 物理目录

```
onlycost/                         ← 仓库根 = 小程序根（含 app.json）
├── app.js                        # 入口；onLaunch 调 api.fetchStore()（失败静默）+ reLaunch 到文档选择页
├── app.json                      # 全局配置：首页 documents + 3 Tab + tabBar
├── app.wxss                      # ★ 设计系统（CSS 变量 + 全部组件类）
├── sitemap.json
├── pages/
│   ├── documents/                # 启动页 选择操作文档（非 Tab） .js/.wxml/.wxss/.json
│   ├── sale/                     # Tab1 盈利模拟    .js/.wxml/.wxss/.json
│   ├── products/                 # Tab2 产品目录    .js/.wxml/.wxss/.json
│   └── profit/                   # Tab3 店面利润    .js/.wxml/.wxss/.json
├── src/                          # ★ TypeScript 源码（唯一手写源）
│   ├── logic/                    # ★ logic-layer：一个独立功能一个文件
│   │   ├── config.ts             #   全局配置与种子数据
│   │   ├── errors.ts             #   错误码与 AppError
│   │   ├── logger.ts             #   分级日志
│   │   ├── format.ts             #   格式化
│   │   ├── calc.ts               #   ★ 算法引擎
│   │   ├── color.ts              #   ★ 饼图配色分配（按名称固定 + 图内避让）
│   │   ├── cvp.ts                #   本量利分析数据
│   │   ├── cvp-chart.ts          #   本量利图 Canvas 绘制
│   │   ├── document-name.ts      #   ★ 文档名称生成与校验（独立功能）
│   │   ├── storage.ts            #   本地 Storage 仓库
│   │   ├── api.ts                #   ★ 服务端预留适配层
│   │   └── domain.ts             #   ★ 领域服务层（ui-layer 唯一业务入口）
│   └── types/
│       ├── index.d.ts            #   纯类型声明（编译后无产物）
│       ├── enums.ts              #   运行时枚举（编译为 types/enums.js）
│       └── wx.d.ts               #   最小 wx 环境声明
├── logic/                        # ← tsc 产物（小程序运行时可见，禁止手改）
│   └── {config,errors,logger,format,calc,color,cvp,cvp-chart,document-name,storage,api,domain}.js
├── types/enums.js                # ← tsc 产物
├── tests/logic-contract.test.js  # ★ 契约边界测试（Node）
├── tsconfig.json
└── package.json
```

### 2.2 构建命令

```bash
npm run build:logic        # tsc 编译 src/ → logic/ + types/（改完 TS 必须跑）
npm run typecheck          # 仅类型检查，不产出
npm test                   # 构建 + 跑契约边界测试
```

> `logic/`、`types/enums.js` 是 **编译产物**，禁止手工编辑；`src/` 才是手写源。

> ⚠️ TypeScript 必须锁在 **5.x**（`package.json` 已固定 `~5.9.0`）。
> TS 7 移除了 `moduleResolution: node10`，本项目 `tsconfig.json` 用的就是该解析模式，
> 用 TS7 编译会报 `TS5108`。升级 TS 前先改 `tsconfig.json` 的 `moduleResolution`。

### 2.3 ⚠️ require 必须显式带 `.js` 扩展名

**微信小程序的 `require` 不做目录 index 解析，也不做省略扩展名的补全。**

```ts
// ✅ 正确
import { calc } from './calc.js';
const domain = require('../../logic/domain.js');

// ❌ 错误：小程序运行时直接报 module is not defined
import { calc } from './calc';
const domain = require('../../logic/domain');
```

TS 侧统一写 `.js` 后缀即可（TS 5 会自动映射到同名 `.ts`）。
**这条是本项目最容易踩的坑，改完 TS 必须在开发者工具里确认页面能正常加载。**

### 2.4 分层依赖方向（单向，不可逆）

```
pages  ──►  logic/domain.js  ──►  logic/calc.js
    │             │                    │
    │             ├──► logic/storage.js ──► wx.setStorageSync
    │             ├──► logic/api.js
    │             └──► logic/format.js
    └──► logic/logger.js（仅日志）
```

- **ui-layer 只能调 `domain`，不得直接调 `calc` / `storage` / `api`**（`products.js` 里的 `num`/`fmt` 属例外，已列入白名单）
- `domain` 是唯一编排层，负责把业务意图翻译成「可直接渲染的视图对象」

---

## 3. 设计系统契约（`app.wxss`）

`docs/design/demo-index.html` 的 `:root` 变量映射为小程序 `page{}` 上的同名 CSS 变量。**数值必须完全一致**，rpx = px × 2。

### 3.1 颜色与尺寸变量

| 变量 | 值 | 用途 |
|---|---|---|
| `--bg-color` | `#F8FAFC` | 页面背景 |
| `--card-bg` | `#FFFFFF` | 卡片背景 |
| `--text-primary` | `#0F172A` | 主文字 |
| `--text-secondary` | `#64748B` | 次级文字 |
| `--accent-blue` | `#0F766E` | 主色（松石绿） |
| `--accent-blue-dark` | `#115E59` | 主色按下态 |
| `--accent-green` | `#10B981` | 盈利 / 达标 |
| `--accent-red` | `#EF4444` | 亏损 / 低于保本线 |
| `--border-color` | `#E2E8F0` | 描边 |
| `--radius-lg` | `24rpx` | 卡片圆角（12px） |
| `--radius-md` | `16rpx` | 控件圆角（8px） |
| `--shadow-subtle` | `0 2rpx 6rpx rgba(15,23,42,.06), 0 2rpx 4rpx rgba(15,23,42,.04)` | 卡片阴影 |

### 3.2 语义色（不可用变量外的字面量）

| 语义 | 色值 | 用于 |
|---|---|---|
| 大盘标签文字 | `#94A3B8` | 深色卡片上的次级文字 |
| 大盘盈利 | `#34D399` | 深色卡片上净利为正 |
| 大盘亏损 | `#F87171` | 深色卡片上净利为负 |
| 徽标绿底/字/边 | `#ECFDF5` / `#059669` / `#A7F3D0` | `.badge.green` |
| 徽标红底/字/边 | `#FEF2F2` / `#DC2626` / `#FECACA` | `.badge.red` |
| 次级按钮底/字/边 | `#F1F5F9` / `#334155` / `#CBD5E1` | `.apple-btn.secondary` |
| 深色卡渐变 | `linear-gradient(135deg,#1E293B 0%,#0F172A 100%)` | `.dashboard` |
| 列表分隔线 | `#F1F5F9` | 表格行、账本行底边 |

### 3.3 组件类名清单（必须复用，不得新造）

| 类名 | 关键规格 |
|---|---|
| `.apple-card` | 白底、`24rpx` 圆角、`32rpx` 内边距、`2rpx` 边框、轻阴影 |
| `.apple-btn` | 主色底、白字、`16rpx` 圆角、`18rpx 32rpx` 内边距、`27rpx` 字、宽 100% |
| `.apple-btn.secondary` | 次级灰底深字 |
| `.apple-btn.small` | `10rpx 20rpx` 内边距、`24rpx` 字、宽自适应 |
| `.apple-btn.danger` | 红字浅红底 |
| `.mode-switch-bar` | `#F1F5F9` 底、`16rpx` 圆角、`6rpx` 内边距、边框 |
| `.mode-btn` | `flex:1`；`.active` = 白底 + 主色字 + 阴影。**必须单行**：`white-space:nowrap` + `overflow:hidden` + `text-overflow:ellipsis` |
| `.sale-table` / `-head` / `-row` | 表头 `23rpx` 次级色；行底边 `1rpx #F1F5F9` |
| `.col-name` `.col-price` `.col-qty` `.col-sub` | 宽度 `38%` / `22%` / `25%` / `15%`（末列右对齐） |
| `.stepper` / `.step-btn` / `.step-value` | 按钮 `48rpx` 圆形、边框 `#E2E8F0` |
| `.metrics-grid` / `.metric-card` / `.metric-title` / `.metric-value` | 2 列网格、间距 `20rpx`；标题 `23rpx`、数值 `36rpx`/600 |
| `.badge` + `.green` / `.red` | 见 3.2 |
| `.accordion-header` / `.accordion-arrow` / `.accordion-body` | 折叠体 `.open` 时 `max-height:2000rpx` |
| `.dashboard` / `-label` / `-amount` / `-sub` / `-row` / `-cell` | 深色渐变卡；金额 `48rpx`/700 |
| `.modal-mask` / `.modal-content` / `.modal-handle` | 遮罩 `rgba(15,23,42,.4)`；面板顶部 `32rpx` 圆角 |
| `.calc-panel` / `-title` / `.calc-row` / `.calc-row-value` | 灰底内嵌信息面板 |
| `.summary-bar` / `-label` / `-value` | 汇总条（底 `#F8FAFC`，值 `30rpx`/600） |
| `.tip-bar` + `.warning` / `.info` / `.success` | 提示条 |
| `.ledger-item` / `.ledger-date` / `.ledger-meta` / `.ledger-profit` / `.ledger-profit-label` | 历史账本行 |
| `.product-item` / `.product-head` / `.product-name` / `.product-meta` / `.product-meta-sub` | 产品卡片 |
| `.inline-row` + `.grow` / `.shrink` | 输入行（`.grow`=flex 2，`.shrink`=flex 1） |
| `.big-input-wrap` / `.big-input` / `.big-input-hint` | 方案B 大金额输入 |
| `.empty-state` | 空状态文案 |
| `.field-label` / `.field-input` | 表单标签与输入框 |
| `.page-header` / `.page-header-main` | 页头左右两栏 flex：左栏 `flex:1`+`min-width:0`，右栏放页面动作控件 |
| `.store-name-row` / `.store-name-label` / `.store-name-input` / `.store-name-hint` | 店名设置：标签与输入框同行，输入框 `flex:1`，提示 `21rpx` 小字 |
| `.analysis-*`（利润分析面板） | 单品与店面成本分布共用：头部毛利率 / 净利率、环形饼图 `260rpx`、成本项图例、合计、空态与口径说明 |
| **售卖页局部类名**（仅 `pages/sale/sale.wxss`） | `.sim-dashboard` / `.sim-kpi` / `.sale-product` / `.sale-product-head` / `.sale-product-profit` / `.sale-product-profit-total` / `.sale-product-profit-unit` / `.slider-row` / `.slider-label-row` / `.sale-slider` / `.sale-archive-btn` / `.doc-menu-*` / `.doc-status-bar` / `.doc-status-main` / `.doc-status-name` / `.doc-status-text` |

> 页面局部类名只服务单页布局，不得放进 `app.wxss`；全局组件仍优先复用上表。

### 3.4 页面骨架约定

- 页面根容器 `.app-content`：`padding: 36rpx`，底部留 `170rpx`（给 tabBar 让位）。
- 每个页面顶部：`<view class="page-header">` 为**左右两栏 flex**（`display:flex` + `justify-content:space-between` + `align-items:center`）：左栏 `.page-header-main`（`flex:1`+`min-width:0`，内含 `h1`（`.h1`，`40rpx`/600）+ `.subtitle`（`24rpx` 次级色）），右栏放该页动作控件（如文档菜单图标 `+` 号按钮）。页头内副标题不再带底部外边距。
- `h2` = `32rpx`/600，用于卡片内小节标题。

---

## 4. 数据模型（`logic/storage.ts`）

Storage Key：`cost_counting_store_v1`

```js
{
  storeName: '',                                 // 店铺名称（如「馒头店」）；参与文档名称生成，空 = 不显示店名前缀
  expenses: [ { id, name, amount } ],          // 每月固定开支明细
  days: 30,                                    // 每月营业天数
  estimatedDailyOutput: 400,                   // 全店每日预估总产量（分摊基数）
  targetMargin: 0.6,                           // 目标毛利率（0~1）
  products: [
    {
      id, name,
      batch: {                                   // 批次配方（主录入方式）
        output: 20,                              // 这批产量（件）；≤0 表示未启用
        materials: [ { name, amount } ]          // 整批材料明细（amount = 这一批的总金额）
      },
      unitMaterials: [ { name, amount } ],       // 单件另加成本（amount = 每件金额，如包装袋）
      lossRate: 0.03,                            // 损耗率（0~0.99，默认 3%）
      materialCost: 0,                           // 派生缓存 = (批次摊分 + 单件另加) ÷ (1 − 损耗率)
      price: 0,                                  // 常规售价
      sales: 0,                                  // 当日销量（新建空白文档时清零；归档不再清零）
      pricingPlans: []                           // 预留：多场景价格方案
    }
  ],
  activeDocId: undefined,                      // 当前操作文档 ID（指向 history 中正在编辑的归档）；空 = 未归档的新建文档
  draftDocName: undefined,                     // 未归档文档的自定义名称；空 = 按「店名+日期+营收」规则自动生成
  history: [                                   // 每日归档账本，最新在前
    {
      id, date, revenue, netProfit, dailyFixed, variableCost, breakeven, mode, totalQty,
      docName,                                 // 文档名称（如「馒头店2026-11-10营收」）；旧记录可缺失，读取时按规则回算
      snapshot: {                              // 归档瞬间的完整快照（旧记录可缺失）
        products: [ { id, name, batch, unitMaterials, lossRate, materialCost, price, sales, pricingPlans } ],
        expenses: [ { id, name, amount } ],    // 店面成本（每月金额）
        days, estimatedDailyOutput, targetMargin, quickRevenue
      }
    }
  ]
}
```

### 4.1 种子数据（必须与 `docs/design/demo-index.html` 一致）

- 开支：房租 3000、人工 4000、水费 200、电费 600、燃气/油费 400（合计 8200）
- `days: 30`、`estimatedDailyOutput: 400`、`targetMargin: 0.6`
- 产品（种子沿用旧版「每件材料」口径，全部落在 `unitMaterials`，`batch` 为空配方，`lossRate: 0.03`）：
  - `鲜肉大包 (个)`：单件材料 面粉 0.35 + 猪肉 0.5，materialCost 0.88（0.85 ÷ 0.97），price 2.50
  - `红糖馒头 (个)`：单件材料 面粉 0.35，materialCost 0.36（0.35 ÷ 0.97），price 1.50
  - `醇香豆浆 (杯)`：单件材料 黄豆 0.50，materialCost 0.52（0.50 ÷ 0.97），price 2.00
  - 全部 `sales: 0`、`batch: { output: 0, materials: [] }`
- `history: []`

推导基准值：`dailyFixed = 8200/30 = 273.33`；`apportion = 273.33/400 = 0.68`。

### 4.2 `logic/storage.ts` 契约

| 方法 | 语义 |
|---|---|
| `get()` | 读取全量数据。**每次调用都重新读 Storage**，并经 `normalize()` 深合并默认结构 + 深拷贝返回。**首次读取（存储为空）时会把种子数据落盘** |
| `set(data)` | 覆盖写入，保存前 `normalize()` |
| `update(mutator)` | 读 → `mutator(data)` 可改可不改 → 写回 |
| `reset()` | 恢复种子数据 |
| `clear()` | 删除 Storage key（下次 `get()` 回落到种子数据） |
| `defaultData()` | 返回种子数据（深拷贝） |
| `normalize(data)` | 深合并默认结构 + 深拷贝；旧数据缺字段自动补齐 |
| `KEY` | 常量导出（= `cost_counting_store_v1`） |

> **旧版折扣字段**：`discountSales` / `discountRate` 在 `normalize()` / `cloneProducts()` 时直接丢弃，不做迁移。
>
> **历史账本快照**：`archiveDailyRecord()` 会写入 `snapshot`，冻结归档瞬间的商品成本/售价/销量与店面成本；旧版本记录没有该字段，读取时按「仅汇总」降级，不会报错。
>
> **当前操作文档**：`activeDocId` 指向 `history` 中正在编辑的归档；为空表示当前是一份未归档的新建文档。`normalize()` 会把指向已删除记录的 `activeDocId` 归一化为 `undefined`。
>
> **文档名称**：`storeName`（店名）+ `draftDocName`（未归档文档自定义名）+ `DailyRecord.docName`（归档固化名）共同构成文档名称体系，生成规则集中在 `logic/document-name.ts`（见 §5.6）。`normalize()` 对 `storeName` 做 trim + 折叠空白 + 限长；`draftDocName` 缺失时归一化为 `undefined`。

**旧版材料字段迁移**：历史数据只有 `materials`（每件金额）时，`cloneProducts()` 会把它整体迁入 `unitMaterials`，并补 `batch: { output: 0, materials: [] }`、`lossRate` 缺省 3%。**`materialCost` 统一按含损耗公式重算**（如 0.35 → 0.36），保证全店口径一致；历史账本中的营收/利润记录不受影响。若材料明细为空，则保留原 `materialCost` 并按损耗率折算，避免把只剩汇总值的老产品成本清零。迁移后不再写出 `materials` 字段。
>
> **不变式**：`get()` 返回的是深拷贝。外部修改返回值**不会**污染仓库。任何新增写操作都必须经过 `set`/`update`。
> **写入失败**统一抛 `AppError(ErrorCode.StorageWriteFailed)`，并由 `logger.errorFrom` 记录 `{ module, key }`。

---

## 5. 算法契约（`logic/calc.ts`）

> 全部函数返回两位小数；非法入参统一归零（`num()`）；除法除零返回 0。

| 导出 | 公式 | 备注 |
|---|---|---|
| `num(v)` | 非法值 → 0 | 所有数值入参的清洗入口 |
| `round2(v)` | 消除浮点误差的两位小数 | 金额收口唯一入口 |
| `getDailyFixedCost(expenses, days)` | `Σexpenses.amount ÷ days` | `days ≤ 0` 回落 30 |
| `getApportionPerItem(dailyFixed, output)` | `dailyFixed ÷ output` | `output ≤ 0` → 0 |
| `getMaterialCost(materials, lossRate)` | `Σmaterials.amount ÷ (1 − lossRate)` | `lossRate ≥ 1` 视为 0 损耗；保留给「每件材料」独立换算，产品直接成本走 `getDirectCost` |
| `getBatchPerUnit(materials, output)` | `Σmaterials.amount ÷ output` | 整批总金额 ÷ 产量；`output ≤ 0` → 0（未启用批次，不是错误） |
| `getUnitExtraCost(unitMaterials)` | `ΣunitMaterials.amount` | 单件另加成本合计（如包装袋） |
| `getDirectCost(batch, unitMaterials, lossRate)` | `baseCost = round2(batchPerUnit + unitExtra)`；`materialCost = round2(baseCost ÷ (1 − lossRate))` | **直接成本的唯一推导入口**；批次与单件可同时存在；`lossRate` 不在 (0,1) 区间时视为 0；返回 `{batchTotal, batchOutput, batchPerUnit, unitExtra, baseCost, lossRate, lossAmount, materialCost}` |
| `getUnitMaterialBreakdown(product)` | 批次材料 `amount ÷ output` + `unitMaterials.amount` | 折算为每件材料拆解，供成本饼图；无 `unitMaterials` 时回落旧 `materials` |
| `getFullCost(materialCost, apportion)` | `materialCost + apportion` | |
| `getGrossProfit(price, materialCost)` | `{profit: price−materialCost, margin: profit÷price×100}` | 毛利**以直接成本计** |
| `getNetProfit(price, fullCost)` | `{profit: price−fullCost, margin: profit÷price×100}` | 净利**以全成本计** |
| `getSuggestPriceByGrossMargin(materialCost, targetGrossMargin)` | `materialCost ÷ (1 − targetGrossMargin)` | **建议售价唯一推导入口**；只扣直接材料成本；`targetGrossMargin ≥ 1` → 按 `targetMarginCap` 兜底；分母 ≤ 0 → 0 |
| `roundUpToStep(value, step)` | `Math.ceil(round2(value) ÷ step) × step` | 向上取整到指定步长（如 0.5）；`value ≤ 0` → 0；`step ≤ 0` → 原样返回 |
| `getAvgGrossMargin(products)` | 有销量时按 `销量×售价` 加权；全部销量为 0 时按产品数简单平均 | 返回百分数（如 72.56，非 0.7256） |
| `getSaleRevenue(price, qty)` | `qty×price` | 销量取整非负，金额 `round2` |
| `getBreakevenRevenue(dailyFixed, avgGrossMargin)` | `dailyFixed ÷ (avgGrossMargin ÷ 100)` | 毛利率 ≤ 0 → 0 |
| `calcProduct(product, apportion)` | 单品全量指标 | 返回 `{materialCost, apportion, fullCost, price, grossProfit, grossMargin, netProfit, netMargin, profitable, sales}` |
| `getCostBreakdown(products, fixedCost)` | 材料按名称汇总 + 固定成本 | 见 5.1 |
| `calcDailyOverview(params)` | 整店当日汇总 | 见 5.1 |

### 5.1 `calcDailyOverview` / `getCostBreakdown` 入参与返回

**入参**：`{ products, expenses, days, estimatedDailyOutput, mode, quickRevenue }`
- `mode`：`'table'`（单品明细）| `'total'`（总账）

**返回**：
```js
{
  dailyFixed,        // 每日固定成本
  apportion,         // 单品分摊固定成本
  products: [...],   // 每个产品的 calcProduct 结果 + {id,name,revenue,cost,grossProfit,qty}
  itemRevenue,       // Σ（销量×售价）
  variableCost,      // Σ 直接材料成本×销量（不含分摊固定成本）
  totalQty,          // Σ 销量
  revenue,           // mode==='total' ? quickRevenue : itemRevenue
  netProfit,         // mode==='total' ? revenue−dailyFixed
                     //              : revenue−variableCost−dailyFixed
  avgGrossMargin,    // 全店综合平均毛利率（百分数）
  breakeven,         // 保本营业额 = dailyFixed ÷ 综合平均毛利率
  breakevenLine,     // 展示口径：breakeven>0 ? breakeven : dailyFixed
  mode
}
```

**`getCostBreakdown(products, fixedCost)`**：先把每个产品的材料折算为**每件金额**（批次材料先按 `amount ÷ output` 摊分，再并入单件材料），按名称聚合（金额 = 销量 × 每件材料金额，并按产品 `materialCost` 校准），损耗按产品 `lossRate` 单独成项（`每件损耗 = round2(无损成本 ÷ (1 − lossRate) − 无损成本)`，基数含批次摊分与单件另加），再追加「固定成本」；返回 `[{ name, amount }]`，按金额降序，最大项吸收四舍五入差额，保证 `Σamount = 材料成本 + fixedCost`。整店分析传每日固定成本；单品分析传「单品分摊固定成本 × 销量」。

### 5.2 关键口径裁决（避免歧义）

1. **售卖页顶部「保本」格显示 `breakevenLine`**（保本营业额 = 每日固定成本 ÷ 综合平均毛利率），每日固定成本以小字补充。
2. **方案B（总账模式）净利** = 营收 − 每日固定成本，仍保留在 `calc` 契约中；售卖页已不再暴露该模式。
3. **毛利率以直接成本计，净利率以全成本计**——PRD 明确区分，不可混用。
4. **`getAvgGrossMargin` 返回百分数**（如 `72.56`），调用方勿再乘 100。
5. **单品卡片的「总利润」= 营收 − 直接材料成本**，不含固定成本分摊；顶部「利润」= 净利，已扣每日固定成本。两者口径不同，文案不可混用。
6. **净利不再重复扣分摊固定成本**：`variableCost` 只含直接材料，`dailyFixed` 单独扣一次。
7. **单品利润分析的固定成本按预估产量分摊**：固定成本 = `单品分摊固定成本 × 该单品销量`；因此单品分析的净利/净利率与产品目录的净利口径一致，而不是把整店每日固定成本重复扣到每个单品上。

### 5.3 ★ 领域服务层契约（`logic/domain.ts`）

**ui-layer 的唯一业务入口。** 页面只调这里的方法，拿到「可直接渲染的视图对象」，不做任何计算。

| 方法 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `getSaleView(mode, quickRevenue, draft?)` | `SaleMode`, `number?`, `SaleDraft?` | `SaleView` | 售卖页模拟视图；`draft` 只做内存预览，不落盘；仅含单品分析，不含整店成本分布 |
| `updateProductSales(id, patch, mode?, quickRevenue?)` | `ID`, `SalesPatch`, `SaleMode?`, `number?` | `SaleView` | 落盘销量，返回新视图 |
| `stepSales(id, delta)` | `ID`, `number` | `SaleView` | 保留兼容；仅调整销量，下限 0 |
| `archiveDailyRecord(mode, quickRevenue)` | `SaleMode`, `number?` | `ArchiveResult` | 归档当日账单（含商品/售价/销量/店面成本快照）；有当前文档则覆盖该文档（保留原日期与位置），否则按日期新建；**不再清零销量** |
| `getProductListView()` | — | `ProductView[]` | 产品列表（含徽标、成本拆分） |
| `getProductDraft(id?)` | `ID?` | `ProductDraft` | 取编辑草稿；`id` 为空即新建。含弹窗全部输入态与文案 |
| `getDirectCostPreview(input)` | `{ batchOutput, batchMaterials, unitMaterials, lossRate? }` | `DirectCostPreview` | 成本录入实时预览（批次合计/每件摊分/单件合计/无损小计/损耗/直接成本）；`lossRate` 为百分数输入态；不落盘 |
| `getPricingPreview(materialCost, price)` | `number`, `number` | `PricingPreview` | 毛利口径演算：单件毛利/毛利率/建议售价（按目标毛利率倒推并向上取整）/目标毛利率展示 |
| `saveProduct(draft)` | `ProductSaveInput` | `ProductView[]` | 新建或更新产品；`materialCost` 由 `calc.getDirectCost` 统一推导（含损耗） |
| `removeProduct(id)` | `ID` | `ProductView[]` | 删除产品 |
| `getProfitView()` | — | `ProfitView` | 毛利率/净利率汇总 + 利润分布 + 整店成本分布 + 本量利图 + 历史账本 |
| `getHistoryDetail(id)` | `ID` | `HistoryDetailView` | 按归档快照还原历史账本明细；旧记录无快照时降级为仅汇总；不存在抛 `NOT_FOUND` |
| `loadHistorySimulation(id)` | `ID` | `HistorySimulationLoadResult` | 按快照恢复产品/售价/配方/销量/固定开支/营业参数，并把该记录设为当前操作文档；无快照抛 `VALIDATION_FAILED` |
| `createNewDocument()` | — | `SaleView` | 新建空白文档：只清零销量（保留产品/售价/固定成本），当前文档转为未归档；同时清空 `draftDocName` |
| `removeHistoryRecord(id)` | `ID` | `number` | 删除归档文档；删的是当前文档则当前文档转为未归档；不存在抛 `NOT_FOUND` |
| `getDocumentPickerView()` | — | `DocumentPickerView` | 启动页文档列表：id/date/docName/revenue/profit/active/hasSnapshot |
| `getStoreNameView()` | — | `StoreNameView` | 店名设置项视图：storeName/label/placeholder/hint |
| `setStoreName(name)` | `string` | `StoreNameView` | 保存店名（trim + 折叠空白 + 限长 `APP_CONFIG.store.maxNameLength`）；超长抛 `VALIDATION_FAILED`；未归档且无自定义名时清空 `draftDocName` 以跟随新店名 |
| `renameDocument(name)` | `string` | `SaleView` | 重命名当前文档：已归档改 `active.docName`，未归档写 `draftDocName`；空名抛 `VALIDATION_FAILED` |
| `saveDocumentAs()` | — | `SaleView` | 另存为：新建一条归档记录（不覆盖当前文档），名称按规则生成，并切换为当前操作文档 |
| `getExpenseView(accordionOpen)` | `boolean` | `FixedCostView` | 产品目录页固定成本视图：开支明细、营业天数、预估产量与日/月固定成本 |
| `addExpense(name, amount)` | `string`, `number` | `FixedCostView` | 新增固定开支 |
| `updateExpense(id, patch)` | `ID`, `Partial<FixedExpense>` | `FixedCostView` | 修改固定开支 |
| `removeExpense(id)` | `ID` | `FixedCostView` | 删除固定开支 |
| `updateConfig(patch)` | `Partial<BusinessConfig>` | `FixedCostView` | 营业天数 / 预估产量 / 目标毛利率 |
| `getProfitDistributionView()` | — | `ProfitDistributionView` | 各产品利润分布饼图视图（扇区颜色按产品名固定） |
| `getCvpChartView()` | — | `CvpChartView` | 整店本量利图视图 |
| `getProductCvpChartView(id)` | `ID` | `CvpChartView` | 单品本量利图视图（假设全店只卖该单品） |

**`SaleView` 关键字段**：`breakeven`、`dailyFixedText`、`revenue`、`netProfit`、`netProfitClass`、`rows`、`totalQty/totalQtyText`、`sliderMin/sliderMax/sliderStep`、`showEmpty/emptyText`。

**`SaleRow` 关键字段**：`id`、`name`、`priceText`、`materialCostText`、`fullCostText`、`sales`、`profitText`（总毛利）、`grossMarginText`（毛利率）、`profitClass`、`analysis`（单品利润分析，`SaleAnalysisView`）。页面额外维护 `analysisOpen`（是否展开）与 `analysisCanvasId`（画布 ID）。

**`SaleView` 文档字段**：`docStatusText`（当前文档状态文案）、`hasActiveDoc`（当前是否有归档文档）、`docName`（当前文档名称，顶部展示）、`docNameCustomized`（名称是否已被用户自定义过）。

**`DocumentPickerItem` 关键字段**：`id`、`date`、`docName`（文档名称）、`revenue`、`profit`、`profitClass`、`active`（是否当前文档）、`hasSnapshot`（能否载入）。

**`HistoryView` 关键字段**：`id`、`date`、`docName`（文档名称）、`revenue`、`profit`、`profitClass`、`hasSnapshot`、`loadHint`、`detailHint`。

**`StoreNameView` 关键字段**：`storeName`（店名）、`label`（设置项标题）、`placeholder`（输入框占位）、`hint`（说明文案）。文案全部来自 `APP_CONFIG.store`。

**`ArchiveResult` 关键字段**：`record`（`DailyRecord`）、`overwritten`（是否覆盖了已有文档）。

**`SaleAnalysisView` 关键字段**：`visible`、`title`、`emptyText`、`margins`（`MarginSummaryView`：毛利率/净利率两组 `label/text/class`）、`netProfitLabel/netProfitText`、`revenueLabel/revenueText`、`costTitle`、`totalCostText`、`costItems`（成本项视图；最多 `APP_CONFIG.pie.maxSlices` 项，超出时最后一项为「其他」）、`centerLabel/centerValue/centerLabelColor/centerValueColor`（饼图中心）、`note`（口径说明）。单品的 `rows[].analysis` 与店面利润页的 `ProfitView.analysis`（整店成本分布）共用该结构。

**`MarginSummaryView` 关键字段**：`grossLabel/grossText/grossClass`（毛利率）、`netLabel/netText/netClass`（净利率）。毛利率 =（营收 − 直接材料）÷ 营收；净利率 = 净利 ÷ 营收。

**★ 饼图配色规则（成本饼图 + 利润分布饼图）**：由 `logic/color.ts` 的 `assignByName` 统一分配，同时满足两条规则：
1. **跨图同名同色** —— 同一个名称在任意时间、任意产品、任意图下永远是同一个颜色，与金额排名无关；
2. **图内互不相同** —— 同一张图里不同项目的颜色两两可分辨，色差低于 `chartMinColorDistance`（0.18）时自动改用调色板中的其他颜色。

- 分配算法（三步）：
  1. **固定优先**：名称命中 `fixedCostColors` 时直接采用该颜色，并把该颜色登记为「已占用」，同图其他名称需避开它；
  2. **按名定位**：把固定色名称与本图名称合并后按字典序排序，用该名称在排序列表中的下标对调色板长度取模，得到基础色位 —— 因此与金额排名完全无关；
  3. **图内避让**：若基础色位与本图已分配的颜色色差过近，沿调色板向后 / 向前寻找第一个色差足够的颜色；全部候选都不合格时取距离最大的那个。
- 成本饼图：`palette = APP_CONFIG.analysis.chartColors`，`fixed = APP_CONFIG.analysis.fixedCostColors`（固定成本 / 损耗 / 面粉 / 猪肉 / 红糖 / 大枣 / 黄豆 / 包装袋）。
- 利润分布饼图：`palette = APP_CONFIG.profitDistribution.chartColors`，产品按名称稳定取色。
- 两张图的「其他」统一使用 `APP_CONFIG.pie.otherColor` 固定灰色。
- 调色板选色经过两两色差校验：任意两色距离 ≥ 0.18（实测最小 0.200），避免「损耗」与「猪肉」这类肉眼难分的近似色。
- 实现入口：`domain.assignCostItemColors(names)` / `domain.assignProfitSliceColors(names)`，**必须整张图一次性分配**（同图避让依赖整图上下文）。页面只读视图里的 `color`，不得自行取色。

**★ 本量利图（CVP）绘制契约（`logic/cvp-chart.ts`）**
- 入口：`cvpChart.paintCvpChart(ctx, width, height, chart, config)`；纯几何绘制，不做数值计算，数值由 domain 以视图数据提供。
- `chart` 字段：`maxQty`、`maxAmount`、`unitPrice`、`unitVariableCost`、`dailyFixedCost`、`currentQty`、`breakevenQty`、`breakevenRevenue`。
- `config`（`CvpChartStyle`）字段：`revenueLineColor`、`costLineColor`、`axisColor`、`gridColor`、`currentLineColor`、`breakevenPointColor`、`subTextColor`、`lineWidth`、`axisLineWidth`、`dashPattern`、`padding`、`tickCount`、`pointRadius`、**`revenueAxisLabel`**（纵轴轴标题，默认「营收(元)」）。
- 绘制内容：网格线 + 坐标轴；总收入线（过原点，斜率=加权平均单价）；总成本线（过 (0, 每日固定成本)，斜率=单位变动成本）；当前销量竖向虚线；保本点圆点。
- **保本点只画圆点，不画任何文字标注**（不写「保本 x 件」）。
- **轴标题**：横轴底端右侧写「销量(件)」；纵轴在绘图区**轴顶左侧**写一次 `revenueAxisLabel`（「营收(元)」），不给每条刻度单独标数字。
- 样式来源：页面各自维护一份 `CVP_STYLE`（`pages/sale/sale.js` 与 `pages/profit/profit.js`），字段全部取自 `APP_CONFIG.cvp`，不得在页面硬编码颜色。

**`ProductView` 关键字段**：`id`、`name`、`badgeText/badgeClass`、`line1`（售价 + 真实全成本）、`line2`（毛利 + 毛利率，模板 `APP_CONFIG.productList.grossLineTemplate`）、`line3`（净利 + 净利率，标注「参考」，模板 `APP_CONFIG.productList.netLineTemplate`）、`line4/hasLine4`（批次摘要，仅在批次启用时显示，模板见 `APP_CONFIG.costEntry.listBatchLineTemplate`）。

**`ProductDraft`**：`{ editId, name, price, batchOutput, batchMaterials: CostRowDraft[], unitMaterials: CostRowDraft[], lossRate, unitOpen, minBatchRows, texts, materialCostText, baseCostText, lossAmountText, lossRateText, batchTotalText, batchPerUnitText, unitTotalText }`。
- `CostRowDraft = { name, amount }`，`amount` 为**输入态字符串**（空串表示未填，避免显示 0）。
- `texts` 为 `CostEntryTexts`，弹窗全部标题/占位/按钮文案都由 domain 提供，页面不得硬编码。
- `lossRate` 为**百分数输入态**（如 `'3'` 表示 3%）；新建产品预填配置默认值 3%，用户清空或填非法值时按 **0** 处理（不折算损耗），上限 99%。
- `baseCostText`（材料小计，不含损耗）、`lossAmountText`（其中损耗）、`materialCostText`（直接材料成本，含损耗）均由 domain 计算。
- `unitOpen`：新建产品取 `APP_CONFIG.costEntry.unitDefaultOpen`（当前 false）；老产品已有单件金额时自动为 true。

**`ProductSaveInput`**：`{ editId, name, price, batch: { output, materials }, unitMaterials, lossRate?, materials? }`。
- `lossRate` 为百分数输入态；缺省或空/非法值按 **0**（无损耗）保存，新建产品由弹窗预填 3%。保存时归一化为 0~0.99 的小数写入产品。
- `materials` 为 `@deprecated` 兼容入参（等同 `unitMaterials`），新代码禁止传。
- 空名称行与金额 ≤ 0 的行在保存前被剔除；批次材料为空名称时回落 `defaultMaterialName`。

**`DirectCostPreview`**：`{ batchTotalText, batchPerUnitText, unitTotalText, unitSummaryText, baseCostText, lossAmountText, lossRateText, materialCostText, materialCost, batchActive }`。

**`getPricingPreview` 入参**：直接材料成本（由 `getDirectCostPreview().materialCost` 得到）+ 输入态售价。

**`PricingPreview` 关键字段**：`grossProfit`（单件毛利）、`grossMargin`（毛利率）、`grossMarginClass`（`highlight` 达标 / `danger` 低于目标毛利率）、`suggest`（建议售价，按目标毛利率倒推后向上取整）、`targetGrossMarginText`（目标毛利率展示文案，如「60%」）。**不含**分摊固定成本、保本价、净利与保本预警。



**`CostItemView`**：`{ name, amountText, percent, percentText, color }`，颜色来自 `APP_CONFIG.analysis`；成本项按金额降序展示，受饼图扇区上限约束。

**`ProfitSliceView`**：`{ key, name, amountText, percent, percentText, color }`（`color` 按产品名固定绑定）。

**`ProfitLossView`**：`{ id, name, profitText, qtyText }`。

**`ProfitDistributionView`**：`{ visible, title, sectionTitle, emptyText, emptyActionText, emptyActionUrl, slices, totalProfitText, centerLabel, centerValue, centerLabelColor, centerValueColor, lossTitle, losses, lossEmpty, lossEmptyText, note }`。

**★ 饼图扇区上限（成本饼图 + 利润分布饼图共用）**：`APP_CONFIG.pie.maxSlices`（当前 12）。
- 项目数 ≤ 上限：全部单独展示，不出现「其他」；
- 项目数 > 上限：前 `maxSlices − 1` 项单独展示，其余合并为 `pie.otherLabel`（「其他」），总扇区数不超过上限；
- 「其他」使用固定色 `pie.otherColor`，跨图保持一致；
- 实现：`domain.splitPieItems(items, maxSlices)`，成本项与盈利产品均按金额 / 净利降序取前 N−1 项。

**`CvpLegendView`**：`{ label, color }`。

**`CvpMetricView`**：`{ label, value, emphasis }`。

**`CvpChartView`**：`{ visible, title, sectionTitle, emptyText, emptyActionText, emptyActionUrl, legends, metrics, hasBreakeven, breakevenQtyText, breakevenRevenueText, breakevenPointText, noBreakevenText, currentQtyText, maxQty, maxAmount, unitPrice, unitVariableCost, dailyFixedCost, currentQty, currentRevenue, currentProfit, breakevenQty, breakevenRevenue, note }`。

**`SaleDraft`**：`{ id, field: 'sales', value }`。`getSaleView` 在 `store.get()` 的深拷贝上应用草稿，因此拖动预览不会写 Storage。

**错误契约**：参数非法（如空名称、非正金额、负 delta 越界、产品不存在）统一抛
`AppError`，错误码见 `logic/errors.ts` 的 `ErrorCode` 枚举；`NOT_FOUND` 表示实体不存在，
`VALIDATION_FAILED` 表示入参非法。页面层必须 `try/catch` 并 `logger.errorFrom` 记录。

**接口稳定性**：以上方法签名即**对外契约**，测试只针对这些边界。内部实现可自由重构，
但改了签名必须同步改 `tests/logic-contract.test.js` 与 `PROJECT.md`。

### 5.4 ★ 每个 TS 文件的头部注释规范（强制）

`src/logic/*.ts` 每个文件**必须**以如下结构开头：

```ts
/**
 * ============================================================================
 * <模块名> —— <一句话职责>
 * ============================================================================
 *
 * 核心职责
 *   <2~5 行说明这个模块负责什么、不负责什么>
 *
 * 输入
 *   <每个导出入参的类型与含义>
 *
 * 输出
 *   <每个导出返回值的类型与含义>
 *
 * @packageDocumentation
 * ============================================================================
 */
```

这是 AGENTS.md 的硬性要求，也是新接手者的第一入口。**新增模块必须照此写。**

### 5.5 ★ 饼图配色契约（`logic/color.ts`）

| 导出 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `assignByName(names, options)` | `string[]`, `{palette, fixedColors, minDistance?}` | `{colors: Record<name,hex>, order: string[]}` | 按名称分配颜色；**必须整张图一次性调用** |
| `hexToRgb(hex)` | `string` | `{r,g,b}` | 十六进制 → RGB；无法解析返回黑色 |
| `colorDistance(a, b)` | `string`, `string` | `number` | 加权 RGB 欧氏距离，归一化到 0~1；同色为 0 |
| `isDistinguishable(a, b, minDistance?)` | `string`, `string`, `number?` | `boolean` | 距离是否达到阈值 |

- `minDistance` 默认取 `APP_CONFIG.analysis.chartMinColorDistance`（0.18）。
- 距离公式：`sqrt((Δr²×0.299 + Δg²×0.587 + Δb²×0.114)) ÷ 255` —— 绿色通道权重最高，符合人眼敏感度。
- **颜色距离是本模块唯一的「可分辨」判据**，禁止在页面用肉眼或色值字面比较来判断颜色是否接近。
- 典型用法见 `domain.assignCostItemColors` / `domain.assignProfitSliceColors`。

### 5.6 ★ 文档名称契约（`logic/document-name.ts`）

独立功能模块（一个功能一个文件，接口先行）。所有文档名称的生成与校验只允许走这里，页面不得自行拼接。

| 导出 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `buildDocName(date, storeName)` | `string`, `string` | `string` | 按规则生成名称：店名非空 → `{店名}{日期}营收`；否则 → `{日期}营收` |
| `normalizeDocName(name)` | `string` | `string` | 规范化用户输入：去首尾空白 + 折叠内部连续空白 + 限长 `APP_CONFIG.document.maxNameLength`；空名返回空串 |
| `resolveDocName(record, storeName)` | `{date?, docName?}`, `string` | `string` | 解析展示名：优先取 `record.docName`；旧记录缺该字段时按规则回算 |
| `documentName` | — | 聚合对象 | 三个函数的聚合导出（default export 同） |

**名称规则与优先级**（归档时写死到 `DailyRecord.docName`）：

| 场景 | 名称来源 |
|---|---|
| 覆盖已有归档 | 保留该归档已有的 `docName`（用户重命名过就不被自动规则覆盖）；旧记录无 `docName` 时按规则回算 |
| 新建归档（未自定义名） | `buildDocName(当天日期, storeName)` |
| 新建归档（已自定义名） | 用户输入的 `draftDocName`（重命名 / 另存为预填） |

> **不变式**：归档后名称固化在 `DailyRecord.docName` 上，`draftDocName` 清空。历史文档名不受后续店名变更影响。

---

## 6. 服务端预留契约（`logic/api.ts`）

### 6.1 配置开关（文件顶部常量）

```js
const BASE_URL   = '';       // 后端基地址，占位待填
const USE_REMOTE = false;    // 置 true 即切到远程
const TIMEOUT    = 8000;
```

### 6.2 已预留的 REST 路径（后端实现时按此契约）

| 方法 | 路径 | HTTP | 说明 |
|---|---|---|---|
| `fetchStore()` | `/api/store` | GET | 返回全量店铺数据 |
| `saveStore(data)` | `/api/store` | PUT | 保存全量店铺数据 |
| `uploadDailyRecord(record)` | `/api/daily-records` | POST | 上传单日账单 |
| `fetchDailyRecords(params)` | `/api/daily-records` | GET | 拉取历史账单列表 |

`request(path, {method, data})` 为通用封装：`2xx` → resolve `res.data`；否则 reject `{code, message}`；网络异常 reject `{code:'NETWORK_ERROR'}`；`BASE_URL` 为空时 reject `{code:'NO_BASE_URL'}`。

### 6.3 调用约定（页面层强制）

```js
api.xxx(...).catch(() => {});   // ← 必须
```

- 所有 api 方法返回 Promise。
- 页面**必须**吞掉 reject：后端未就绪时不得阻塞渲染、不得弹错误。
- 远程模式下 `fetchStore` / `fetchDailyRecords` 需把返回数据写入本地 Store，形成离线缓存。

---

## 7. 页面规格

### 7.0 启动页 选择操作文档 `pages/documents`（非 Tab，app.json 首页）

**视图契约**（`domain.getDocumentPickerView()` → `DocumentPickerView`）

| 字段 | 说明 |
|---|---|
| `title` / `subtitle` | `APP_CONFIG.document.pickerTitle` / `pickerSubtitle` |
| `documents` | `[{id, date, docName, revenue, profit, profitClass, active, hasSnapshot}]`，`active` 表示该记录是当前操作文档 |
| `emptyText` | 无归档时的空态文案 |
| `createText` | 「新建空白文档」按钮文案 |
| `loadText` | 「载入」按钮文案 |

**行为**
- `refresh()`：`domain.getDocumentPickerView()` → `setData`。
- `loadDocument(e)`：`dataset.id` → `domain.loadHistorySimulation(id)` → toast「已载入 {date} 的文档」→ `wx.switchTab` 跳「盈利模拟」。旧记录无快照时按 `VALIDATION_FAILED` 提示无法载入。
- `createDocument()`：`domain.createNewDocument()` → toast「已新建空白文档」→ `wx.switchTab` 跳「盈利模拟」。
- `app.js onLaunch`：`wx.reLaunch('/pages/documents/documents')`，每次启动都让用户选择要操作的文档。

### 7.1 Tab1 盈利模拟 `pages/sale`

**data 契约**

| 字段 | 类型 | 说明 |
|---|---|---|
| `mode` | `'table'` | 固定按单品模拟；保留字段兼容领域视图 |
| `breakeven` | string | 保本线，`fmt.money()` |
| `dailyFixedText` | string | 每日固定成本，`fmt.money()` |
| `revenue` | string | 营业额，`fmt.money()` |
| `netProfit` | string | 利润（净利），`fmt.money()` |
| `netProfitClass` | `'positive' \| 'negative'` | 顶部利润配色 |
| `rows` | array | 产品卡片行，字段见 5.3 的 `SaleRow` |
| `totalQty` / `totalQtyText` | number/string | 总销量 |
| `sliderMin` / `sliderMax` / `sliderStep` | number | 销量滑块配置 |
| `showEmpty` / `emptyText` | boolean/string | 空状态 |
| `docStatusText` | string | 当前文档状态：`当前文档：{date}` / `当前文档：新建（未归档）` |
| `hasActiveDoc` | boolean | 是否已有归档文档作为当前操作文档 |
| `docName` | string | 当前文档名称，顶部主标题级展示（如 `馒头店2026-11-10营收`） |
| `docMenu` | object | 文档菜单状态与文案：`{open, icon, title, newText, saveText, saveAsText, renameText}`，文案取自 `APP_CONFIG.document` |

**行为**
- `refresh()`：`domain.getSaleView(SaleMode.Table, 0)` → `applyView()`。
- `onSalesChanging(e)`：读取 `dataset.id` / `dataset.field` / `detail.value`，调 `getSaleView(..., draft)` **只预览**。
- `onSalesChange(e)`：松手触发，调 `updateProductSales(id, { [field]: value })` **落盘**并刷新。
- `toggleProductAnalysis(e)`：点击产品卡片任意区域，按 `dataset.id` 切换该单品的 `analysisOpen`；**不限制同时展开数量**，刷新时按产品 ID 保留展开状态。滑块区与分析面板用 `catchtap="noop"` 阻止冒泡。
- `drawAllPies()`：绘制所有已展开单品的饼图与本量利图；`drawPie(canvasId, analysis, generation)` 只做 Canvas 几何绘制。画布节点未就绪时按 `APP_CONFIG.analysis.chartRetryCount / chartRetryDelay` 重试；每次全量重绘递增代次，页面卸载时使旧重试失效。
- `saveDailyRecord()`：`archiveDailyRecord(SaleMode.Table, 0)` → 刷新 → 按 `result.overwritten` 区分 toast（覆盖当前文档 / 按日期生成归档）。
- `createNewDocument()`：`domain.createNewDocument()` → 清零销量并把当前文档转为未归档的新建状态 → 刷新 → toast。
- `toggleDocMenu()`：切换 `docMenu.open`。
- `closeDocMenu()`：收起菜单（幂等）。
- `onDocMenuNew()`：收起菜单 → 复用 `createNewDocument()`。
- `onDocMenuSave()`：收起菜单 → 复用 `saveDailyRecord()`。
- `onDocMenuSaveAs()`：收起菜单 → `domain.saveDocumentAs()` → `applyView()` → toast「已另存为新文档」。
- `onDocMenuRename()`：收起菜单 → `wx.showModal({editable: true, content: 当前名称})` → 确认后 `domain.renameDocument(input)` → `applyView()` → toast「已重命名」；空名按 `APP_CONFIG.document.emptyNameToast` 提示。
- `goProducts()`：`wx.switchTab('/pages/products/products')`。
- 所有异常：`logger.errorFrom(e, { module, ...关键入参 })` + `wx.showToast`。

**布局（自上而下）**
1. `.page-header`：左侧 `.sale-header-main`（`h1` 销量分析）；右侧 `.sale-header-actions` 内放 `.doc-menu-trigger` 文档图标（`docMenu.icon`）。标题与图标**同一行**（页头 flex 左右分栏）。
2. `.doc-menu` 下拉（`wx:if="{{docMenu.open}}"`）：`.doc-menu-title` + 四项 `.doc-menu-item`（新建 / 保存 / 另存为 / 重命名），分别绑定 `onDocMenuNew / onDocMenuSave / onDocMenuSaveAs / onDocMenuRename`。
3. `.doc-status-bar`：内含 `.doc-status-main`（横向 flex），**一行排布**：左侧 `.doc-status-name` 显示 `docName`（主标题级，超长省略号），右侧 `.doc-status-text` 显示 `docStatusText`（次级色，最多占 40% 宽，超长省略号）。
4. `.sim-dashboard` 深色 2×2：
   - 销量 `totalQtyText`，小字「拖动滑轨调整」
   - 保本 `breakeven`，小字「固定成本 `dailyFixedText`」
   - 营收 `revenue`，小字「按实际售价计价」
   - 利润 `netProfit`（按 `netProfitClass` 着色），小字「已扣材料与固定成本」
5. 产品卡片 `wx:for="{{rows}}"`：
   - 整张卡片可点击展开/收起，右侧仅保留示意箭头（展开后旋转 90°），不再有独立「利润分析」按钮
   - 汇总行：产品名 + 右侧「总利润 `profitText`」/「毛利率 `grossMarginText`」
   - 销量滑轨：`onSalesChanging` 预览、`onSalesChange` 落盘；滑块区阻止点击冒泡
   - 展开后显示单品利润分析面板，复用共享分析面板模板（毛利率、净利率、净利、营收、成本项明细、饼图、图例、口径说明）
   - 面板内再嵌单品本量利图 `.sale-product-cvp`（图例 + Canvas + 保本提示 + 指标卡 + 口径说明），画布 ID 为 `cvp-{index}`
   - 单品分析可同时展开多个；每个单品的画布 ID 为 `costPie-{index}`，面板内点击不收起
6. 空状态：`emptyText` + 「去添加产品」
7. 底部次要按钮「保存并归档」（空数据时隐藏）

> 不再有模式切换、旧打单表格、方案B大输入框；页面只做盈利模拟。

### 7.2 Tab2 产品目录 `pages/products`

**data 契约**

| 字段 | 说明 |
|---|---|
| `list` | `[{id, name, badgeText, badgeClass, line1, line2, line3, line4, hasLine4}]` |
| `showModal` / `modalTitle` / `editId` | 弹窗状态与编辑目标 |
| `editName` / `editPrice` | 表单字段 |
| `batchMaterials` | 批次材料 `[{name, amount}]`，`amount` 为字符串（这一批的总金额） |
| `batchOutput` | 这批产量（输入态字符串） |
| `unitMaterials` | 单件另加成本 `[{name, amount}]`，`amount` 为字符串（每件金额） |
| `unitOpen` | 单件区是否展开（默认 false；老产品有单件数据时 true） |
| `editLoss` | 损耗率（百分数输入态字符串，默认 `'3'`） |
| `minBatchRows` | 批次区最少保留行数（来自 config，删除到下限后不再删） |
| `texts` | 弹窗全部文案（来自 `ProductDraft.texts`），页面不硬编码 |
| `batchTotalText` / `batchPerUnitText` / `unitTotalText` / `unitSummaryText` | 批次合计 / 每件摊分 / 单件合计 / 折叠摘要 |
| `baseCostText` / `lossAmountText` / `lossRateText` | 材料小计（不含损耗）/ 其中损耗 / 损耗率展示 |
| `materialCostText` | 直接材料成本（含损耗），`fmt.money()` |
| `previewGrossProfit` / `previewGrossMargin` / `previewGrossMarginClass` | 单件毛利、毛利率与配色（毛利低于目标毛利率时为 `danger`） |
| `previewSuggest` | 建议售价（按目标毛利率倒推并向上取整） |
| `storeNameView` | 店名设置项视图 `{storeName, label, placeholder, hint}`，文案来自 `APP_CONFIG.store` |
| `storeNameInput` | 店名输入态临时字符串（输入期间保留，避免刷新被存储值覆盖） |

**行为**
- `openAddProduct()`：取 `getProductDraft()`，默认售价与文案由 domain 提供；批次区一条空行，单件区为空且折叠。
- `openEditProduct(e)`：`dataset.id` 载入原值；旧数据（只有每件材料）自动落到单件区并自动展开。
- 成本行统一走 `onCostRowInput(e)`（`dataset.list` = `batch` | `unit`，`dataset.idx`，`dataset.field` = `name` | `amount`）；`addCostRow(e)` / `removeCostRow(e)`。
- 批次产量 `onBatchOutput(e)`；单件区 `toggleUnitSection()` 切换 `unitOpen`（`wx:if` 控制，避免折叠动画高度裁剪）。
- `calcPreview()`：先调 `getDirectCostPreview({batchOutput, batchMaterials, unitMaterials, lossRate: editLoss})` 拿到 `materialCostText`、`baseCostText`、`lossAmountText`、`lossRateText` 与 `materialCost`，再调 `getPricingPreview(materialCost, price)`；页面不做任何算术。
- `saveProduct()`：`editId` 用 `String(p.id) === editId` 匹配；新建 `id = fmt.uid()`；入参 `{editId, name, price, lossRate: editLoss, batch:{output, materials}, unitMaterials}`。
- `deleteProduct(e)`：产品卡片 `bindlongpress` 触发 → `wx.showModal` 二次确认（标题/内容/按钮文案与警示色来自 `APP_CONFIG.productList`）→ 确认后 `domain.removeProduct(id)` → `refresh()` → toast「已删除该产品」；取消不做任何操作；异常经 `logger.errorFrom` 记录并提示。
- `onStoreNameInput(e)`：只写 `storeNameInput`（输入态），**不落盘**。
- `saveStoreName()`：失焦时 `domain.setStoreName(storeNameInput)` → 刷新 `storeNameView` → toast「已保存店名」；超长等异常按 `logger.errorFrom` 记录并提示。

**布局**
1. `.page-header`：左栏 `.page-header-main`（`h1` 产品与智能定价 + `.subtitle`），右栏 `.btn-icon-add`（+ 号按钮）
2. `.apple-card.store-name-card` **店名设置（标签 + 输入框同行，一行搞定）**：`.store-name-row` 内左侧 `.store-name-label` 显示 `storeNameView.label`，右侧 `.store-name-input` 输入框（`value={{storeNameView.storeName}}`、`placeholder`、`maxlength=30`、`bindinput=onStoreNameInput`、`bindblur=saveStoreName`）；下方 `.store-name-hint` 以 `21rpx` 小字显示 `storeNameView.hint`
3. 产品列表：每项 `.apple-card.product-item`（`bindlongpress="deleteProduct"`，长按二次确认后删除）
   - `.product-head`：`.product-name` + `.badge`（盈利健康 / 毛利偏低，判定：直接成本项数 ≤ 2 时毛利率须严格高于 75%，超过 2 项时须严格高于 60%；阈值与文案来自 `APP_CONFIG.productList.health`）
   - `.product-meta`：`售价: ￥x | 真实全成本: ￥y`
   - `.product-meta-sub`：`毛利: ￥a (b%)`（毛利口径，只扣直接材料成本）
   - `.product-meta-ref`：`净利: ￥c (d%)`（净利口径，含固定成本分摊；次级色小字，弱化展示）
   - `.product-meta-sub`：批次摘要 `一批 20 个 · 材料 ￥26.00`（仅 `hasLine4`）
   - `.apple-btn.secondary.small` 调整定价
4. `.modal-mask` → `.modal-content`：
   - 标题 + 副标题
   - 产品名称输入
   - `.calc-panel` **一批材料**（主，默认展开）：标题 + `+ 添加材料`、逐行 `.inline-row`（名称 flex2 / 这批金额 flex1 / × 删除）、产量行、`这批材料合计` / `每件摊分` 两行
   - `.calc-panel` **单件另加成本**（默认折叠）：`.accordion-header`（点击展开）+ `wx:if` 区块；折叠时以 `.subtitle` 显示 `unitSummaryText`（未添加 / 已填 N 项 · 每件 ￥x）；展开后逐行名称 + 每件金额 + `+ 添加单件成本` + `每件另加合计`
   - `.calc-panel` 智能毛利定价演算（标题 `texts.suggestPriceTitle`）：材料小计（不含损耗）→ 损耗率输入（`editLoss` + `%`）→ 其中损耗 → 直接材料成本（含损耗，高亮）→ 单件毛利 → 毛利率 → 建议售价（按目标毛利率倒推并向上取整，绿色高亮）
   - 商户自主最终售价输入
   - `.metrics-grid`：单件毛利 / 毛利率
   - 取消 / 保存修改

### 7.3 Tab3 店面利润 `pages/profit`

**data 契约**

| 字段 | 说明 |
|---|---|
| `history` | `[{id, date, docName, revenue, profit, profitClass, hasSnapshot, loadHint, detailHint}]` |
| `longPressHint` | string | 「长按可删除」提示 |
| `historyEmpty` | boolean |
| `margins` | 整店毛利率 / 净利率汇总，字段见 5.3 的 `MarginSummaryView` |
| `distribution` | 各产品利润分布视图，字段见 5.3 的 `ProfitDistributionView` |
| `distributionCanvasId` | 利润分布饼图画布 ID（`profitPie-main`） |
| `analysis` | 整店成本分布视图，字段见 5.3 的 `SaleAnalysisView` |
| `analysisCanvasId` | 成本分布饼图画布 ID（`profitCost-main`） |
| `cvp` | 整店本量利图视图，字段见 5.3 的 `CvpChartView` |
| `cvpCanvasId` | 整店本量利图画布 ID（`profitCvp-main`） |

**行为**
- `refresh()`：`domain.getProfitView()` → `setData` → 重绘三张图。
- `loadHistorySimulation(e)`：把该归档还原为当前操作文档（售价/配方/损耗/固定开支/营业参数/销量），并 `wx.switchTab` 跳到「盈利模拟」。
- `openHistoryDetail(e)`：`domain.getHistoryDetail(id)` → 打开明细弹窗（旧记录降级为仅汇总）。
- `deleteHistoryRecord(e)`：`bindlongpress` 触发 → `wx.showModal` 二次确认 → `domain.removeHistoryRecord(id)` → 刷新 → toast；删的是当前文档时当前文档转为未归档状态。

**布局**
1. `.page-header`：`.page-header-main` 内 `h1` 店面财务大盘 + `.subtitle`
2. `.apple-card.profit-margin-overview`：
   - 整店毛利率 / 净利率两列，数据来自 `margins`（`MarginSummaryView`）
   - 毛利率只扣原材料；净利率已扣除每日固定成本
3. `.apple-card.profit-distribution`：
   - `h2` `distribution.title` + `distribution.sectionTitle`
   - 有数据：Canvas 环形饼图（`#profitPie-main`）+ 图例（色块 / 产品名 / 金额 / 占比），底部 `distribution.centerLabel` + `totalProfitText`
   - 扇区最多 `APP_CONFIG.pie.maxSlices` 项；超出时前 11 个盈利产品单独展示，其余合并为「其他」
   - 无数据：`distribution.emptyText` + 「去记录销量」按钮（`distribution.emptyActionUrl`）
   - 亏损产品单独列出（`distribution.losses`，饼图无法表达负值）
   - 底部 `distribution.note` 口径说明
   - **扇区颜色按产品名固定绑定**（见 5.3 饼图配色规则），不随金额排名变化；同图内各扇区颜色互不相同、可分辨
4. `.apple-card.profit-cost`：
   - 复用共享模板 `templates/analysis-panel.wxml`，绑定 `analysis` 与 `analysisCanvasId`（`#profitCost-main`），不传 `showMargins`
   - 头部：净利与营收（毛利率 / 净利率已上移到页面顶部）
   - 成本项图例（最多 11 项 + 「其他」）+ Canvas 环形饼图，中心显示总成本
   - **成本项颜色按名称固定绑定**（见 5.3 饼图配色规则）
   - 无销量时显示 `analysis.emptyText`，不绘制空饼图；底部 `analysis.note` 说明口径
5. `.apple-card.profit-cvp`：
   - `h2` `cvp.title` + `cvp.sectionTitle`
   - 图例（总收入线 / 总成本线）+ Canvas（`#profitCvp-main`）：总收入线、总成本线、当前销量竖线、**保本圆点（无文字标注）**
   - **纵轴轴顶标注「营收(元)」**，横轴底端标注「销量(件)」（`APP_CONFIG.cvp.revenueAxisLabel`）
   - 无保本点时显示 `cvp.noBreakevenText` 警示；否则展示 `cvp.metrics` 指标卡（保本销量 / 保本营业额 / 当前销量 / 当前利润等）
   - 无数据时 `cvp.emptyText` + 「去记录销量」按钮
   - 底部 `cvp.note` 口径说明
6. `.apple-card` 历史账本：
   - `h2` 历史账本
   - 每条 `.ledger-item`（整行 `bindtap` 载入当前文档、`bindlongpress` 删除）：`📅 日期` / 营收 / 净利（`profitClass` = `success` | `danger`）+ 标签「实际净利」+ 载入提示 `loadHint`（有快照「加载模拟」，旧记录「仅汇总」）+ 「长按可删除」提示
   - 右侧「明细 ›」`catchtap` 打开 `.modal-mask` 明细弹窗：汇总指标卡（营业额/变动成本/店面固定成本/实际净利/保本营业额/总销量）、商品成本与销量、店面成本明细与合计、归档参数
   - 旧记录没有 `snapshot`：显示 legacyTip，商品/店面成本为空，只展示汇总指标
   - 无数据时 `.empty-state`「暂无历史归档」

---

## 8. 格式化契约（`logic/format.ts`）

| 函数 | 输出示例 |
|---|---|
| `money(v)` | `￥1,234.50` |
| `plain(v)` | `1234.50` |
| `percent(v, digits)` | `52.0%`（默认 1 位小数，**带 % 号**） |
| `signedMoney(v)` | `+￥12.00` / `-￥12.00` |
| `date(d)` | `2026-10-27` |
| `uid()` | `Date.now() + 随机数` 字符串 |

---

## 9. 扩展路线（尚未实现，按此顺序）

PRD 中已定义但当前**未落地**的功能。新增功能应作为**现有 Tab 内的子页面**，不得新增第 4 个 Tab（3 Tab 结构已确认）。

> 批次 BOM 配方（整批材料 + 标准产出数 + 单件另加成本）与损耗率录入**已落地**，契约见 §4 / §5 / §7.2；本表只保留后续扩展。

| 优先级 | 功能 | 落点建议 | 依赖字段 |
|---|---|---|---|
| P0 | 原料库管理（预设规格，如面粉 50 斤/袋） | 产品目录 → 子页面 | 新增 `materials` 顶层库 + `products[].batch.materials[].ref` |
| P1 | 多场景价格方案（常规正价 / 促销特价 / 套餐价） | 产品弹窗内扩展 | `products[].pricingPlans`（已预留空数组） |
| P1 | 目标毛利率设置 UI | 店面利润 → 折叠面板 | `targetMargin`（已存在，无 UI） |
| P1 | 低于目标毛利率二次确认弹窗 | 产品弹窗保存前 | 复用 `grossMarginClass === 'danger'` 判定 |
| P2 | 目标营业额进度条 | 售卖页大盘卡 | 新增 `targetRevenue` |
| P2 | 月度汇总、月平均保本完成率 | 店面利润 → 历史账本内 | 由 `history` 聚合 |
| P2 | 日历视图 | 店面利润 → 子页面 | 由 `history` 聚合 |
| P2 | 一键复制配方 | 产品弹窗 | 剪贴板 API |

---

## 10. 验证与验收

### 10.1 编译验证

```bash
# --project 必须传绝对路径；传 "." 会报「在项目根目录未找到 app.json」
cli preview --project /data/work/idear/tools_2026.2/onlycost --qr-format terminal
```
成功标志：打印 `✔ preview` + 包体积表格 + 二维码。

> 当前环境全局 `tsc` 可能为 6.x。若 `npm test` 在 build 阶段报 `TS5107`，可临时执行：
> `tsc -p tsconfig.json && node tests/logic-contract.test.js`。
> 不要为此修改 `tsconfig.json` 或 `package.json`。

### 10.2 自动化验收现状

| 层级 | 脚本 | 位置 | 断言数 | 状态 |
|---|---|---|---|---|
| 契约边界测试 | `tests/logic-contract.test.js` | **仓库内** | 204 | 全部通过 |
| 真机 E2E | `/tmp/opencode/e2e.js` | 仓库外 | 旧版 49 | 售卖页改版后待重跑 |

契约测试覆盖 `config` / `errors` / `logger` / `format` / `calc` / `color` / `cvp` / `cvp-chart` / `storage` / `api` / `domain` / `document-name` 各逻辑模块的**输入输出契约、错误契约、降级契约**，并覆盖 `page/sale` 的多单品展开与刷新保留契约、文档菜单契约、`page/products` 的店名设置契约、`page/profit` 的饼图与本量利图绘制契约。

E2E 覆盖（旧版）：页面真实加载、种子数据、固定开支增删、每日/每月固定成本联动、折叠面板、营业天数与产量配置、步进器增减与下限、模式切换、方案B 总账净利、批量售卖汇总、归档入库与销量清零、产品增删改、材料小计、保本价/建议价演算、低于保本预警与标红、历史账本渲染、api 预留层行为。售卖页改版后需补充：拖动预览不落盘、顶部四项指标、单品总利润/毛利率、整店与单品利润分析成本项明细（最多 12 个扇区）+ 饼图、多单品同时展开、无销量空状态、归档清零销量。

**重要环境事实**：本 DevTools 构建下 `miniprogram-automator` 的 `page.$()` / `page.$$()` **永久挂起**，`page.data()` 抛 `page node not found`。**只能用 `mp.evaluate(fn)` 在逻辑层求值**：

```js
await mp.evaluate(() => {
  const p = getCurrentPages().slice(-1)[0];       // 取当前页面实例
  p.onSalesChange({ currentTarget: { dataset: { id, field: 'sales' } }, detail: { value: 10 } });  // 直接调页面方法
  wx.removeStorageSync('cost_counting_store_v1'); // 用 wx API 清理，不能 require
});
```

> ⚠️ `mp.evaluate` 回调里 **不能 `require` 任何模块**（会报 `module is not defined`）。
> 清理状态请用 `wx.removeStorageSync('cost_counting_store_v1')`。

**端口说明**：`automator.launch({ port })` 每个端口对应一个独立 IDE 实例；进程退出后端口可能仍被占用。复用前先 `pkill -f wechat-web-devtools`，再换新端口。

### 10.3 截图验证注意

`mp.screenshot()` 在 `reLaunch` 后立即调用会拍到**空白首帧**。需等待约 2.5–3 秒，或连续 `reLaunch` 两次。

---

## 11. 常见踩坑清单

| 现象 | 原因 / 处置 |
|---|---|
| `app.json: 在项目根目录未找到 app.json` | `cli` 的 `--project` 传了相对路径，改传绝对路径 |
| `Using AppID: undefined` | 同上，未读到 `project.config.json` |
| **`module is not defined`（页面不渲染、`page.data` 只有 `__webviewId__`）** | **require 漏了 `.js` 扩展名**，或用了目录 index 路径。见 2.3 |
| `module is not defined`（evaluate 回调里） | `mp.evaluate` 内不能 require 模块，改用 `wx.*` API |
| `page node not found` | 该 DevTools 版本 automator 的已知限制，改用 `mp.evaluate` |
| `page.$()` 无响应 | 同上，DOM 查询不可用 |
| 截图全白 | 首帧未渲染，等待 2.5–3s 后重拍 |
| 输入框输入后失焦 | 列表整体重渲染导致；仅刷新汇总字段（见 7.3） |
| 模式切换按钮文字换行 | `.mode-btn` 缺 `white-space:nowrap` + `text-overflow:ellipsis` |
| DevTools 日志 `需要重新登录` | 云开发相关报错，本项目不用云开发，**忽略** |
| DevTools 日志 `Cannot read property 'kill' of null` | DevTools 自身已知问题，**忽略** |
| `WeappVendor/3.x.wxvpkg verify md5 error` | 基础库首次下载失败，重试即可 |
