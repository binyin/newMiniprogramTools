/**
 * ============================================================================
 * 成本与利润算法引擎
 * ============================================================================
 *
 * 核心职责
 *   实现 PRD 定义的全部成本与利润公式，是全应用唯一的数值计算来源。
 *   页面层不得自行计算任何金额或比率，一律调用本模块。
 *
 * 输入
 *   - getDailyFixedCost(expenses, days)              : 固定开支、月营业天数
 *   - getApportionPerItem(dailyFixed, output)         : 每日固定成本、每日预估产量
 *   - getMaterialCost(materials, lossRate)            : 材料明细、损耗率
 *   - getBatchPerUnit(materials, output)              : 整批材料总金额、这批产量
 *   - getUnitExtraCost(unitMaterials)                 : 单件另加成本明细
 *   - getDirectCost(batch, unitMaterials)             : 批次配方、单件另加成本
 *   - getUnitMaterialBreakdown(product)               : 产品（批次 + 单件材料）
 *   - getFullCost(materialCost, apportion)            : 直接成本、分摊成本
 *   - getGrossProfit(price, materialCost)             : 售价、直接成本
 *   - getNetProfit(price, fullCost)                   : 售价、全成本
 *   - getSuggestPriceByGrossMargin(materialCost, rate) : 直接成本、目标毛利率
 *   - roundUpToStep(value, step)                       : 金额、取整步长
 *   - getSaleRevenue(price, qty)                      : 售价、销量
 *   - getAvgGrossMargin(products)                     : 产品列表
 *   - getBreakevenRevenue(dailyFixed, avgGrossMargin) : 每日固定成本、综合平均毛利率
 *   - calcProduct(product, apportion)                 : 产品、分摊成本
 *   - calcDailyOverview(params)                       : 整店当日汇总参数
 *   - getCostBreakdown(products, fixedCost)           : 产品列表、固定成本（整店或单品分摊）
 *   - getProfitDistribution(products, apportion)      : 产品列表、分摊成本（各产品利润分布）
 *
 * 输出
 *   导出上述函数。金额一律两位小数；非法入参统一归零；除零安全。
 *
 * @packageDocumentation
 * ============================================================================
 */

import { APP_CONFIG } from './config.js';
import { logger } from './logger.js';
import { ErrorCode, createAppError } from './errors.js';
import { SaleMode } from '../types/enums.js';
import type {
  BatchRecipe,
  DailyOverview,
  DailyProductStat,
  FixedExpense,
  ID,
  Material,
  Money,
  Percent,
  Product,
  ProductStat,
  Rate
} from '../types/index.js';

const log = logger.child('calc');

/**
 * 清洗数值：非法值统一归零
 * @param v 任意输入
 * @returns 合法数值
 */
export function num(v: unknown): number {
  const n = Number(v);
  return isNaN(n) || !isFinite(n) ? 0 : n;
}

/**
 * 保留两位小数并消除浮点误差
 * @param v 任意数值
 * @returns 两位小数数值
 */
export function round2(v: unknown): number {
  const scaled = num(v) * 100;
  return Math.round((scaled + Number.EPSILON)) / 100;
}

/**
 * 每日固定成本 = 月固定总开支 ÷ 月营业天数
 * @param expenses 固定开支明细
 * @param days     月营业天数，非正数时回落默认值
 * @returns 每日固定成本（元）
 */
export function getDailyFixedCost(expenses: FixedExpense[], days: number): Money {
  const list = Array.isArray(expenses) ? expenses : [];
  const d = num(days) > 0 ? num(days) : APP_CONFIG.business.days;
  const monthly = list.reduce((sum, item) => sum + num(item && item.amount), 0);
  return round2(monthly / d);
}

/**
 * 单品分摊固定成本 = 每日固定成本 ÷ 全店每日预估总产量
 * @param dailyFixed           每日固定成本（元）
 * @param estimatedDailyOutput 每日预估总产量（件），非正数时返回 0
 * @returns 分摊固定成本（元/件）
 */
export function getApportionPerItem(dailyFixed: Money, estimatedDailyOutput: number): Money {
  const qty = num(estimatedDailyOutput);
  if (qty <= 0) {
    log.warn('分摊基数为 0，分摊成本记为 0', { dailyFixed, estimatedDailyOutput });
    return 0;
  }
  return round2(num(dailyFixed) / qty);
}

/**
 * 单品直接成本（BOM）= Σ材料金额 ÷ (1 − 损耗率)
 * @param materials 材料明细（每件金额）
 * @param lossRate  损耗率（0~1），>=1 视为 0 损耗
 * @returns 直接成本（元）
 */
