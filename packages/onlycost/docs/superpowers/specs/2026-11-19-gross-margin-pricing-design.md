# 产品目录页（页面2）毛利核算改造设计

日期：2026-11-19
范围：`pages/products`（Tab2 产品目录）+ `logic/calc` / `logic/domain` / `logic/config`

---

## 1. 意图与背景

当前「页面2 = 产品目录」存在口径混乱：

- **一级页面**（产品列表卡片）只显示 **净利**，不显示毛利。店主在选品时看不到「这个产品到底赚不赚钱」，只能看到扣完全店固定成本后分摊到单件的净利——这个数字受「全店预估产量」影响很大，对选品判断没有帮助。
- **二级页面**（编辑弹窗「智能全成本定价演算」）以 **净利 / 净利率** 为主指标展示，净利被扣了「单品分摊固定成本」，等于把全店的房租水电按预估产量摊到每一个单品上再让店主承担。这对单品定价没有指导意义，且让本就文化水平不高的小商户难以理解。

**目标**：把页面2 统一到 **以毛利核算** 的口径：

- 一级页面同时显示 **毛利** 与 **净利**（净利降级为参考）；
- 二级页面 **只讲毛利**，用目标毛利率倒推出 **建议售价**；净利相关全部移除。

---

## 2. 目标 / 非目标 / 反目标

### 目标
1. 一级页面卡片显示单件毛利 + 单件毛利率，并保留单件净利 + 净利率作为参考。
2. 二级页面（编辑弹窗）以毛利为主指标：显示毛利、毛利率、建议售价。
3. 建议售价按 **目标毛利率** 倒推：`建议售价 = 直接材料成本 ÷ (1 − 目标毛利率)`。
4. 目标毛利率默认值 60%。

### 非目标
- 不改动 Tab1 盈利模拟、Tab3 店面利润的既有口径。
- 不新增第 4 个 Tab，不新增子页面。
- 不改动存储结构（`products[].materialCost` / `price` / `targetMargin` 字段语义不变，只是 `targetMargin` 的**含义**从「期望净利率」变为「目标毛利率」）。

### 反目标
- 不在页面2 里引入新的定价模型（不加成额、保本联动等）。
- 不把「全成本分摊」从一级页面移除——`真实全成本` 仍然显示，因为它对店主判断「这个价够不够本」依然有用。

---

## 3. 口径定义（本设计的核心）

| 概念 | 公式 | 说明 |
|---|---|---|
| 直接材料成本 | `materialCost` | 含损耗，批次摊分 + 单件另加。**不变** |
| 单品分摊固定成本 | `apportion = 每日固定成本 ÷ 全店预估日产量` | **不变** |
| 真实全成本 | `materialCost + apportion` | **不变** |
| **单件毛利** | `price − materialCost` | **新增显示**。只扣材料，不扣固定成本 |
| **单件毛利率** | `毛利 ÷ price × 100%` | **新增显示** |
| 单件净利 | `price − 真实全成本` | 保留，仅作参考（**降级为小字**） |
| 单件净利率 | `净利 ÷ price × 100%` | 保留，仅作参考 |
| **建议售价** | `向上取整(materialCost ÷ (1 − 目标毛利率), 0.5)` | **公式变更**（原为 `真实全成本 ÷ (1 − 期望净利率)`） |

**建议售价取整规则**：按 **0.5 元** 步长向上取整到「好看」的零售价。

| 原始计算值 | 取整后 | 说明 |
|---|---|---|
| 2.20 | **2.50** | 抬到下一个 0.5 档 |
| 2.26 | **2.50** | 同上 |
| 2.50 | **2.50** | 已对齐，不变 |
| 2.51 | **3.00** | 跨过 2.50，抬到 3.00 |
| 0.40 | **0.50** | 最低不低于一个 0.5 档 |
| 0.00 | **0.00** | 成本为 0 时保持 0，不抬到 0.50 |

