/**
 * ============================================================================
 * 历史账本快照与明细还原
 * ============================================================================
 *
 * 核心职责
 *   1. 归档时把当日经营参数冻结为快照，避免后续改价/改配方/改开支污染历史；
 *   2. 把一条历史记录还原成可直接渲染的明细视图（商品成本、售价、销量、
 *      店面成本、汇总指标），旧记录没有快照时降级为「仅汇总」。
 *
 * 输入
 *   - buildSnapshot(data, quickRevenue) : 当前店铺数据、方案B 总营收
 *   - buildHistoryDetail(record)        : 一条每日归档记录
 *
 * 输出
 *   - DailySnapshot      : 写入 DailyRecord.snapshot 的持久化快照
 *   - HistoryDetailView  : 历史账本明细弹窗视图（全部文案已格式化）
 *
 * 降级规则
 *   缺少 snapshot 的旧记录不抛异常：hasSnapshot=false，商品/店面成本为空，
 *   只返回汇总指标，并由 legacyTip 说明原因。
 *
 * 依赖
 *   config（文案与默认值）、format（金额/百分比）、calc（数值清洗）
 *
 * @packageDocumentation
 */

import { APP_CONFIG } from './config.js';
import { fmt } from './format.js';
import { num, round2 } from './calc.js';
import { normalizeExpense } from './expense.js';
import { SaleMode } from '../types/enums.js';
import type {
  BatchRecipe,
  DailyProductSnapshot,
  DailyRecord,
  DailySnapshot,
  FixedExpense,
  Material,
  PricingPlan,
  StoreData
} from '../types/index.js';

/** 汇总指标配色口径 */
export type HistoryMetricTone = 'default' | 'highlight' | 'success' | 'danger';

/** 历史账本汇总指标卡 */
export interface HistoryMetricView {
  /** 指标键名（用于 wx:key） */
  key: string;
  /** 指标名称 */
  label: string;
  /** 指标值文案 */
  value: string;
  /** 配色类名 */
  tone: HistoryMetricTone;
}

/** 历史账本商品明细行 */
export interface HistoryProductRowView {
  /** 产品 ID */
  id: string;
  /** 产品名称 */
  name: string;
  /** 成本文案，如「成本 ￥0.50」 */
  costText: string;
  /** 售价文案，如「售价 ￥2.00」 */
  priceText: string;
  /** 销量文案，如「销量 7 件」 */
  qtyText: string;
  /** 营业额文案，如「营业额 ￥14.00」 */
  revenueText: string;
  /** 毛利文案，如「毛利 +￥10.50」 */
  grossText: string;
  /** 毛利配色类名 */
  grossClass: 'success' | 'danger';
}

/** 历史账本店面成本行 */
export interface HistoryExpenseRowView {
  /** 开支 ID */
  id: string;
  /** 开支名称 */
  name: string;
  /** 每月金额文案，如「￥300.00/月」 */
  amountText: string;
}

/** 历史账本归档参数行 */
export interface HistoryParamView {
  /** 参数名称 */
  label: string;
  /** 参数值文案 */
  value: string;
}

/** 历史账本明细视图 */
export interface HistoryDetailView {
  /** 记录 ID */
  id: string;
  /** 弹窗标题 */
  title: string;
  /** 归档日期 */
  date: string;
  /** 文档名称（旧记录可能为空串） */
  docName: string;
  /** 记账模式文案 */
  modeText: string;
  /** 是否包含归档快照 */
  hasSnapshot: boolean;
  /** 旧记录缺少快照时的提示；有快照时为空串 */
  legacyTip: string;
  /** 快照口径说明 */
  note: string;
  /** 汇总指标卡 */
  metrics: HistoryMetricView[];
  /** 商品明细 */
  products: HistoryProductRowView[];
  /** 商品明细标题 */
  productsTitle: string;
  /** 商品明细空文案 */
  productsEmptyText: string;
  /** 商品明细是否为空 */
  productsEmpty: boolean;
  /** 店面成本明细 */
  expenses: HistoryExpenseRowView[];
  /** 店面成本标题 */
  expensesTitle: string;
  /** 店面成本空文案 */
  expensesEmptyText: string;
  /** 店面成本是否为空 */
  expensesEmpty: boolean;
  /** 店面成本合计标签 */
  expenseTotalLabel: string;
  /** 店面成本每月合计文案 */
  expenseTotalText: string;
  /** 归档参数 */
  params: HistoryParamView[];
  /** 归档参数标题 */
  paramsTitle: string;
  /** 是否显示归档参数 */
  hasParams: boolean;
  /** 关闭按钮文案 */
  closeText: string;
}