export function getMaterialCost(materials: Material[], lossRate: number = APP_CONFIG.business.lossRate): Money {
  const list = Array.isArray(materials) ? materials : [];
  const sum = list.reduce((s, m) => s + num(m && m.amount), 0);
  const loss = num(lossRate);
  const yieldRate = 1 - (loss >= 1 ? 0 : loss);
  if (yieldRate <= 0) {
    log.error('损耗率导致产出率为 0，直接成本记为 0', { lossRate, materials: list.length });
    return 0;
  }
  return round2(sum / yieldRate);
}

/**
 * 批次材料的每件摊分 = 一批材料合计 ÷ 这批产量
 *
 * 口径说明：
 * - output ≤ 0 表示「未启用批次录入」，返回 0（不是错误，录入中途不打断）；
 * - 不做损耗折算；损耗接入时在调用方另行处理。
 *
 * @param materials 整批材料明细（amount 为这一批的总金额）
 * @param output    这批产量（件）
 * @returns 每件摊分金额（元）
 */
export function getBatchPerUnit(materials: Material[], output: number): Money {
  const qty = num(output);
  if (qty <= 0) return 0;
  const sum = (Array.isArray(materials) ? materials : []).reduce(
    (s, m) => s + num(m && m.amount),
    0
  );
  return round2(sum / qty);
}

/**
 * 单件另加成本合计 = Σ每件固定金额（如包装袋）
 * @param unitMaterials 单件成本明细（amount 为每件金额）
 * @returns 每件另加合计（元）
 */
export function getUnitExtraCost(unitMaterials: Material[]): Money {
  const sum = (Array.isArray(unitMaterials) ? unitMaterials : []).reduce(
    (s, m) => s + num(m && m.amount),
    0
  );
  return round2(sum);
}

/** 直接材料成本明细（批次 + 单件 + 损耗） */
export interface DirectCostDetail {
  /** 整批材料合计（元） */
  batchTotal: Money;
  /** 这批产量（件，非负） */
  batchOutput: number;
  /** 每件摊分（元） */
  batchPerUnit: Money;
  /** 每件另加合计（元） */
  unitExtra: Money;
  /** 不含损耗的直接成本 = batchPerUnit + unitExtra（元） */
  baseCost: Money;
  /** 实际采用的损耗率（0~0.99） */
  lossRate: Rate;
  /** 损耗金额 = materialCost − baseCost（元） */
  lossAmount: Money;
  /** 单件直接材料成本（含损耗，元） */
  materialCost: Money;
}

/**
 * 单件直接材料成本 =（批次每件摊分 + 单件另加合计）÷（1 − 损耗率）
 *
 * 这是全应用唯一的直接成本推导入口：产品编辑器、定价预览、
 * 保存产品都必须调用它，避免各处口径漂移。
 *
 * 损耗口径：
 * - 按全部直接材料折算，包装袋等单件成本同样计入损耗基数；
 * - lossRate ≥ 1 视为 0 损耗（与 getMaterialCost 一致），避免除零；
 * - 未传 lossRate 时不折算损耗（调用方负责传入产品配置）。
 *
 * @param batch         批次配方（可为空；output ≤ 0 视为未启用）
 * @param unitMaterials 单件另加成本明细
 * @param lossRate      损耗率（0~0.99）
 * @returns 直接成本明细
 */
export function getDirectCost(
  batch: BatchRecipe | null | undefined,
  unitMaterials: Material[] | null | undefined,
  lossRate: number = 0
): DirectCostDetail {
  const recipe = batch || ({} as BatchRecipe);
  const batchMaterials = Array.isArray(recipe.materials) ? recipe.materials : [];
  const output = Math.max(0, num(recipe.output));
  const batchTotal = round2(
    batchMaterials.reduce((sum, m) => sum + num(m && m.amount), 0)
  );
  const batchPerUnit = getBatchPerUnit(batchMaterials, output);
  const unitExtra = getUnitExtraCost(Array.isArray(unitMaterials) ? unitMaterials : []);
  const baseCost = round2(batchPerUnit + unitExtra);
  const loss = num(lossRate);
  const appliedLoss = loss > 0 && loss < 1 ? loss : 0;
  const materialCost =
    appliedLoss > 0 ? round2(baseCost / (1 - appliedLoss)) : baseCost;
  return {
    batchTotal,
    batchOutput: output,
    batchPerUnit,
    unitExtra,
    baseCost,
    lossRate: appliedLoss,
    lossAmount: round2(materialCost - baseCost),
    materialCost
  };
}