- 步长 `0.5` 来自 `APP_CONFIG.pricing.suggestPriceStep`，**不硬编码**。
- 向上取整由 `calc.roundUpToStep(value, step)` 实现；`step ≤ 0` 时跳过取整（直接返回原值）。
- 取整结果仍经 `round2()` 收口到两位小数。
- **注意**：建议售价取整后，实际毛利率会 ≥ 目标毛利率（向上取整只会让价格更高、毛利更厚）。这正是目的 —— 店主按建议售价卖，毛利只会比目标更好，不会更差。

**目标毛利率**：沿用存储字段 `targetMargin`，语义由「期望净利率」改为「目标毛利率」。默认值 `APP_CONFIG.business.targetMargin` 由 `0.4` 改为 `0.6`。

> **兼容性说明**：`targetMargin` 字段名与存储结构不变，但语义变了。历史归档快照里已固化的 `targetMargin` 值读回来后仍按「目标毛利率」解释 —— 因为它只用于「建议售价」这一处展示性计算，不影响任何已归档的营收/利润数字，故无需数据迁移。

---

## 4. 界面设计

### 4.1 一级页面：产品列表卡片

现状：
```
售价: ￥2.50 | 真实全成本: ￥1.56
(材料￥0.88 + 摊销￥0.68) | 净利: ￥0.94 (37.6%)
```

改造后（**三行**）：
```
售价: ￥2.50 | 真实全成本: ￥1.56
毛利: ￥1.62 (64.8%)
净利: ￥0.94 (37.6%)（参考）
```

- 第二行：**毛利 + 毛利率**，为主信息。
- 第三行：**净利 + 净利率**，标注「参考」，视觉降级（次级色、小字）。
- `(材料￥0.88 + 摊销￥0.68)` 这段成本构成信息**保留**，移到第三行与净利同行，或与净利一起省略。

> 具体行合并方式见 §6 `ProductView` 契约。

### 4.2 二级页面：产品编辑弹窗「智能全成本定价演算」

现状（7 行 + 2 指标卡）：
```
💡 智能全成本定价演算
  材料小计（不含损耗）      ￥0.85
  损耗率                    [3] %
  其中损耗（3%）            ￥0.03
  直接材料成本（含损耗）    ￥0.88
  单品分摊固定成本          ￥0.68
  保本底线价（全成本）      ￥1.56
  推荐零售价（含目标净利）  ￥2.55
  [商户自主最终售价]        [2.50]
  ⚠️ 低于保本成本预警
  ┌──────────┬──────────┐
  │单品预计净利│预计净利率 │
  │  ￥0.94   │  37.6%   │
  └──────────┴──────────┘
```

改造后：
```
💡 智能全成本定价演算
  材料小计（不含损耗）      ￥0.85
  损耗率                    [3] %
  其中损耗（3%）            ￥0.03
  直接材料成本（含损耗）    ￥0.88
  单件毛利                  ￥1.62
  毛利率                    64.8%
  建议售价（毛利率 60%）    ￥2.50
  [商户自主最终售价]        [2.50]
  ┌──────────┬──────────┐
  │ 单件毛利  │  毛利率   │
  │  ￥1.62   │  64.8%   │
  └──────────┴──────────┘
```

**删除**：
- 「单品分摊固定成本」行
- 「保本底线价」行
- 「低于保本成本」预警条（`priceWarning` / `priceWarningText`）
- 「单品预计净利」指标卡 → 改为「单件毛利」
- 「预计净利率」指标卡 → 改为「毛利率」

**保留**：批次材料区、单件另加成本区、材料小计/损耗/直接材料成本三行、商户自主最终售价输入框、取消/保存按钮。

> 净利在二级页面 **完全不出现**（用户明确要求「净利完全移除」）。

---

## 5. 契约变更

### 5.1 `logic/calc.ts`

新增：