/** 深拷贝材料明细 */
function cloneMaterials(src: Material[] | undefined): Material[] {
  return (Array.isArray(src) ? src : []).map((m) => ({
    name: String((m && m.name) || ''),
    amount: round2(num(m && m.amount))
  }));
}

/** 深拷贝批次配方 */
function cloneBatch(src: BatchRecipe | undefined): BatchRecipe {
  return {
    output: Math.max(0, num(src && src.output)),
    materials: cloneMaterials(src && src.materials)
  };
}

/** 深拷贝价格方案 */
function clonePlans(src: PricingPlan[] | undefined): PricingPlan[] {
  return (Array.isArray(src) ? src : []).map((p) => ({
    id: p.id,
    name: String((p && p.name) || ''),
    price: round2(num(p && p.price)),
    kind: p.kind
  }));
}

/** 深拷贝固定开支；设备折旧项按原值与年限重算月折旧 */
function cloneExpenses(src: FixedExpense[] | undefined): FixedExpense[] {
  return (Array.isArray(src) ? src : []).map((e) =>
    normalizeExpense(e as Partial<FixedExpense>)
  );
}

/**
 * 生成归档快照
 * @param data         当前店铺数据（调用方传入 store.get() 的深拷贝）
 * @param quickRevenue 方案B 录入的当日总营收
 * @returns 与后续改动完全隔离的每日快照
 */
export function buildSnapshot(data: StoreData, quickRevenue: number): DailySnapshot {
  const products: DailyProductSnapshot[] = (data.products || []).map((p) => ({
    id: p.id,
    name: String(p.name || ''),
    batch: cloneBatch(p.batch),
    unitMaterials: cloneMaterials(p.unitMaterials),
    lossRate: Math.max(0, num(p.lossRate)),
    materialCost: round2(num(p.materialCost)),
    price: round2(num(p.price)),
    sales: Math.max(0, Math.round(num(p.sales))),
    pricingPlans: clonePlans(p.pricingPlans)
  }));

  return {
    products,
    expenses: cloneExpenses(data.expenses),
    days: Math.max(0, num(data.days)),
    estimatedDailyOutput: Math.max(0, num(data.estimatedDailyOutput)),
    targetMargin: Math.max(0, num(data.targetMargin)),
    quickRevenue: Math.max(0, round2(num(quickRevenue)))
  };
}

/** 构建单个商品的明细行 */
function buildProductRow(product: DailyProductSnapshot): HistoryProductRowView {
  const cfg = APP_CONFIG.history;
  const qty = Math.max(0, Math.round(num(product.sales)));
  const price = num(product.price);
  const materialCost = num(product.materialCost);
  const revenue = round2(price * qty);
  const cost = round2(materialCost * qty);
  const gross = round2(revenue - cost);

  return {
    id: String(product.id),
    name: String(product.name || ''),
    costText: `${cfg.productCostLabel} ${fmt.money(materialCost)}`,
    priceText: `${cfg.productPriceLabel} ${fmt.money(price)}`,
    qtyText: `${cfg.productQtyLabel} ${qty} ${cfg.qtyUnit}`,
    revenueText: `${cfg.productRevenueLabel} ${fmt.money(revenue)}`,
    grossText: `${cfg.productGrossLabel} ${fmt.signedMoney(gross)}`,
    grossClass: gross >= 0 ? 'success' : 'danger'
  };
}

/** 构建店面成本明细行 */
function buildExpenseRow(expense: FixedExpense): HistoryExpenseRowView {
  const cfg = APP_CONFIG.history;
  return {
    id: String(expense.id),
    name: String(expense.name || ''),
    amountText: `${fmt.money(expense.amount)}${cfg.expenseSuffix}`
  };
}

