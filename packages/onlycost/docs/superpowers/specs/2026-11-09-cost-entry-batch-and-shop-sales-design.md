# 成本录入批次模式 + 店铺/销售数据结构 设计文档

日期：2026-11-09
状态：待批准（尚未实现）
分支：`patch_ui`

---

## 1. 意图与背景

### 1.1 要解决的问题

当前「产品成本录入」只能按**单件材料金额**逐条录入（面粉 0.35、猪肉 0.5…）。这与真实小店的采购方式不符：面粉、红糖、大枣都是**按批采购**（一批 10 元、一批 6 元），一批能产出 20 个馒头。用户要的是：

> 可按批次输入批次原材料1 原材料2…、产量 n；也可按单件成本录入。得到单件直接成本。

用户给定的验收算例（必须精确成立）：

```
红糖馒头：面粉 10 元、红糖 6 元、大枣 10 元（整批）
          包装袋 0.01 元（单件）
          产量 20
单件直接成本 = 0.01 + (10 + 6 + 10) / 20 = 1.31
```

同时用户要求**一次性把数据结构设计好**，形成可整体导入导出的模拟数据文件：

```
文件ID:1 --- 店面固定成本项:n --- 产品:n(产品列表:n) --- 成本:n --- 销量:1
```

并明确操作顺序：默认新建店铺（不点保存也要落为当前店铺，下次打开还是它）→ 可导入店铺 → 做销售模拟 → 记录模拟价格和销量 → 为后续导入**真实多天**销售数据预留结构。销售数据**单独存**，每条记录关联店铺与产品。店铺与销售的 JSON 结构用**接口文档**定义，方便其他 AI 学习使用。

### 1.2 为什么现在做

批次录入的正确形态已在上一次迭代（`8b2034b` / `520b787` / `43c8795`）落地，但当时的实现与用户最终确认的口径有两处偏差，且数据模型是「材料内联金额」的一次性快照，无法支撑「改成本库金额 → 引用它的产品自动更新」。这次一并纠正偏差并重塑数据模型。

### 1.3 目标 / 非目标 / 反目标

**目标**

1. 成本录入支持批次模式 + 单件附加模式，两区独立、结果相加。
2. 损耗率下沉到**批次级**，只作用于批次部分。
3. 建立**成本库**（`{ id, name, amount }`），产品以引用方式使用成本库条目。
4. 产出两个可整体导入导出的 JSON：`shop.json`（店铺）与 `sales.json`（销售数据）。
5. 提供面向其他 AI 的**接口文档**。
6. 支持导入店铺 → 导入销售数据（含未来真实多天数据）的流程。

**非目标**

- 不做服务端/云同步（当前仅本地存储，`USE_REMOTE=false`）。
- 不做多店铺同时存在的管理界面（只保留「当前店铺」，`shop.id` 为字段预留多店铺）。
- 不做成本库与产品的多对多价格策略（如阶梯价、供应商价）。
- 不改盈利模拟页与利润分析页的既有业务逻辑，只让它们消费新的数据契约。

**反目标（做成即失败）**

- **不静默破坏老用户已有成本数据**。老数据迁移后按新口径重算；因口径变化导致的回落必须**明确告知**（日志 + 一次性 UI 提示），不静默改价。见 §4.4「迁移的数值影响」。
- **不让 UI 自行算钱**。所有金额计算只在 `logic/calc.ts` 里，页面只调 `logic/domain.ts`。
- **不在 `logic/` 编译产物与 `src/` 源之间产生漂移**。两者必须同步提交。

---

## 2. 约束

来自 `AGENTS.md` 与项目既有约定：

| 约束 | 说明 |
|---|---|
| 语言 / 分层 | logic-layer 用 TypeScript；一个独立功能一个文件；**接口先行，先定契约**；实现隔离；测试只针对接口边界 |
| 文件头 | 每个 `.ts` 文件头部必须写明核心职责、输入输出接口、参数描述 |
| UI 分支 | 只有 `patch_ui` 分支可改 UI（当前正处该分支） |
| 硬编码 | 工业级要求，禁止硬编码，优先用配置（文案、默认值、色板都进 `APP_CONFIG`） |
| 错误处理 | 完善的错误处理与恢复机制；所有错误必须有日志，且日志包含错误上下文 |
| 提交 | 每次完成即提交 git |
| 编译同步 | `logic/*.js` 是 `src/logic/*.ts` 的编译产物，必须一并提交 |
| 对话语言 | 中文 |

---

## 3. 领域模型

### 3.1 实体关系

```
┌──────────────────── Shop（shop.json）────────────────────┐
│                                                          │
│  expenses: FixedExpense[]   店面固定成本项 n              │
│  days / estimatedDailyOutput / targetMargin              │
│  costs: CostItem[]          成本库 n  ← 被产品引用        │
│      { id, name, amount }                                 │
│  products: Product[]        产品 n                       │
│      batch.materials: CostRef[]   ──┐                    │
│      unitExtras: CostRef[]      ───┼─→ costId ──────────┘ │
│                                                          │
└──────────────────────────────────────────────────────────┘
                            │
                            │ shopId
                            ▼
┌────────────────── Sales（sales.json）────────────────────┐
│  records: SalesRecord[]                                   │
│      { id, date, productId, price, qty, source }          │
│      productId ───────────────────────────────────────┐  │
│      source: 'simulated' | 'actual'                    │  │
└───────────────────────────────────────────────────────┼──┘
                                                        ▼
                                                  Shop.products
```

### 3.2 核心公式

**单件直接成本（直接材料成本）**