```ts
/**
 * 按目标毛利率倒推建议售价（未取整）
 * @param materialCost      直接材料成本（元）
 * @param targetGrossMargin 目标毛利率（0~1）
 * @returns 建议售价（元，两位小数）
 */
export function getSuggestPriceByGrossMargin(materialCost: Money, targetGrossMargin: Rate): Money

/**
 * 向上取整到指定步长
 * @param value 原始值
 * @param step  步长（如 0.5）；step ≤ 0 时原样返回
 * @returns 向上取整后的值（两位小数）
 */
export function roundUpToStep(value: Money, step: number): Money
```

`getSuggestPriceByGrossMargin` 公式：`materialCost ÷ (1 − rate)`，`rate ≥ 1` 按 `APP_CONFIG.business.targetMarginCap` 封顶，分母 ≤ 0 返回 0 并记日志。

`roundUpToStep` 公式：`Math.ceil(value / step) × step`；`value ≤ 0` 返回 0（成本为 0 不抬价）。

> **组合用法（domain 内）**：
> `suggest = calc.roundUpToStep(calc.getSuggestPriceByGrossMargin(materialCost, targetMargin), APP_CONFIG.pricing.suggestPriceStep)`
>
> `getGrossProfit(price, materialCost)` **已存在，签名与语义均不变**，直接复用。

`getSuggestPrice(fullCost, targetMargin)` 与 `isBelowBreakeven(price, fullCost)` 在本次改造中**不再被 domain 调用**。为避免死代码，二者一并移除（`isBelowBreakeven` 只被 `getPricingPreview` 用；`getSuggestPrice` 只被 `getPricingPreview` 用）。移除后同步更新 `tests/logic-contract.test.js`。

### 5.2 `logic/config.ts`

| 键 | 变更 |
|---|---|
| `business.targetMargin` | `0.4` → `0.6` |
| `business.targetMargin` 注释 | 「默认期望净利率」→ 「默认目标毛利率」 |
| `business.minTargetMargin` / `maxTargetMargin` | **删除**。经核查这两个键从未被任何代码引用（仅存在于 `config.ts:50,52`），且 `maxTargetMargin: 0.4` 与新的 0.6 默认值直接矛盾，留着会误导后续维护者 |
| `business.targetMarginCap` | **保留**（被 `calc.getSuggestPrice:335` 使用），注释改为「目标毛利率达到该值即按此值封顶」 |
| `costEntry.*` | 新增二级页面文案：`suggestPriceLabel`、`grossProfitLabel`、`grossMarginLabel`、`targetGrossMarginTemplate`（`建议售价（毛利率 {rate}%）`） |
| `history.targetMarginLabel` | 「期望净利率」→ 「目标毛利率」 |
| `pricing.suggestPriceStep` | **新增**：`0.5`。建议售价向上取整的步长 |
| `pricing.roundUpEnabled` | **新增**：`true`。是否启用建议售价取整（关闭则直接显示原始计算值） |

> `APP_CONFIG.pricing` 是本次**新增的配置节**。`suggestPriceStep` 与 `roundUpEnabled` 都不得硬编码在 calc/domain/页面里。
>
> `domain.ts` 里的**局部常量 `PRICING_CONFIG`**（`domain.ts:683-687`）只含 `belowBreakevenWarning`，改造后该文案不再使用 → **整个局部常量删除**，相关文案不再需要进 config。

### 5.3 `logic/domain.ts`

#### `ProductView`（一级页面）

```ts
export interface ProductView {
  id: ID;
  name: string;
  badgeText: string;
  badgeClass: 'green' | 'red';
  /** 主信息行：售价 | 真实全成本 */
  line1: string;
  /** 次信息行：毛利 + 毛利率 */
  line2: string;
  /** 第三信息行：净利 + 净利率（参考） */
  line3: string;
  /** 批次摘要行 */
  line4: string;
  /** 是否展示批次摘要行 */
  hasLine4: boolean;
}
```