/** 单件材料拆解项（成本饼图用） */
export interface UnitMaterialItem {
  /** 材料名称 */
  name: string;
  /** 该材料折算到每件的金额（元，未按总额校准） */
  amount: number;
}

/**
 * 将产品的「批次 + 单件」材料折算为每件材料拆解
 *
 * 用途：成本项 TopN 饼图需要按材料名称拆分单件成本，
 * 而批次材料的 amount 是整批金额，必须先除以产量。
 *
 * 兼容：产品没有 unitMaterials 时回落到旧版 materials（每件金额）。
 *
 * @param product 产品（只需材料相关字段）
 * @returns 每件材料拆解（金额可能含多位小数，由调用方校准）
 */
export function getUnitMaterialBreakdown(product: {
  batch?: { output?: number; materials?: Material[] } | null;
  unitMaterials?: Material[] | null;
  materials?: Material[] | null;
}): UnitMaterialItem[] {
  const src = product || {};
  const items: UnitMaterialItem[] = [];
  const batch = src.batch || {};

  if (Array.isArray(batch.materials) && num(batch.output) > 0) {
    const qty = num(batch.output);
    batch.materials.forEach((m) => {
      const amount = num(m && m.amount) / qty;
      if (amount > 0) {
        items.push({ name: String((m && m.name) || '').trim(), amount });
      }
    });
  }

  const unit = Array.isArray(src.unitMaterials)
    ? src.unitMaterials
    : Array.isArray(src.materials)
      ? src.materials
      : [];

  unit.forEach((m) => {
    const amount = num(m && m.amount);
    if (amount > 0) {
      items.push({ name: String((m && m.name) || '').trim(), amount });
    }
  });

  return items;
}

/**
 * 单品全成本 = 直接成本 + 分摊固定成本
 * @param materialCost 直接成本（元）
 * @param apportion    分摊固定成本（元/件）
 * @returns 全成本（元）
 */
export function getFullCost(materialCost: Money, apportion: Money): Money {
  return round2(num(materialCost) + num(apportion));
}

/** 毛利与毛利率计算结果 */
export interface ProfitResult {
  /** 利润额（元） */
  profit: Money;
  /** 利润率（%） */
  margin: Percent;
}

/**
 * 单品毛利（以直接成本计）
 * @param price        售价（元）
 * @param materialCost 直接成本（元）
 * @returns { profit, margin }
 */
export function getGrossProfit(price: Money, materialCost: Money): ProfitResult {
  const p = num(price);
  const cost = num(materialCost);
  const profit = round2(p - cost);
  return {
    profit,
    margin: p > 0 ? round2((profit / p) * 100) : 0
  };
}

/**
 * 单品净利（以全成本计）
 * @param price    售价（元）
 * @param fullCost 全成本（元）
 * @returns { profit, margin }
 */
export function getNetProfit(price: Money, fullCost: Money): ProfitResult {
  const p = num(price);
  const cost = num(fullCost);
  const profit = round2(p - cost);
  return {
    profit,
    margin: p > 0 ? round2((profit / p) * 100) : 0
  };
}

/**
 * 按目标毛利率倒推建议售价（未取整）
 *
 * 公式：建议售价 = 直接材料成本 ÷ (1 − 目标毛利率)
 * 只扣直接材料成本，不含固定成本分摊 —— 固定成本由全店销量共同承担。
 *
 * @param materialCost      直接材料成本（元）
 * @param targetGrossMargin 目标毛利率（0~1）
 * @returns 建议售价（元，两位小数）
 */
export function getSuggestPriceByGrossMargin(
  materialCost: Money,
  targetGrossMargin: Rate
): Money {
  const cost = num(materialCost);
  const raw = num(targetGrossMargin);
  const rate = raw >= 1 ? APP_CONFIG.business.targetMarginCap : raw < 0 ? 0 : raw;
  const denominator = 1 - rate;
  if (denominator <= 0) {
    log.error('目标毛利率导致分母为 0，建议售价记为 0', {
      targetGrossMargin,
      materialCost
    });
    return 0;
  }
  return round2(cost / denominator);
}

/**
 * 向上取整到指定步长
 *
 * 例：step = 0.5 时，2.20 → 2.50、2.51 → 3.00；已对齐的值保持不变。
 *
 * @param value 原始值
 * @param step  步长（如 0.5）；step ≤ 0 时原样返回
 * @returns 向上取整后的值（元，两位小数）
 */