/**
 * 把一条归档记录还原成明细视图
 * @param record 每日归档记录（可能来自旧版本，没有 snapshot）
 * @returns 可直接渲染的明细视图
 */
export function buildHistoryDetail(record: DailyRecord): HistoryDetailView {
  const cfg = APP_CONFIG.history;
  const snapshot = record.snapshot;
  const hasSnapshot = !!snapshot;
  const netProfit = num(record.netProfit);

  const metrics: HistoryMetricView[] = [
    {
      key: 'revenue',
      label: cfg.revenueLabel,
      value: fmt.money(record.revenue),
      tone: 'default'
    },
    {
      key: 'variableCost',
      label: cfg.variableCostLabel,
      value: fmt.money(record.variableCost),
      tone: 'default'
    },
    {
      key: 'dailyFixed',
      label: cfg.dailyFixedLabel,
      value: fmt.money(record.dailyFixed),
      tone: 'default'
    },
    {
      key: 'netProfit',
      label: cfg.netProfitLabel,
      value: fmt.signedMoney(netProfit),
      tone: netProfit >= 0 ? 'success' : 'danger'
    },
    {
      key: 'breakeven',
      label: cfg.breakevenLabel,
      value: fmt.money(record.breakeven),
      tone: 'highlight'
    },
    {
      key: 'totalQty',
      label: cfg.totalQtyLabel,
      value: `${Math.max(0, Math.round(num(record.totalQty)))} ${cfg.qtyUnit}`,
      tone: 'default'
    }
  ];

  const products: HistoryProductRowView[] = hasSnapshot
    ? (snapshot.products || []).map(buildProductRow)
    : [];
  const expenses: HistoryExpenseRowView[] = hasSnapshot
    ? (snapshot.expenses || []).map(buildExpenseRow)
    : [];
  const expenseTotal = hasSnapshot
    ? (snapshot.expenses || []).reduce((sum, e) => sum + num(e.amount), 0)
    : 0;

  const params: HistoryParamView[] = hasSnapshot
    ? [
        {
          label: cfg.daysLabel,
          value: `${Math.max(0, num(snapshot.days))} ${cfg.daysUnit}`
        },
        {
          label: cfg.outputLabel,
          value: `${Math.max(0, Math.round(num(snapshot.estimatedDailyOutput)))} ${cfg.qtyUnit}`
        },
        {
          label: cfg.targetMarginLabel,
          value: fmt.percent(num(snapshot.targetMargin) * 100)
        }
      ]
    : [];

  return {
    id: String(record.id),
    title: cfg.detailTitle,
    date: String(record.date || ''),
    docName: String(record.docName || ''),
    modeText: record.mode === SaleMode.Total ? cfg.modeTotalText : cfg.modeTableText,
    hasSnapshot,
    legacyTip: hasSnapshot ? '' : cfg.legacyTip,
    note: hasSnapshot ? cfg.snapshotNote : '',
    metrics,
    products,
    productsTitle: cfg.productsTitle,
    productsEmptyText: cfg.productsEmptyText,
    productsEmpty: products.length === 0,
    expenses,
    expensesTitle: cfg.expensesTitle,
    expensesEmptyText: cfg.expensesEmptyText,
    expensesEmpty: expenses.length === 0,
    expenseTotalLabel: cfg.expenseTotalLabel,
    expenseTotalText: `${fmt.money(expenseTotal)}${cfg.expenseSuffix}`,
    params,
    paramsTitle: cfg.paramsTitle,
    hasParams: params.length > 0,
    closeText: cfg.closeText
  };
}

/**
 * 判断记录是否带有可用快照
 * @param record 每日归档记录
 * @returns 是否可还原商品与店面成本明细
 */
export function hasSnapshot(record: DailyRecord): boolean {
  return !!record.snapshot;
}

/** 汇总导出，便于 domain 以命名空间方式引用 */
export const history = {
  buildSnapshot,
  buildHistoryDetail,
  hasSnapshot
};

export default history;