```
batchTotal   = Σ batch.materials[].amount          （整批原材料总额）
batchPerUnit = batchTotal / output                  （output ≤ 0 时按 0 处理）
batchLossy  = batchPerUnit / (1 - lossRate)         （lossRate ∈ [0, 0.99)，仅批次）
unitExtra   = Σ unitExtras[].amount                 （单件附加，不除损耗）

materialCost = batchLossy + unitExtra
```

对应用户算例：`batchTotal = 26`，`batchPerUnit = 26/20 = 1.3`，`lossRate = 0` → `batchLossy = 1.3`；`unitExtra = 0.01`；`materialCost = 1.31`。✅

**与旧实现的差异（必须修正的两处偏差）**

| 项 | 旧实现（已提交） | 本设计 |
|---|---|---|
| 损耗率位置 | `Product.lossRate`（产品级） | `BatchRecipe.lossRate`（批次级） |
| 损耗作用范围 | `(batchPerUnit + unitExtra) / (1 - lossRate)` | `(batchPerUnit / (1 - lossRate)) + unitExtra` |

**其他派生量（沿用既有 `calc.ts` 语义，不改）**

```
dailyFixed   = Σ expenses.amount
apportion    = dailyFixed / estimatedDailyOutput       （每件分摊固定成本）
fullCost     = materialCost + apportion
grossProfit  = price - materialCost
netProfit    = price - fullCost
suggestPrice = fullCost / (1 - targetMargin)
```

### 3.3 引用语义（成本库 → 产品）

- `CostItem` = `{ id, name, amount }`，是成本的**唯一真实来源**。
- `CostRef` = `{ costId }`，产品只存引用，**不存金额快照**。
- 引用解析：`resolveCostRef(costId)` → 命中则取 `CostItem`，未命中则视为「悬空引用」，按 0 元计入并在日志中记录（附 `costId` 与产品上下文）。
- 效果：改成本库金额 → 所有引用它的产品自动更新（`materialCost` 在保存/读取时重算）。
- **默认决定（用户未确认，取此默认）**：批次区与单件区的每一行都是全引用，不做「部分行内联金额」。理由：避免两套金额语义并存导致的口径歧义。

**成本库条目的作用域**：成本库属于**店铺级**（同一店铺内共享）。因此「面粉 10 元」可在多个产品间复用，改一次全局生效。

### 3.4 销量归属

- 销量**只存在于 `sales.json`**，不出现在 `shop.json`。
- `Product` 不再持有 `sales` 字段；模拟中的销量是**临时 UI 态**，落到 `sales.json` 后由记录汇总得出。
- `SalesRecord` = `{ id, date, productId, price, qty, source }`
  - `date`：`YYYY-MM-DD`
  - `source`：`'simulated'`（模拟产生）| `'actual'`（真实数据导入）
- `sales.json` 顶层 = `{ id, shopId, version, createdAt, updatedAt, records[] }`

---

## 4. 数据契约（接口先行）

> 以下是 logic-layer 的**正式契约**。实现必须严格对齐；测试只针对这些边界。

### 4.1 类型定义（`src/types/index.d.ts`）

```ts
/** 成本库条目：成本的唯一真实来源 */
export interface CostItem {
  /** 唯一 ID */
  id: ID;
  /** 成本名称，如「面粉」「包装袋」 */
  name: string;
  /** 金额（元）。语义由引用它的容器决定：批次引用为整批金额，单件引用为每件金额 */
  amount: Money;
}

/** 成本引用：产品只存 costId，金额从成本库实时解析 */
export interface CostRef {
  /** 指向 CostItem.id */
  costId: ID;
}

/** 批次配方：一批投料的总花费、产量与该批损耗率 */
export interface BatchRecipe {
  /** 这批的产量（件）。≤0 表示未启用批次录入 */
  output: number;
  /** 整批成本引用（amount 语义 = 整批金额） */
  materials: CostRef[];
  /** 该批次损耗率（0~0.99）。仅作用于批次部分 */
  lossRate: Rate;
}

/** 单件另加成本：每件固定都要花的钱（包装袋等） */
export type UnitExtras = CostRef[];

export interface Product {
  id: ID;
  name: string;
  /** 批次配方 */
  batch: BatchRecipe;
  /** 单件另加成本引用（amount 语义 = 每件金额） */
  unitExtras: UnitExtras;
  /** 单品直接成本（元）＝ (批次每件摊分 ÷ (1−损耗率)) + 单件另加合计。派生缓存 */
  materialCost: Money;
  price: Money;
  pricingPlans: PricingPlan[];
}

/** 店面固定成本项 */
export interface FixedExpense {
  id: ID;
  name: string;
  amount: Money;
}

/** 店铺：shop.json 的顶层结构 */
export interface Shop {
  /** 店铺 ID。当前固定为 1，为多店铺预留 */
  id: ID;
  /** 店铺名称 */
  name: string;
  /** 数据结构版本，用于迁移 */
  version: number;
  createdAt: string;
  updatedAt: string;
  /** 店面固定成本项 */
  expenses: FixedExpense[];
  /** 月营业天数 */
  days: number;
  /** 全店每日预估产量（固定成本分摊基数） */
  estimatedDailyOutput: number;
  /** 目标净利率 */
  targetMargin: Rate;
  /** 成本库 */
  costs: CostItem[];
  /** 产品列表 */
  products: Product[];
}

/** 销售记录：销量数据的最小粒度行 */
export interface SalesRecord {
  id: ID;
  /** 销售日期 YYYY-MM-DD */
  date: string;
  /** 关联产品 ID（指向 Shop.products） */
  productId: ID;
  /** 成交单价（元） */
  price: Money;
  /** 销量（件） */
  qty: number;
  /** 数据来源：simulated=模拟产生，actual=真实导入 */
  source: 'simulated' | 'actual';
}

/** 销售数据：sales.json 的顶层结构 */
export interface Sales {
  id: ID;
  /** 关联店铺 ID */
  shopId: ID;
  version: number;
  createdAt: string;
  updatedAt: string;
  records: SalesRecord[];
}
```