export function roundUpToStep(value: Money, step: number): Money {
  const v = num(value);
  const s = num(step);
  if (v <= 0) return 0;
  if (s <= 0) return round2(v);
  return round2(Math.ceil(round2(v) / s) * s);
}

/**
 * 售卖营业额 = 销量 × 售价
 * @param price 售价（元）
 * @param qty   销量
 * @returns 营业额（元）
 */
export function getSaleRevenue(price: Money, qty: number): Money {
  const p = num(price);
  const quantity = Math.max(0, Math.round(num(qty)));
  return round2(quantity * p);
}

/**
 * 全店综合平均毛利率
 * 有销量时按实际营收加权；无销量时按产品数简单平均。
 * @param products 产品列表
 * @returns 综合平均毛利率（%，如 72.56）
 */
export function getAvgGrossMargin(products: Product[]): Percent {
  const list = Array.isArray(products) ? products : [];
  if (!list.length) return 0;

  let revenue = 0;
  let materialTotal = 0;
  let qtyTotal = 0;

  list.forEach((p) => {
    const qty = Math.max(0, Math.round(num(p && p.sales)));
    if (qty > 0) {
      revenue += qty * num(p.price);
      materialTotal += qty * num(p.materialCost);
      qtyTotal += qty;
    }
  });

  if (qtyTotal === 0) {
    const sum = list.reduce((s, p) => {
      const price = num(p && p.price);
      return s + (price > 0 ? (price - num(p.materialCost)) / price : 0);
    }, 0);
    return round2((sum / list.length) * 100);
  }

  if (revenue <= 0) return 0;
  return round2(((revenue - materialTotal) / revenue) * 100);
}

/**
 * 全店每日保本营业额 = 每日固定成本 ÷ 综合平均毛利率
 * @param dailyFixed     每日固定成本（元）
 * @param avgGrossMargin 综合平均毛利率（%）
 * @returns 保本营业额（元）
 */
export function getBreakevenRevenue(dailyFixed: Money, avgGrossMargin: Percent): Money {
  const m = num(avgGrossMargin);
  if (m <= 0) {
    log.warn('综合平均毛利率为 0，保本营业额记为 0', { dailyFixed, avgGrossMargin });
    return 0;
  }
  return round2(num(dailyFixed) / (m / 100));
}

/**
 * 计算单个产品的完整测算指标
 * @param product   产品
 * @param apportion 分摊固定成本（元/件）
 * @returns 单品测算结果
 */
export function calcProduct(product: Product, apportion: Money): ProductStat {
  const materialCost = num(product.materialCost);
  const fullCost = getFullCost(materialCost, apportion);
  const price = num(product.price);
  const gross = getGrossProfit(price, materialCost);
  const net = getNetProfit(price, fullCost);
  const sales = Math.max(0, Math.round(num(product.sales)));
  return {
    id: product.id,
    name: product.name,
    materialCost,
    apportion,
    fullCost,
    price,
    grossProfit: gross.profit,
    grossMargin: gross.margin,
    netProfit: net.profit,
    netMargin: net.margin,
    profitable: price >= fullCost,
    sales
  };
}

/** 成本项（利润分析用） */
export interface CostItem {
  /** 成本项名称（材料名或「固定成本」） */
  name: string;
  /** 当前模拟销量下的成本金额（元） */
  amount: Money;
}

/**
 * 汇总成本项：材料按名称聚合，并追加固定成本。
 *
 * 计算口径：
 * - 材料金额 = Σ(产品销量 × 材料单价)，再按产品 materialCost 校准，
 *   保证材料合计与对应范围的变动成本一致；
 * - 固定成本由调用方传入：整店分析传每日固定成本，单品分析传
 *   「单品分摊固定成本 × 销量」；
 * - 返回结果按金额降序，供页面取 TopN 与绘制饼图。
 *
 * @param products  产品列表
 * @param fixedCost 固定成本（元）
 * @returns 成本项列表（已排序、已 round2）
 */
