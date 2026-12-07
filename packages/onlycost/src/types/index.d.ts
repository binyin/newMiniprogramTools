/**
 * ============================================================================
 * 全局类型契约 —— 小微商户成本核算与定价工具
 * ============================================================================
 *
 * 核心职责
 *   定义 logic-layer 与 ui-layer 之间共享的全部数据结构、契约类型与枚举。
 *   本文件是「接口先行」原则的基石：logic-layer 的实现、ui-layer 的调用、
 *   测试的断言，三者都必须以本文件的类型为准。
 *
 * 输入
 *   无（纯类型声明文件，无运行时行为）
 *
 * 输出
 *   导出以下类型：
 *   - ID                : 统一 ID 类型
 *   - Money             : 金额数值类型（单位：元，保留两位小数）
 *   - Percent           : 百分比数值类型（单位：%，如 52.56 表示 52.56%）
 *   - Rate              : 比率类型（单位：0~1，如 0.4 表示 40%）
 *   - FixedExpense      : 固定开支明细
 *   - Material          : 直接材料明细
 *   - BatchRecipe       : 批次配方（一批投料总金额 + 产量）
 *   - PricingPlan       : 多场景价格方案
 *   - Product           : 产品（含成本与定价）
 *   - DailyRecord       : 每日归档账本条目
 *   - StoreData         : 全量店铺数据（持久化根对象）
 *   - SaleMode          : 记账模式枚举
 *   - DailyOverview     : 整店当日汇总结果
 *   - ProductStat       : 单品测算结果
 *   - StoreSnapshot     : 只读数据快照
 *
 * 使用说明
 *   本文件仅包含类型，无任何运行时导出。logic-layer 与 ui-layer 通过
 *   `import type { ... } from '../types/index'` 引用。
 *
 * @packageDocumentation
 * ============================================================================
 */

/** 统一实体 ID */
export type ID = string | number;

/** 金额（单位：元，两位小数） */
export type Money = number;

/** 百分比数值（单位：%，如 52.56 表示 52.56%） */
export type Percent = number;

/** 比率数值（单位：0~1，如 0.4 表示 40%） */
export type Rate = number;

/** 固定开支计算方式：monthly 直接录入月金额；depreciation 由设备原值与年限折算 */
export type ExpenseKind = 'monthly' | 'depreciation';

/** 固定开支明细（每月金额） */
export interface FixedExpense {
  /** 唯一 ID */
  id: ID;
  /** 项目名称，如「房租」「人工」「压面机」 */
  name: string;
  /**
   * 每月计入固定成本的金额（元）。
   * - kind = 'monthly'：用户直接录入的月金额；
   * - kind = 'depreciation'：由 originalCost ÷ years ÷ 12 派生的月折旧。
   */
  amount: Money;
  /** 计算方式；旧数据缺失时按 'monthly' 处理 */
  kind: ExpenseKind;
  /** 设备原值（元），仅 kind = 'depreciation' 使用 */
  originalCost?: Money;
  /** 折旧年限（年），仅 kind = 'depreciation' 使用 */
  years?: number;
}

/** 直接材料明细 */
export interface Material {
  /** 材料名称 */
  name: string;
  /** 金额（元）。语义由所属容器决定：批次材料为整批金额，单件材料为每件金额 */
  amount: Money;
}

/**
 * 批次配方：一次投料的总花费与产出数量
 *
 * 单件摊分 = Σmaterials.amount ÷ output（output ≤ 0 时按 0 处理，不视为错误）
 */
export interface BatchRecipe {
  /** 这批的产量（件）。≤0 表示未启用批次录入 */
  output: number;
  /** 整批材料明细（amount 为这一批的总金额，元） */
  materials: Material[];
}

/** 多场景价格方案 */
export interface PricingPlan {
  /** 方案 ID */
  id: ID;
  /** 方案名称，如「常规正价」「促销特价」「套餐价」 */
  name: string;
  /** 方案售价（元） */
  price: Money;
  /** 方案类型 */
  kind: PricingPlanKind;
}