### 4.2 `logic/calc.ts` 契约

```ts
/**
 * 解析成本引用为金额
 * @param costId  成本库条目 ID
 * @param costs   成本库
 * @returns 命中的金额；未命中返回 0
 */
export function resolveCostAmount(costId: ID, costs: CostItem[]): Money;

/**
 * 解析一组成本引用为金额明细（含名称）
 * @param costIds 成本 ID 列表
 * @param costs   成本库
 * @returns 解析后的明细，悬空引用以 name:'' / amount:0 表示
 */
export function resolveCostRefs(costIds: ID[], costs: CostItem[]): { name: string; amount: Money }[];

/**
 * 批次每件摊分（未含损耗）
 * @param materials 已解析的批次金额合计
 * @param output    产量（件），≤0 返回 0
 */
export function getBatchPerUnit(batchTotal: Money, output: number): Money;

/**
 * 单件另加合计
 */
export function getUnitExtraCost(unitExtra: Money): Money;

/**
 * 单件直接成本（批次分摊含损耗 + 单件另加）
 * @param batchTotal  整批原材料总额（元）
 * @param output      这批产量（件）
 * @param lossRate    批次损耗率（0~0.99），非法/留空回落 0
 * @param unitExtra   单件另加合计（元）
 * @returns 明细对象
 */
export function getDirectCost(
  batchTotal: Money,
  output: number,
  lossRate: number,
  unitExtra: Money
): DirectCostDetail;
```

`DirectCostDetail`（新形状）：

```ts
export interface DirectCostDetail {
  /** 整批材料合计（元） */
  batchTotal: Money;
  /** 这批产量（件，非负） */
  batchOutput: number;
  /** 批次损耗率（实际采用，0~0.99） */
  lossRate: Rate;
  /** 每件摊分（未含损耗，元） */
  batchPerUnit: Money;
  /** 损耗后每件批次成本（元） */
  batchPerUnitWithLoss: Money;
  /** 每件另加合计（元） */
  unitExtra: Money;
  /** 不含损耗的直接成本 = batchPerUnit + unitExtra（元） */
  baseCost: Money;
  /** 损耗金额（元） */
  lossAmount: Money;
  /** 单件直接成本（元） */
  materialCost: Money;
}
```

**兼容性**：`getDirectCost` 现有签名 `(batch, unitMaterials, lossRate)` 需改为上表新签名。所有调用点（`domain.ts` 的 `getDirectCostPreview`、`calcProduct` 等）同步更新。

### 4.3 `logic/domain.ts` 契约（新增/变更）

**成本库 CRUD**

```ts
/** 成本库列表（含被引用次数统计） */
export interface CostLibraryView {
  items: CostLibraryItemView[];
  /** 悬空引用数量（引用的 costId 在成本库中不存在） */
  danglingCount: number;
}
export interface CostLibraryItemView {
  id: ID;
  name: string;
  amountText: string;
  /** 被引用次数（批次引用数 + 单件引用数） */
  refCount: number;
  /** 引用位置摘要，便于用户知道改这个成本会影响哪些产品 */
  refs: { productId: ID; productName: string; scope: 'batch' | 'unit' }[];
}

/** 取成本库视图 */
export function getCostLibraryView(): CostLibraryView;

/** 新增成本库条目 */
export function addCostItem(draft: { name: string; amount: number }): void;

/** 修改成本库条目（名称/金额） */
export function updateCostItem(id: ID, draft: { name: string; amount: number }): void;

/** 删除成本库条目（同时移除所有产品中的引用） */
export function removeCostItem(id: ID): void;
```

**产品草稿与保存**

```ts
/** 产品草稿：成本录入界面的完整状态 */
export interface ProductDraft {
  editId: ID | null;
  name: string;
  price: string;
  /** 批次区 */
  batch: {
    output: string;
    lossRate: string;
    /** 引用行：costId + 名称快照（仅供 UI 显示，金额以成本库为准） */
    refs: { costId: ID; name: string }[];
  };
  /** 单件区（默认折叠） */
  unit: {
    refs: { costId: ID; name: string }[];
  };
  /** 单件区是否展开 */
  unitExpanded: boolean;
}

/** 取产品草稿（新建传空 id） */
export function getProductDraft(id?: ID): ProductDraft;

/** 保存产品。draft 中 refs 均为 costId 引用 */
export function saveProduct(draft: ProductDraft): void;

/** 删除产品 */
export function removeProduct(id: ID): void;
```

**成本预览**

```ts
/** 直接成本预览入参 */
export interface DirectCostPreviewInput {
  /** 批次成本 ID 列表 */
  batchCostIds: ID[];
  /** 批次产量 */
  batchOutput: string;
  /** 批次损耗率（百分比字符串，如 "3" 表示 3%） */
  batchLossRate: string;
  /** 单件成本 ID 列表 */
  unitCostIds: ID[];
}

/** 直接成本预览结果 */
export interface DirectCostPreview {
  /** 批次材料合计文本 */
  batchTotalText: string;
  /** 每件摊分文本（含损耗） */
  batchPerUnitText: string;
  /** 单件另加合计文本 */
  unitTotalText: string;
  /** 单件直接成本文本 */
  directCostText: string;
  /** 批次损耗文本 */
  lossText: string;
  /** 单件区折叠摘要 */
  unitSummaryText: string;
  /** 悬空引用数量 */
  danglingCount: number;
}

/** 取直接成本预览 */
export function getDirectCostPreview(input: DirectCostPreviewInput): DirectCostPreview;
```