export function getCostBreakdown(products: Product[], fixedCost: Money): CostItem[] {
  const list = Array.isArray(products) ? products : [];
  const totals = new Map<string, number>();

  const add = (name: string, amount: number): void => {
    if (!(amount > 0)) return;
    totals.set(name, (totals.get(name) || 0) + amount);
  };

  let targetMaterial = 0;

  list.forEach((p) => {
    const qty = Math.max(0, Math.round(num(p && p.sales)));
    if (qty <= 0) return;

    const expected = round2(qty * num(p && p.materialCost));
    targetMaterial = round2(targetMaterial + expected);
    if (expected <= 0) return;

    const materials = getUnitMaterialBreakdown(p);
    const rawPerUnit = materials.reduce((sum, m) => sum + num(m && m.amount), 0);
    const noLossPerUnit = round2(rawPerUnit);
    const rawLoss = num(p && p.lossRate);
    const appliedLoss = rawLoss > 0 && rawLoss < 1 ? rawLoss : 0;
    const lossPerUnit =
      appliedLoss > 0
        ? round2(noLossPerUnit / (1 - appliedLoss) - noLossPerUnit)
        : 0;
    const lossTotal = round2(qty * lossPerUnit);
    const materialExpected = round2(expected - lossTotal);
    const raw = qty * rawPerUnit;

    if (lossTotal > 0) add(APP_CONFIG.analysis.lossLabel, lossTotal);

    if (materialExpected > 0) {
      if (raw <= 0) {
        add(APP_CONFIG.analysis.fallbackMaterialLabel, materialExpected);
      } else {
        if (Math.abs(raw - materialExpected) > 0.01) {
          log.warn('材料明细合计与 materialCost 不一致，按比例校准', {
            module: 'calc.getCostBreakdown',
            productId: p.id,
            qty,
            raw: round2(raw),
            noLossPerUnit,
            lossPerUnit,
            materialCost: num(p.materialCost),
            expected
          });
        }

        const scale = materialExpected / raw;
        materials.forEach((m) => {
          const name =
            String((m && m.name) || '').trim() || APP_CONFIG.analysis.unnamedMaterialLabel;
          add(name, qty * num(m && m.amount) * scale);
        });
      }
    }
  });

  const fixed = round2(fixedCost);
  if (fixed > 0) add(APP_CONFIG.analysis.fixedCostLabel, fixed);

  const items: CostItem[] = Array.from(totals.entries())
    .map(([name, amount]) => ({ name, amount: round2(amount) }))
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  if (!items.length) return [];

  // 用最大项吸收四舍五入差额，保证饼图总成本与调用方口径严格对账
  const target = round2(targetMaterial + fixed);
  const actual = round2(items.reduce((sum, item) => sum + item.amount, 0));
  const diff = round2(target - actual);
  if (Math.abs(diff) >= 0.01) {
    items[0].amount = round2(items[0].amount + diff);
  }

  return items;
}

/** 单品利润分布项（利润饼图用） */
export interface ProfitDistributionItem {
  /** 产品 ID */
  id: ID;
  /** 产品名称 */
  name: string;
  /** 当日销量（件） */
  sales: number;
  /** 当日营业额（元） */
  revenue: Money;
  /** 当日总成本（元）＝ 直接材料成本 + 分摊固定成本 */
  totalCost: Money;
  /** 当日净利（元）＝ 营业额 − 总成本，可为负 */
  netProfit: Money;
}

/**
 * 计算各产品当日利润分布
 *
 * 计算口径：
 * - 营业额 = 销量 × 售价；
 * - 直接材料成本 = 销量 × 单品材料成本；
 * - 分摊固定成本 = 销量 × 单品分摊固定成本；
 * - 净利 = 营业额 − 直接材料成本 − 分摊固定成本。
 *
 * 仅统计销量大于 0 的产品；无销量的产品不参与利润分布。
 * 结果按净利降序排列，亏损项（净利 < 0）保留在结果中，
 * 由调用方决定是否排除出饼图。
 *
 * @param products   产品列表
 * @param apportion  单品分摊固定成本（元/件）
 * @returns 各产品利润分布列表（已排序、已 round2）
 */
export function getProfitDistribution(
  products: Product[],
  apportion: Money
): ProfitDistributionItem[] {
  const list = Array.isArray(products) ? products : [];
  const perItem = num(apportion);

  const items: ProfitDistributionItem[] = list
    .filter((p) => p && p.sales > 0)
    .map((p) => {
      const qty = Math.max(0, Math.round(num(p.sales)));
      const revenue = round2(qty * num(p.price));
      const materialCost = round2(qty * num(p.materialCost));
      const fixedCost = round2(qty * perItem);
      const totalCost = round2(materialCost + fixedCost);
      return {
        id: p.id,
        name: String(p.name || ''),
        sales: qty,
        revenue,
        totalCost,
        netProfit: round2(revenue - totalCost)
      };
    })
    .filter((item) => item.sales > 0);

  // 按净利降序；净利相同按营业额降序，保证结果稳定可复现
  items.sort((a, b) => (b.netProfit - a.netProfit) || (b.revenue - a.revenue));
  return items;
}