/** 价格方案类型定义（运行时实现见 types/enums.ts） */
export type PricingPlanKind = 'regular' | 'promotion' | 'combo';

/** 产品 */
export interface Product {
  /** 唯一 ID */
  id: ID;
  /** 产品名称，如「鲜肉大包 (个)」 */
  name: string;
  /**
   * 批次配方：一批投料的总花费与产出数量。
   * 与 unitMaterials 共同构成直接材料成本，二者可同时存在。
   */
  batch: BatchRecipe;
  /**
   * 单件另加成本：每件固定都要花的钱（如包装袋 0.01 元/个）。
   * 不参与批次摊分，直接计入单件成本。
   */
  unitMaterials: Material[];
  /**
   * 损耗率（0~0.99）。直接材料成本按 ÷(1 − 损耗率) 折算；
   * 新建产品默认为 `APP_CONFIG.costEntry.defaultLossRate`（3%）。
   */
  lossRate: Rate;
  /**
   * 单品直接成本（元）＝ (批次每件摊分 + 单件另加合计) ÷ (1 − 损耗率)。
   * 这是**派生缓存**，由 calc.getDirectCost 计算并随产品保存；
   * 读取方一律用它，不要自行累加材料明细。
   */
  materialCost: Money;
  /** 常规售价（元） */
  price: Money;
  /** 当日已售数量（每次归档后清零） */
  sales: number;
  /** 多场景价格方案 */
  pricingPlans: PricingPlan[];
  /**
   * 旧版「每件材料明细」，仅用于读取未迁移的历史数据。
   * storage.normalize() 会自动迁移到 unitMaterials；新代码请勿写入。
   * @deprecated 使用 unitMaterials / batch
   */
  materials?: Material[];
}

/**
 * 历史账本中的商品快照
 *
 * 归档瞬间冻结商品的成本、售价与销量，保证历史明细不随后续改价/改配方而变化。
 */
export interface DailyProductSnapshot {
  /** 产品 ID */
  id: ID;
  /** 产品名称 */
  name: string;
  /** 批次配方（归档时的录入值，用于完整还原产品成本） */
  batch: BatchRecipe;
  /** 单件另加成本（归档时的录入值） */
  unitMaterials: Material[];
  /** 损耗率（0~0.99） */
  lossRate: Rate;
  /** 单品直接成本（元/件，归档时口径） */
  materialCost: Money;
  /** 当日售价（元/件） */
  price: Money;
  /** 当日销量（件） */
  sales: number;
  /** 多场景价格方案（归档时的录入值） */
  pricingPlans: PricingPlan[];
}

/**
 * 历史账本快照：归档当日的完整经营参数
 *
 * 用于在历史账本中还原商品成本、售价、销量与店面成本。
 * 旧版本归档记录没有该字段，读取方必须按「仅汇总」降级处理。
 */
export interface DailySnapshot {
  /** 商品快照 */
  products: DailyProductSnapshot[];
  /** 店面固定开支快照（每月金额） */
  expenses: FixedExpense[];
  /** 每月营业天数 */
  days: number;
  /** 全店每日预估总产量（固定成本分摊基数） */
  estimatedDailyOutput: number;
  /** 目标毛利率（0~1）；用于按毛利倒推建议售价 */
  targetMargin: Rate;
  /** 方案B 录入的当日总营收（单品明细模式为 0） */
  quickRevenue: Money;
}

/** 每日归档账本条目 */
export interface DailyRecord {
  /** 唯一 ID */
  id: ID;
  /** 归档日期（YYYY-MM-DD） */
  date: string;
  /** 实际营业额（元） */
  revenue: Money;
  /** 实际净利润（元） */
  netProfit: Money;
  /** 当日每日固定成本（元） */
  dailyFixed: Money;
  /** 当日实际总变动成本（元） */
  variableCost: Money;
  /** 当日保本营业额（元） */
  breakeven: Money;
  /** 记账模式 */
  mode: SaleMode;
  /** 当日总销量（件） */
  totalQty: number;
  /**
   * 文档名称：如「2026-11-10营收」「馒头店2026-11-10营收」。
   * 由归档时按「店名 + 日期 + 营收」规则生成；旧版本记录缺失该字段，
   * 读取方按规则回算或回落为空串。
   */
  docName?: string;
  /** 归档当日的完整经营快照；旧版本记录缺失该字段 */
  snapshot?: DailySnapshot;
}