**店铺与销售**

```ts
/** 当前店铺视图 */
export interface ShopView {
  id: ID;
  name: string;
  /** 是否已有保存过的店铺（false = 刚默认创建） */
  persisted: boolean;
  productCount: number;
  costItemCount: number;
  expenseCount: number;
}

/** 初始化/读取当前店铺（首次进入自动创建默认店铺并落盘） */
export function ensureShop(): ShopView;

/** 保存当前店铺 */
export function saveShop(): void;

/** 导出店铺 JSON 字符串 */
export function exportShop(): string;

/** 导入店铺 JSON（覆盖当前店铺） */
export function importShop(json: string): void;

/** 导出销售数据 JSON 字符串 */
export function exportSales(): string;

/** 导入销售数据 JSON（追加或覆盖，由入参决定） */
export function importSales(json: string, mode: 'append' | 'replace'): number;

/** 记录一笔模拟销售（写 sales.json，source='simulated'） */
export function recordSimulatedSale(input: { productId: ID; price: Money; qty: number; date?: string }): void;

/** 记录一笔真实销售（source='actual'） */
export function recordActualSale(input: { productId: ID; price: Money; qty: number; date: string }): void;

/** 取销售记录（可按产品/日期/来源过滤） */
export function getSalesRecords(filter?: { productId?: ID; date?: string; source?: 'simulated' | 'actual' }): SalesRecord[];

/** 按产品汇总销量（取自 sales.json） */
export function getSalesByProduct(): { productId: ID; qty: number; revenue: Money }[];
```

### 4.4 `logic/storage.ts` 契约

存储拆成**两个独立的 key**，对应两份文件：

```ts
export const SHOP_STORAGE_KEY = 'cost_counting_shop_v1';
export const SALES_STORAGE_KEY = 'cost_counting_sales_v1';
```

```ts
export interface StoreData {
  expenses: FixedExpense[];
  days: number;
  estimatedDailyOutput: number;
  targetMargin: Rate;
  costs: CostItem[];
  products: Product[];
  history: DailyRecord[];
}
```

> `StoreData` 保留 `history`（每日利润归档），它既不属于 shop.json 的产品配置，也不属于 sales.json 的逐行销量记录，属于「模拟运行日志」，仍随店铺一起存。**待确认：见第 8 节 Q1。**

`normalize(data)` 必须完成以下迁移，且**保证老数据成本数值零跳变**：

| 老结构 | 新结构 | 迁移规则 |
|---|---|---|
| `Product.lossRate` | `Product.batch.lossRate` | 取值搬迁；产品级字段保留但不再参与计算（标记为 legacy） |
| `Product.batch.materials: Material[]`（内联 name/amount） | `Product.batch.materials: CostRef[]` + 成本库条目 | 对每个 `{name, amount}`：在成本库中按 `name` 查找；找到 → 复用其 `id`；找不到 → 新建 `CostItem` 并生成新 `id`；**若同名条目已存在但金额不同，以产品内的金额为准新建条目**（避免老数据被静默改价） |
| `Product.unitMaterials: Material[]` | `Product.unitExtras: CostRef[]` | 同上，语义为每件金额 |
| `Product.sales` | 移除 | 销量移至 sales.json |
| 老 `products[].materials`（v1 时代） | `unitExtras` | 已在上一版迁入 `unitMaterials`，本次继续迁移到 `unitExtras` |

#### 迁移的数值影响（必须知会用户）

**老数据与新公式的口径差异**：现行实现把损耗率作用在「批次摊分 + 单件另加」的**总和**上；新公式只作用批次部分。对**只有单件成本、没有批次**的老产品（即全部现有种子产品与大多数存量产品），新公式下 `materialCost` 会**回落**：

| 产品 | 老 `materialCost` | 新 `materialCost` | 说明 |
|---|---|---|---|
| 鲜肉大包 (个) | 0.88（0.85 ÷ 0.97） | 0.85 | 无批次 → 不再有损耗 |
| 红糖馒头 (个) | 0.36（0.35 ÷ 0.97） | 0.35 | 同上 |
| 醇香豆浆 (杯) | 0.52（0.50 ÷ 0.97） | 0.50 | 同上 |

这**符合用户确认的口径**（损耗是「整批投料」的损耗，单件固定支出不该被放大），但会让老用户看到成本数字变小。

处理方式（我的默认决定）：
- **按新口径重算**，不保留旧值 —— 因为保留旧值会让「损耗只作用批次」这条规则对老数据失效，产生两套口径。
- 迁移时写 `info` 日志记录每个产品的口径变化（旧值 → 新值、差额）。
- 在**数据管理**入口首次打开时展示一次性提示：「损耗率口径已调整为只作用于批次投料，无批次的老产品成本已回落」。
- 种子数据（`DEFAULT_PRODUCTS`）同步更新为新口径（0.85 / 0.35 / 0.50），使新装用户与迁移后老用户数值一致。

> **待用户确认（Q5，见第 8 节）**：是否接受这个回落，还是要求保留老数字。

**迁移后重算校验**：迁移完成后 `materialCost` 按新公式重算。计算过程若出现异常（NaN / 负数 / 非有限值），**保留迁移前的原值**并写 `error` 日志（产品 ID、前后值、差额）。