> 现有 `line3` / `hasLine3` 已被批次摘要占用。本次改造把批次摘要顺延为 `line4` / `hasLine4`，`line3` 让给「净利参考行」。**这是对外契约变更**，需同步 `PROJECT.md` 与测试。

#### `getProductListView()`

按新口径重算：`gross = calc.getGrossProfit(price, materialCost)`、`net = calc.getNetProfit(price, fullCost)`。

- `line1` = `售价: {money} | 真实全成本: {money}`（不变）
- `line2` = `毛利: {money} ({percent})`
- `line3` = `净利: {money} ({percent})（参考）`
- `line4` = 批次摘要（仅当启用批次）

#### `PricingPreview`（二级页面）

```ts
export interface PricingPreview {
  /** 单件毛利文案 */
  grossProfit: string;
  /** 毛利率文案 */
  grossMargin: string;
  /** 毛利率配色类名 */
  grossMarginClass: 'highlight' | 'danger';
  /** 建议售价文案（按目标毛利率倒推） */
  suggest: string;
  /** 目标毛利率展示文案，如「60%」 */
  targetGrossMarginText: string;
}
```

**删除字段**：`apportion`、`breakeven`、`profit`、`margin`、`marginClass`、`belowBreakeven`、`warningText`。

#### `getPricingPreview(materialCost, price)`

改为返回毛利口径：

- `gross = calc.getGrossProfit(price, materialCost)`
- `rawSuggest = calc.getSuggestPriceByGrossMargin(materialCost, data.targetMargin)`
- `suggest = APP_CONFIG.pricing.roundUpEnabled ? calc.roundUpToStep(rawSuggest, APP_CONFIG.pricing.suggestPriceStep) : rawSuggest`
- `grossMarginClass`：毛利率 < 目标毛利率 → `danger`，否则 `highlight`

> **配色规则**：毛利率低于目标毛利率时标红，给店主「该调价」的信号。这是新引入的判断，需在 §5.2 的 config 中显式定义语义，页面不得自行比较。

> **取整位置**：取整发生在 domain 层，`calc` 只提供纯函数（`getSuggestPriceByGrossMargin` 返回未取整值，`roundUpToStep` 负责对齐步长）。这样 `roundUpToStep` 可以独立测试，也不污染定价公式本身。

### 5.4 `pages/products/products.js` + `.wxml`

- `data` 删除：`previewApportion`、`previewBreakeven`、`previewProfit`、`previewMargin`、`previewMarginClass`、`priceWarning`、`priceWarningText`。
- `data` 新增：`previewGrossProfit`、`previewGrossMargin`、`previewGrossMarginClass`、`previewSuggest`、`previewTargetRate`。
- `calcPreview()` 改为消费新的 `PricingPreview` 字段。
- `.wxml` 二级页面按 §4.2 重排。
- `.wxml` 一级页面按 §4.1 重排（新增净利参考行）。

### 5.5 页面局部样式

`pages/products/products.wxss` 增加「参考行」样式（次级色 + 小字），复用 `app.wxss` 既有变量 `--text-secondary`，**不新造配色**。

> 经核查 `pages/products/products.wxss` 现无「参考行」样式，需新增 `.product-meta-ref`（次级色小字）。

---

## 6. 影响面检查

| 位置 | 是否受影响 | 说明 |
|---|---|---|
| `pages/sale` | 否 | 售卖页用的是 `SaleView`，不经过 `getProductListView` / `getPricingPreview` |
| `pages/profit` | 否 | 店面利润页用 `getProfitView` |
| `logic/history.ts` | 轻微 | `targetMarginLabel` 文案来自 config，自动跟随；`snapshot.targetMargin` 数值语义变化但只影响展示 |
| `logic/storage.ts` | 否 | `targetMargin` 字段名与范围（0~1）不变 |
| `tests/logic-contract.test.js` | 是 | `getSuggestPrice` / `targetMargin` 默认值 / `getPricingPreview` 相关断言需更新 |
| `PROJECT.md` | 是 | §5.3 的 `ProductView` / `PricingPreview` 契约、§7.2 页面规格需更新 |