/** 记账模式类型定义（运行时实现见 types/enums.ts） */
export type SaleMode = 'table' | 'total';

/** 全量店铺数据（持久化根对象） */
export interface StoreData {
  /**
   * 店铺名称（如「馒头店」）。
   * 用于文档名称生成规则：{店名}{日期}营收。缺省为空串，表示不显示店名前缀。
   */
  storeName: string;
  /** 每月固定开支明细 */
  expenses: FixedExpense[];
  /** 每月营业天数 */
  days: number;
  /** 全店每日预估总产量（固定成本分摊基数） */
  estimatedDailyOutput: number;
  /** 目标毛利率（0~1）；用于按毛利倒推建议售价 */
  targetMargin: Rate;
  /** 产品列表 */
  products: Product[];
  /** 每日归档账本，最新在前 */
  history: DailyRecord[];
  /**
   * 当前操作文档 ID：指向 history 中正在编辑的那条归档记录。
   * 为空表示当前是尚未归档的新建文档。
   */
  activeDocId?: ID;
  /**
   * 未归档的新建文档名称（用户自定义或「另存为」预填）。
   * 为空表示按「店名 + 日期 + 营收」规则自动生成。
   */
  draftDocName?: string;
}

/** 单品测算结果（静态指标，不含当日销量相关字段） */
export interface ProductStat {
  /** 产品 ID */
  id: ID;
  /** 产品名称 */
  name: string;
  /** 直接成本（元） */
  materialCost: Money;
  /** 分摊固定成本（元/件） */
  apportion: Money;
  /** 全成本（元） */
  fullCost: Money;
  /** 售价（元） */
  price: Money;
  /** 毛利（元，以直接成本计） */
  grossProfit: Money;
  /** 毛利率（%，以直接成本计） */
  grossMargin: Percent;
  /** 净利（元，以全成本计） */
  netProfit: Money;
  /** 净利率（%，以全成本计） */
  netMargin: Percent;
  /** 是否达到保本（售价 ≥ 全成本） */
  profitable: boolean;
  /** 当日销量 */
  sales: number;
}

/** 当日单品统计（静态指标 + 当日销量维度） */
export interface DailyProductStat extends ProductStat {
  /** 当日营业额（元） */
  revenue: Money;
  /** 当日直接材料成本（元，材料成本 × 销量） */
  cost: Money;
  /** 当日毛利（元，营业额 − 直接材料成本） */
  grossProfit: Money;
  /** 当日销量 */
  qty: number;
}

/** 整店当日汇总结果 */
export interface DailyOverview {
  /** 每日固定成本（元） */
  dailyFixed: Money;
  /** 单品分摊固定成本（元/件） */
  apportion: Money;
  /** 各产品测算结果 */
  products: DailyProductStat[];
  /** 单品明细模式下的营业额（元） */
  itemRevenue: Money;
  /** 实际总变动成本（元，直接材料成本合计） */
  variableCost: Money;
  /** 总销量（件） */
  totalQty: number;
  /** 实际营业额（元） */
  revenue: Money;
  /** 预估净利润（元） */
  netProfit: Money;
  /** 全店综合平均毛利率（%） */
  avgGrossMargin: Percent;
  /** 保本营业额（元） */
  breakeven: Money;
  /** 保本线展示口径：优先保本营业额，无毛利率时退化为每日固定成本 */
  breakevenLine: Money;
  /** 记账模式 */
  mode: SaleMode;
}

/** 只读数据快照（防止调用方意外篡改仓库内部状态） */
export type StoreSnapshot = Readonly<StoreData>;