### 4.5 销量迁移对既有计算链的影响（必读）

销量从 `Product.sales` 迁到 `sales.json` 会触及既有计算链。以下是**必须一并改造**的函数与既定做法，避免实现时漏改导致数据不自洽。

#### 4.5.1 `calc.calcDailyOverview` —— 需要把销量喂进来

现状：`calcDailyOverview({ products, expenses, days, estimatedDailyOutput, mode, quickRevenue })` 从 `product.sales` 取量（`const qty = stat.sales`）。

新做法：**保持 `calc` 层纯函数不变**（不读 Storage）。由 `domain` 在调用前把 `sales.json` 的记录按产品汇总成 `qty`，注入一个「带销量的产品视图」再传给 `calc`。

```ts
/** calc 层：产品视图 = Product + 当日销量（qty） */
export interface ProductWithQty extends Product {
  /** 当日销量（由 domain 从 sales.json 汇总注入） */
  sales: number;
}
```

`calcProduct(product, apportion)` 已返回 `sales`，`calcDailyOverview` 无需改动 —— 只需 `domain` 传入带 `sales` 的产品副本。

#### 4.5.2 `domain.updateProductSales` —— 从改字段改为写记录

现状：直接改 `product.sales` 字段并落盘。

新做法：销量属于销售数据，写 `sales.json`。

```ts
/** 销量改动草稿（页面只调这个，不自行写 Storage） */
export interface SalesPatch {
  /** 改动后的当日销量（绝对值，不是增量） */
  value: number;
  /** 生效日期 YYYY-MM-DD，缺省为今天 */
  date?: string;
}

/**
 * 设置某产品某日的销量（覆盖式）
 * 写入 sales.json：删除该 (productId, date, source='simulated') 的既有记录，
 * 再写入新记录；qty ≤ 0 时删除记录而不写入。
 */
export function updateProductSales(
  id: ID,
  patch: SalesPatch,
  mode?: SaleMode,
  quickRevenue?: number
): SaleView;
```

**覆盖语义**：同一天同一产品的模拟销量只有一条记录，重复调整是**覆盖**而非累加（这样滑轨拖动不会写出一堆碎片记录）。

#### 4.5.3 `domain.archiveDailyRecord` —— 归档不再需要「清零销量」

现状：归档写入 `history` 并把所有 `product.sales` 清零。

新做法：销量已按日期存在 `sales.json` 里，**归档无需清零**。归档只做三件事：
1. 用当天（含该日模拟销量）的数据算利润，写入 `history`；
2. 把当天的模拟销量记录 `source` 保持为 `'simulated'`，**不删除**（它是历史数据）；
3. 若用户希望「归档后开始新的一天」，由页面把**当天日期**推进到新日期，新销量的模拟写入新日期的记录。

> **待用户确认（Q6）**：归档后是否需要「清零今天」的动作？两种做法：
> - **A（推荐）**：按日期自然分段 —— 今天的记录留在今天，模拟时默认写今天；用户要重做今天就清掉今天的模拟记录。
> - **B**：归档时自动删除当天的 `simulated` 记录（等于清零），保留 `actual`。
>
> 我的倾向 A：归档是「锁定今天」，不是「清空今天」。

#### 4.5.4 `calc.getCostBreakdown` / `calc.getUnitMaterialBreakdown` —— 需要成本库名

现状：这两个函数从内联的 `material.name` / `material.amount` 取值。

新做法：产品侧改成 `CostRef`，必须**带成本库**才能拿到名称与金额。

```ts
/**
 * 产品材料折算为每件明细（供成本饼图）
 * @param product 产品（含 batch.materials / unitExtras 的 costId 引用）
 * @param costs   成本库（用于解析 costId → name/amount）
 * @returns 每件材料明细
 */
export function getUnitMaterialBreakdown(
  product: { batch?: BatchRecipe | null; unitExtras?: CostRef[] | null } | null,
  costs: CostItem[]
): UnitMaterialItem[];

/**
 * 成本构成拆解（整店或单品分摊）
 * @param products  产品列表
 * @param fixedCost 固定成本（元）
 * @param costs     成本库
 */
export function getCostBreakdown(
  products: Product[],
  fixedCost: number,
  costs: CostItem[]
): { name: string; amount: number }[];
```

**损耗项的处理变化**：现行 `getCostBreakdown` 把损耗单列一项（`每件损耗 = 无损成本 ÷ (1−lossRate) − 无损成本`，基数含批次摊分与单件另加）。新口径下损耗只作用批次，因此损耗项的基数**只含批次摊分**：

```
batchLossPerUnit = batchPerUnit ÷ (1 − lossRate) − batchPerUnit
```

单件另加不参与损耗，也不贡献损耗项。

**成本饼图的口径校准**：`getCostBreakdown` 现按产品 `materialCost` 校准各材料金额之和。新口径下校准基准改为 `batchPerUnitWithLoss + unitExtra`，与 `materialCost` 一致。

### 4.6 `logic/config.ts` 契约


新增/调整配置（全部走配置，不硬编码）：