---

## 7. 验收标准

1. 一级页面每张产品卡片显示三行信息：售价/全成本、毛利+毛利率、净利+净利率（参考）。
2. 二级页面弹窗显示：材料小计、损耗率、其中损耗、直接材料成本、**单件毛利**、**毛利率**、**建议售价**。
3. 二级页面**不出现**：单品分摊固定成本、保本底线价、低于保本预警、净利、净利率。
4. 建议售价 = `向上取整(直接材料成本 ÷ (1 − 0.6), 0.5)`。以鲜肉大包（材料 ￥0.88）为例：原始值 ￥2.20 → 取整后 **￥2.50**。
5. 建议售价取整遵循 0.5 步长**向上**取整：`2.26 → 2.50`、`2.50 → 2.50`、`2.51 → 3.00`；材料成本为 0 时建议售价为 ￥0.00（不抬到 0.50）。
6. 取整后实际毛利率 ≥ 目标毛利率（向上取整只会让毛利更厚）。
7. 改动售价 / 材料 / 损耗率时，二级页面所有数值实时刷新。
8. `npm test` 全绿（契约边界测试）。
9. 页面在微信开发者工具中正常加载，无 `module is not defined`。

---

## 8. 待实现者确认的细节（我已代为决定）

| 问题 | 决定 |
|---|---|
| `ProductView` 的 `line3` 批次摘要是否顺延为 `line4`？ | 是。`line3` 让给净利参考行。这是契约变更，同步 `PROJECT.md` + 测试 |
| 「参考」二字放在哪？ | 净利行末 `(参考)`，用次级色小字 |
| 毛利率配色阈值 | 与目标毛利率比较（`< 目标 → danger`） |
| 建议售价是否向上取整？ | **是，按 0.5 元步长向上取整**（用户确认）。步长进 `APP_CONFIG.pricing.suggestPriceStep`，可配置 |
| 是否给目标毛利率加设置入口？ | 本次不加（用户选择「改成 60%」而非加设置入口）。后续可作为扩展路线 P1 |
| `business.minTargetMargin` / `maxTargetMargin` | 删除（死配置，且 `maxTargetMargin: 0.4` 与新默认值 0.6 矛盾） |

---

## 9. 已核实的代码事实（供实现者免去重复排查）

| 事实 | 位置 |
|---|---|
| `line3` / `hasLine3` 仅被 `products.wxml:36` 使用 | 可安全重编号为 `line4` / `hasLine4` |
| `calc.getSuggestPrice` 仅被 `domain.getPricingPreview` 调用 | 可安全移除 |
| `calc.isBelowBreakeven` 仅被 `domain.getPricingPreview` 调用 | 可安全移除 |
| `calc.getGrossProfit(price, materialCost)` 已存在，语义正确 | 直接复用，无需新增 |
| `business.targetMarginCap` 被 `calc.getSuggestPrice:335` 使用 | 必须保留 |
| `business.minTargetMargin` / `maxTargetMargin` 无任何引用 | 可删除 |
| `history.targetMarginLabel` 被 `logic/history.ts:313` 用于历史账本归档参数 | 文案改动自动跟随 |
| `snapshot.targetMargin` 仅参与展示性计算，不影响已归档的营收/利润 | 无需数据迁移 |
| `pages/products/products.wxss` 无「参考行」样式 | 需新增 `.product-meta-ref` |
| `domain.ts:683-687` 的局部常量 `PRICING_CONFIG` 只含 `belowBreakevenWarning` | 改造后成为死代码，整个常量删除 |
| `config.ts` 无 `pricing` 配置节（现有 17 节：business/depreciation/sale/pie/analysis/profitDistribution/cvp/costEntry/productList/history/document/store/network/logger/ui/app/share） | 需新增 `pricing` 节 |