/** 整店当日汇总入参 */
export interface DailyOverviewParams {
  /** 产品列表 */
  products: Product[];
  /** 固定开支明细 */
  expenses: FixedExpense[];
  /** 每月营业天数 */
  days: number;
  /** 全店每日预估总产量 */
  estimatedDailyOutput: number;
  /** 记账模式 */
  mode: SaleMode | 'table' | 'total';
  /** 方案B 手动录入的总营收 */
  quickRevenue: number;
}

/**
 * 计算整店今日经营数据
 *
 * 口径裁决：
 * - 方案A（table）：营收 = Σ(销量×售价)；
 *   变动成本 = Σ(销量×直接材料成本)；净利 = 营收 − 变动成本 − 每日固定成本
 * - 方案B（total）：营收 = 手动录入总额；净利 = 营收 − 每日固定成本（大盘简化估算）
 * - 保本线展示口径：优先保本营业额，无毛利率时退化为每日固定成本
 *
 * @param params 汇总参数
 * @returns 整店当日汇总结果
 */
export function calcDailyOverview(params: DailyOverviewParams): DailyOverview {
  const {
    products = [],
    expenses = [],
    days = APP_CONFIG.business.days,
    estimatedDailyOutput = APP_CONFIG.business.estimatedDailyOutput,
    mode = SaleMode.Table,
    quickRevenue = 0
  } = params || ({} as DailyOverviewParams);

  const dailyFixed = getDailyFixedCost(expenses, days);
  const apportion = getApportionPerItem(dailyFixed, estimatedDailyOutput);

  let itemRevenue = 0;
  let variableCost = 0;
  let totalQty = 0;

  const productStats: DailyProductStat[] = list(products).map((p) => {
    const stat = calcProduct(p, apportion);
    const qty = stat.sales;
    const revenue = getSaleRevenue(stat.price, qty);
    const cost = round2(qty * stat.materialCost);
    itemRevenue = round2(itemRevenue + revenue);
    variableCost = round2(variableCost + cost);
    totalQty += qty;
    return Object.assign({}, stat, { revenue, cost, grossProfit: round2(revenue - cost), qty });
  });

  const isTotalMode = mode === SaleMode.Total;
  const revenue = isTotalMode ? round2(num(quickRevenue)) : itemRevenue;
  const netProfit = isTotalMode
    ? round2(revenue - dailyFixed)
    : round2(revenue - variableCost - dailyFixed);

  const avgGrossMargin = getAvgGrossMargin(list(products));
  const breakeven = getBreakevenRevenue(dailyFixed, avgGrossMargin);

  return {
    dailyFixed,
    apportion,
    products: productStats,
    itemRevenue,
    variableCost,
    totalQty,
    revenue,
    netProfit,
    avgGrossMargin,
    breakeven,
    breakevenLine: breakeven > 0 ? breakeven : dailyFixed,
    mode: isTotalMode ? SaleMode.Total : SaleMode.Table
  };
}

/** 安全的数组取值 */
function list<T>(v: T[] | undefined | null): T[] {
  return Array.isArray(v) ? v : [];
}

/** 断言：入参必须为有限数，否则抛 AppError */
export function assertFinite(value: unknown, field: string, context: Record<string, unknown> = {}): number {
  const n = num(value);
  if (!isFinite(Number(value))) {
    throw createAppError(ErrorCode.ValidationFailed, `字段 ${field} 不是有效数值`, { field, value, ...context });
  }
  return n;
}

/**
 * 算法引擎聚合导出，供 `import { calc } from '.../calc'` 方式调用。
 * 命名导出保留，便于按需引入单个函数。
 */
export const calc = {
  num,
  round2,
  getDailyFixedCost,
  getApportionPerItem,
  getMaterialCost,
  getBatchPerUnit,
  getUnitExtraCost,
  getDirectCost,
  getUnitMaterialBreakdown,
  getFullCost,
  getGrossProfit,
  getNetProfit,
  getSuggestPriceByGrossMargin,
  roundUpToStep,
  getSaleRevenue,
  getAvgGrossMargin,
  getBreakevenRevenue,
  calcProduct,
  calcDailyOverview,
  getCostBreakdown,
  getProfitDistribution,
  assertFinite
};

export default calc;