```ts
APP_CONFIG.shop = {
  /** 默认店铺名 */
  defaultName: '我的小店',
  /** 数据结构版本号 */
  version: 2,
  /** 默认月营业天数 */
  defaultDays: 30,
  /** 默认每日预估产量 */
  defaultEstimatedDailyOutput: 400,
  /** 默认目标净利率 */
  defaultTargetMargin: 0.4,
  /** 成本库默认名称 */
  defaultCostName: '面粉',
};

APP_CONFIG.costEntry = {
  // 保留现有全部字段（batchTitle / batchHint / unitTitle / unitHint / unitToggleOpen/Closed ...）
  /** 批次损耗率标签 */
  batchLossLabel: '这批损耗 %',
  /** 批次损耗率占位文案 */
  batchLossPlaceholder: '如：3',
  /** 批次损耗率说明 */
  batchLossHint: '整批原材料按损耗率上浮，不影响单件另加成本',
  /** 成本库选择按钮文案 */
  costPickerButton: '从成本库选择',
  /** 成本库空态文案 */
  costPickerEmpty: '成本库为空，请先添加成本',
  /** 悬空引用提示 */
  danglingWarning: '有 {count} 项引用在成本库中不存在，金额按 0 计算',
};
```

`APP_CONFIG.business.lossRate` 保留，作为**新建批次时的默认损耗率**（不再参与计算）。

### 4.6 存储 key 与文件对应

| 逻辑 | 存储 key | 导出文件名 |
|---|---|---|
| 店铺 | `cost_counting_shop_v1` | `shop.json` |
| 销售 | `cost_counting_sales_v1` | `sales.json` |

---

## 5. 业务流程

### 5.1 首次进入（默认店铺）

```
应用启动
  └→ ensureShop()
       ├→ 读 SHOP_STORAGE_KEY
       ├─ 有 → normalize → 返回 ShopView(persisted=true)
       └─ 无 → 创建默认店铺（默认固定成本项 + 默认产品 + 成本库由默认产品反推）
                → 立即写入 SHOP_STORAGE_KEY → 返回 ShopView(persisted=false)
```

**关键**：默认店铺**立即落盘**，用户不点任何保存按钮，下次打开仍是它。（这满足用户「不点击保存就保存为默认的当前店铺，下次打开还是他」。）

默认成本库的构造：从 `DEFAULT_PRODUCTS` 的旧材料反推成本库条目（面粉、猪肉、黄豆…），保证老默认产品迁移后成本不变。

### 5.2 成本录入（批次区 + 单件区）

```
产品弹窗
 ├─ 批次区「📦 一批材料」
 │    ├─ 产量输入（这批做了多少个）
 │    ├─ 损耗率输入（%，默认 3%，留空按 0）
 │    ├─ 材料行 × n  ← 每行从成本库选一条（costId）
 │    └─ 实时展示：整批合计 / 每件摊分（含损耗）
 ├─ 单件区「🧾 单件另加成本」  ← 默认折叠，点「展开 ▼」才展开
 │    ├─ 行 × n  ← 每行从成本库选一条（costId）
 │    └─ 实时展示：每件另加合计
 └─ 合计展示：单件直接成本 = 批次摊分(含损耗) + 单件另加
```

**成本行的录入形态**：因为要引用成本库，行内是一个「成本选择器」——点击展开成本库列表勾选一条。选中后行显示「名称 + 金额」。金额**不在行内直接编辑**（避免与成本库双源）；要改金额去成本库改。这就是「引用式」在 UI 上的体现。

### 5.3 销售模拟并记录

```
盈利模拟页（现有）
  └→ 用户调整某产品销量/价格
       └→ 记录模拟结果
            └→ recordSimulatedSale({ productId, price, qty, date })
                 └→ 写 SALES_STORAGE_KEY，source='simulated'
```

### 5.4 导入导出

```
导出店铺：exportShop() → JSON 字符串 → 用户复制/保存为 shop.json
导入店铺：importShop(json) → 校验 → 覆盖当前店铺 → 重算 materialCost
导出销售：exportSales() → JSON 字符串 → sales.json
导入销售：importSales(json, 'append'|'replace') → 校验 → 写 sales.json
          实际销售记录 source='actual'，模拟记录 source='simulated'
```

**导入校验规则**（失败必须给出可读原因，不静默丢弃）：

| 检查 | 失败处理 |
|---|---|
| JSON 可解析 | 拒绝并报错 |
| 顶层必填字段齐全 | 拒绝并列出缺失字段 |
| `version` 兼容 | 高于当前版本 → 拒绝；低于 → 走迁移 |
| `productId` 在店铺中存在 | 跳过该条并记录警告，**不丢整批** |
| `date` 格式 `YYYY-MM-DD` | 拒绝该条并记录警告 |
| `qty >= 0`、`price >= 0` | 拒绝该条并记录警告 |

---

## 6. UI 设计

### 6.1 产品弹窗（`pages/products/`）

结构（保持现有弹窗骨架，只重写成本区）：

```
┌─ 新增/编辑产品 ────────────────┐
│ 产品名称  [____________]        │
│                                 │
│ 📦 一批材料                      │  ← 批次区（常驻展开）
│   这批做了多少个 [20]            │
│   整批材料合计：26.00 元         │
│   ├ 面粉      10.00   [×]        │  ← 每行从成本库选
│   ├ 红糖       6.00   [×]        │
│   ├ 大枣      10.00   [×]        │
│   └ [+ 从成本库添加]             │
│   这批损耗 [%][3]  整批上浮，不影响单件 │
│   每件摊分（含损耗）：1.30 元      │
│                                 │
│ 🧾 单件另加成本   展开 ▼         │  ← 默认折叠；摘要「已填 1 项 · 每件 0.01」
│   （展开后）                      │
│   ├ 包装袋  0.01  [×]            │
│   └ [+ 从成本库添加]             │
│   每件另加合计：0.01 元          │
│                                 │
│ 单件直接成本：1.31 元            │  ← 加粗
│                                 │
│ ── 定价演算（既有）──             │
│ 分摊固定成本 / 保本底线价 / 推荐零售价 │
│ 售价 [1.50]  净利 / 净利率         │
│                                 │
│ [取消]              [保存]        │
└─────────────────────────────────┘
```

### 6.2 成本库管理

新增一个**成本库**入口（产品弹窗内点「从成本库添加」时弹出成本库面板，或独立页面）。推荐做成弹窗内嵌面板（改动面小）：

```
┌─ 成本库 ────────────────────────┐
│ [面粉          10.00] [×]  3 处  │
│ [红糖           6.00] [×]  1 处  │
│ [大枣          10.00] [×]  1 处  │
│ [包装袋         0.01] [×]  1 处  │
│ ─────────────────────────────    │
│ 名称 [______]  金额 [____] [添加] │
└─────────────────────────────────┘
```

每行显示被引用次数，让用户知道改这个成本会影响多少产品。删除成本时**同时移除所有引用**（并提示影响范围）。

### 6.3 导入导出入口

在产品页顶部或设置区增加「数据」区：

```
数据管理
├─ 当前店铺：我的小店（12 个产品 / 25 项成本）
├─ [导出店铺 shop.json]
├─ [导入店铺 shop.json]
├─ [导出销售 sales.json]
└─ [导入销售 sales.json]  (追加 / 覆盖)
```

小程序环境下，「导入」通过粘贴 JSON 文本完成（当前仅本地存储，无文件系统选择器）。若后续接入云同步，可替换为文件选择，不改数据契约。

---

## 7. 错误处理与日志

所有错误必须带上下文。日志统一走 `logic/` 内的日志工具（若项目尚无，则新增 `logic/logger.ts`）。

| 场景 | 处理 |
|---|---|
| 悬空 `costId` 引用 | 金额按 0 计；写 `warn` 日志（`costId`、产品 ID、产品名、区块 scope）；UI 在预览区提示「有 N 项引用在成本库中不存在」 |
| `output <= 0` | 批次摊分按 0；不视为错误（既有语义，保持） |
| `lossRate` 留空/非法/≥1 | 回落 0；写 `warn` 日志（原始输入值、来源）；UI 不报错（既有语义 `43c8795`） |
| 导入 JSON 解析失败 | 拒绝导入；返回结构化错误 `{ ok:false, reason:'PARSE_ERROR', message }`；UI 提示原文片段 |
| 导入字段缺失 | 拒绝导入；列出缺失字段名 |
| 导入 `version` 过高 | 拒绝导入；提示「数据版本过新，请升级应用」 |
| 导入记录 `productId` 不存在 | 跳过该条；累计 `skipped` 计数；成功导入的部分保留；返回 `{ ok:true, imported, skipped, warnings[] }` |
| 迁移后成本数值不一致 | 保留迁移前原值；写 `error` 日志（产品 ID、前后值、差额） |
| 存储读写失败 | 捕获异常、写 `error` 日志（含 key 与原始错误）；向 UI 返回失败结果，不静默吞掉 |

---

## 8. 待用户确认的问题（Builder 提出）

**Q5（重要，影响老用户体感）**：老数据（无批次、只有单件成本）的 `materialCost` 在新口径下会**回落**（0.88 → 0.85）。是否接受？
- 我的倾向：**接受**（符合「损耗只作用批次」的口径），但要在数据管理入口做一次性提示。

**Q6（重要，影响归档行为）**：归档每日账单后，今天的模拟销量怎么处理？
- **A（推荐）**：按日期自然分段 —— 今天的记录留在今天，不清零；重做今天就清掉今天的模拟记录。
- **B**：归档时自动删除当天的 `simulated` 记录（等于清零），保留 `actual`。

**Q7**：`DailyRecord`（每日利润归档 `history`）放哪儿？
- 方案 A：留在 `shop.json`（它由模拟运行产生，与店铺配置同生命周期）—— **我的倾向**
- 方案 B：移入 `sales.json`
- 方案 C：单独第三个文件

**Q8**：成本库是店铺级全局共享，还是产品级私有？
- 设计中采用**店铺级全局共享**（同一「面粉」在多个产品间复用，改一处全生效）。这是「引用式」最有价值的地方。
- 若改为产品级私有，引用就退化为「按名字拉取快照」，失去自动联动。

**Q9**：`pricingPlans`（多场景价格方案）现在还有用吗？若有真实使用场景则保留；若无则本次一并移除以简化结构。**倾向保留**（未知需求，不删）。

**Q10**：导出 JSON 里 `materialCost`（派生缓存）要不要留？
- **倾向留**（便于外部工具直接读取；导入时以重算值为准）。

**Q11**：成本行在 UI 上如何录入金额？
- 设计采用：**行内只选成本库条目，金额在成本库改**（保证引用式单一来源）。
- 备选：行内可临时覆盖金额（会破坏「改一处全生效」的语义）。
- **倾向前者**，但这决定了 UI 交互形态，值得确认。

---

## 9. 实现计划（分层拆解）

> 接口先行：先落类型契约，再落 calc，再落 storage，再落 domain，最后 UI。

| 步骤 | 文件 | 内容 |
|---|---|---|
| 1 | `src/types/index.d.ts` | `CostItem` `CostRef` `BatchRecipe`(改) `UnitExtras` `Product`(改) `Shop` `SalesRecord` `Sales` `StoreData`(改) `ProductWithQty` |
| 2 | `src/logic/calc.ts` | `resolveCostAmount` `resolveCostRefs` `getDirectCost`(改签名) `getBatchPerUnit`(改) `getUnitExtraCost`(改) `getUnitMaterialBreakdown`(加 `costs` 参数) `getCostBreakdown`(加 `costs` 参数、损耗基数改为仅批次) |
| 3 | `src/logic/storage.ts` | 双 key（shop / sales）、迁移逻辑、`defaultData` 调整（含种子成本库） |
| 4 | `src/logic/config.ts` | `APP_CONFIG.shop` + `costEntry` 新文案（损耗标签、批次损耗说明、成本库文案、悬空引用提示） |
| 5 | `src/logic/domain.ts` | 成本库 CRUD、`getProductDraft`/`saveProduct` 改签名、`getDirectCostPreview` 改入参、店铺/销售导入导出、`updateProductSales` 改写 sales.json、`archiveDailyRecord` 去清零、`getSaleView` 注入销量汇总 |
| 6 | `src/logic/api.ts` | 保持 `USE_REMOTE=false`；若保留远程分支需适配新结构（本次可不动，但要确认不报错） |
| 7 | `pages/products/*` | 批次区 + 折叠单件区 + 成本库面板 + 数据管理入口（导入导出） |
| 8 | `pages/sale/*` | 销量滑轨改为写 sales.json（`updateProductSales` 语义变化，页面基本不改） |
| 9 | `pages/profit/*` | 若消费 `product.sales` 需改为消费汇总销量 |
| 10 | `docs/api/*.md` | **面向其他 AI 的接口文档**（shop.json / sales.json 字段说明 + 导入示例 + 计算公式 + 校验规则） |
| 11 | `PROJECT.md` | 同步更新（PROJECT.md 是当前实现的权威 spec，数据结构变了必须同步） |
| 12 | `tests/logic-contract.test.js` | 契约测试：公式（含 1.31 算例）、迁移回落、悬空引用、导入校验、成本饼图新口径 |

---

## 10. 验证方式

1. **单元/契约测试**：`npm test` 全绿；新增用例覆盖：
   - `getDirectCost` 在 `batchTotal=26, output=20, lossRate=0, unitExtra=0.01` → `materialCost === 1.31`
   - 同上 `lossRate=0.03` → `batchPerUnitWithLoss = 1.3/0.97 ≈ 1.3402`，`materialCost ≈ 1.3502`
   - **损耗只作用批次**：固定 `unitExtra`，`lossRate` 从 0 调到 0.1，`materialCost` 的增量恰为 `batchPerUnit × (1/(1-0.1) − 1)`，与 `unitExtra` 无关
   - 老数据迁移：老结构（有 `unitMaterials` 无批次）迁移后 `materialCost` 按新口径回落（0.88 → 0.85），种子数据同步为新值
   - 老结构（有批次）迁移后 `materialCost` = `(batchPerUnit/(1-lossRate)) + unitExtra`，与迁移前一致
   - 悬空 `costId` → 金额 0 + 日志告警 + `danglingCount` 计数
   - 成本库改名 → 引用它的产品成本明细名称同步更新
   - 成本库改金额 → 引用它的产品 `materialCost` 自动更新
   - 删除成本库条目 → 所有引用被移除，产品成本相应下降
   - 导入 sales：`productId` 不存在 → 跳过该条而非整批失败，返回 `{ imported, skipped }`
   - 导入 shop：`version` 过高 → 拒绝；字段缺失 → 拒绝并列出缺失项
   - `updateProductSales` 覆盖语义：同日同产品调两次 → sales.json 只有一条记录
   - `getCostBreakdown` 新口径：损耗项基数只含批次摊分；`Σ材料金额 + 损耗 + 固定成本 === 总成本`
2. **类型检查**：`npm run typecheck` 通过。
3. **编译同步**：改动 `src/logic/*.ts` 后重新编译，确认 `logic/*.js` 与源一致并一并提交。
4. **PROJECT.md 同步**：数据结构变更后同步更新 `PROJECT.md` 的 §4（存储结构）、§5（算法契约）、§6/§7（domain 契约与页面契约）。
5. **手工走查**（小程序开发者工具）：
   - 首次进入 → 默认店铺已落盘；重启后仍是它
   - 新建产品「红糖馒头」→ 批次面粉10/红糖6/大枣10、产量20、损耗0、单件包装袋0.01 → 显示 `1.31`
   - 改成本库「面粉」金额 10→12 → 该产品直接成本自动变 `1.41`
   - 老用户升级 → 老产品成本回落且有一次性提示
   - 导出 shop.json / sales.json → 校验字段与接口文档一致
   - 导入 sales.json（含 `source:'actual'` 的历史数据）→ 记录可查

---

## 11. 决策记录（我方默认决定，供复核）

| 决策 | 内容 | 理由 |
|---|---|---|
| 引用粒度 | 批次区与单件区每行都是**全引用**（只存 `costId`） | 避免两套金额语义并存导致口径歧义；用户两次未回答该问题，取此默认 |
| 成本库作用域 | **店铺级全局共享** | 「改一处全生效」是引用式的核心价值（Q3） |
| 损耗率作用域 | **批次级**，只作用批次部分 | 用户明确确认 |
| `materialCost` | 保留在 `Product` 作**派生缓存**，保存/读取时重算 | 保持既有读取方不变 |
| 老数据迁移 | 数值不一致时**保留原值**并告警 | 保护用户已有数字 |
| 销量存放 | **只在 `sales.json`** | 用户明确确认 |
| 导入方式 | 小程序内**粘贴 JSON 文本** | 当前仅本地存储，无文件选择器 |
| 远程同步 | 本次**不动** `api.ts` 的远程分支，`USE_REMOTE` 仍为 false | 范围控制；后续接入不改数据契约 |
