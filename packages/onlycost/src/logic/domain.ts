/**
 * ============================================================================
 * 领域服务层 —— 页面的唯一业务入口
 * ============================================================================
 *
 * 核心职责
 *   编排算法、存储与服务端适配层，向 ui-layer 暴露粗粒度、可直接渲染的
 *   业务操作。ui-layer 只做「取数 → 渲染」，不参与任何业务计算。
 *
 * 输入
 *   全部方法返回 Promise 或同步结果，失败时抛出 AppError。
 *
 * 输出
 *   导出：
 *   - getSaleView(mode, quickRevenue, draft?) : 售卖页视图数据（可带预览草稿）
 *   - stepSales(id, delta)    : 调整某产品销量
 *   - updateProductSales(id, patch, mode?, quickRevenue?) : 落盘销量
 *   - archiveDailyRecord()    : 归档当日账单并清零销量
 *   - getProductListView()    : 产品列表视图数据（毛利 / 净利参考）
 *   - saveProduct(draft)      : 新建/更新产品
 *   - removeProduct(id)       : 删除产品
 *   - getProductDraft(id?)    : 载入编辑草稿
 *   - getDirectCostPreview(input) : 成本录入实时预览（批次 + 单件）
 *   - getPricingPreview(materialCost, price) : 毛利口径定价演算预览（含建议售价）
 *   - getProfitView()         : 店面利润页视图数据
 *   - getHistoryDetail(id)    : 历史账本明细视图（按归档快照还原）
 *   - loadHistorySimulation(id) : 按历史快照覆盖当前模拟数据
 *   - createNewDocument()     : 新建空白文档（只清销量，保留产品与固定成本）
 *   - removeHistoryRecord(id) : 删除历史归档文档
 *   - getDocumentPickerView() : 启动时的文档选择视图
 *   - getStoreNameView()     : 店名设置项视图（产品目录页顶部）
 *   - setStoreName(name)     : 保存店名（参与文档名称生成）
 *   - renameDocument(name)   : 重命名当前文档
 *   - saveDocumentAs(mode, quickRevenue) : 另存为新文档（保留当前经营数据）
 *   - getProfitDistributionView() : 各产品利润分布视图（利润饼图）
 *   - getExpenseView(open)    : 固定成本视图数据（产品目录页）
 *   - addExpense(input)       : 新增固定开支
 *   - updateExpense(id, patch) : 修改固定开支
 *   - removeExpense(id)       : 删除固定开支
 *   - getDepreciationPreview(originalCost, years) : 设备月折旧预览
 *   - addDepreciationExpense(name, originalCost, years) : 新增设备折旧
 *   - updateDepreciationExpense(id, patch) : 修改设备折旧（自动重算月折旧）
 *   - updateConfig(patch)     : 修改营业天数/预估产量/目标毛利率
 *
 * @packageDocumentation
 * ============================================================================
 */

import { APP_CONFIG } from './config.js';
import { logger } from './logger.js';
import { ErrorCode, createAppError } from './errors.js';
import { calc, num, round2 } from './calc.js';
import { monthlyDepreciation, normalizeExpense } from './expense.js';
import { assignByName } from './color.js';
import { cvp } from './cvp.js';
import type { CostItem } from './calc.js';
import { store } from './storage.js';
import { api } from './api.js';
import { fmt } from './format.js';
import { history } from './history.js';
import { documentName } from './document-name.js';
import type { HistoryDetailView } from './history.js';
import { SaleMode } from '../types/enums.js';
import type {
  DailyOverview,
  DailyProductStat,
  DailyProductSnapshot,
  DailyRecord,
  ExpenseKind,
  ID,
  Material,
  Product,
  StoreData
} from '../types/index.js';

const log = logger.child('domain');

/** 视图数据契约：售卖页 */
export interface SaleView {
  /** 记账模式 */
  mode: SaleMode;
  /** 大盘保本线文案 */
  breakeven: string;
  /** 每日固定成本文案 */
  dailyFixedText: string;
  /** 今日实际营收文案 */
  revenue: string;
  /** 今日预估净赚文案 */
  netProfit: string;
  /** 净利配色类名 */
  netProfitClass: 'positive' | 'negative';
  /** 表格行 */
  rows: SaleRow[];
  /** 方案B 输入值 */
  quickRevenue: string;
  /** 是否空数据 */
  showEmpty: boolean;
  /** 空状态文案 */
  emptyText: string;
  /** 总销量 */
  totalQty: number;
  /** 总销量文案 */
  totalQtyText: string;
  /** 销量滑块下限 */
  sliderMin: number;
  /** 销量滑块上限 */
  sliderMax: number;
  /** 销量滑块步长 */
  sliderStep: number;
  /** 当前操作文档状态文案 */
  docStatusText: string;
  /** 当前是否已有归档文档（true = 保存归档将覆盖该文档） */
  hasActiveDoc: boolean;
  /** 当前文档名称（如「2026-11-10营收」）；未归档时按规则预生成 */
  docName: string;
  /** 当前文档名称是否已被用户自定义过（true = 重命名生效，不再自动跟随日期） */
  docNameCustomized: boolean;
}

/** 成本项展示数据 */
export interface CostItemView {
  /** 成本项名称 */
  name: string;
  /** 金额文案 */
  amountText: string;
  /** 占总成本百分比（数值，如 61.66） */
  percent: number;
  /** 百分比文案 */
  percentText: string;
  /** 饼图颜色 */
  color: string;
}

/** 毛利率 / 净利率汇总视图（整店顶部与单品分析共用） */
export interface MarginSummaryView {
  /** 毛利率标签 */
  grossLabel: string;
  /** 毛利率文案 */
  grossText: string;
  /** 毛利率配色类名 */
  grossClass: 'positive' | 'negative';
  /** 净利率标签 */
  netLabel: string;
  /** 净利率文案 */
  netText: string;
  /** 净利率配色类名 */
  netClass: 'positive' | 'negative';
}

/** 售卖页利润分析视图（整店 / 单品共用） */
export interface SaleAnalysisView {
  /** 是否有可分析的数据（有销量） */
  visible: boolean;
  /** 分析标题 */
  title: string;
  /** 无数据提示 */
  emptyText: string;
  /** 毛利率 / 净利率 */
  margins: MarginSummaryView;
  /** 净利标签 */
  netProfitLabel: string;
  /** 净利文案 */
  netProfitText: string;
  /** 营收标签 */
  revenueLabel: string;
  /** 营收文案 */
  revenueText: string;
  /** 成本项明细标题 */
  costTitle: string;
  /** 总成本文案（材料 + 固定成本） */
  totalCostText: string;
  /** 成本项视图（最多 APP_CONFIG.pie.maxSlices 项，超出时最后一项为「其他」） */
  costItems: CostItemView[];
  /** 饼图中心标题 */
  centerLabel: string;
  /** 饼图中心金额文案 */
  centerValue: string;
  /** 饼图中心标题颜色 */
  centerLabelColor: string;
  /** 饼图中心金额颜色 */
  centerValueColor: string;
  /** 分析口径说明 */
  note: string;
}

/** 售卖页产品卡片 */
export interface SaleRow {
  /** 产品 ID */
  id: ID;
  /** 产品名称 */
  name: string;
  /** 全成本文案 */
  fullCostText: string;
  /** 售价文案 */
  priceText: string;
  /** 直接材料成本文案 */
  materialCostText: string;
  /** 当日销量 */
  sales: number;
  /** 单品总毛利文案（营收 − 原材料） */
  profitText: string;
  /** 单品毛利率文案（只扣原材料） */
  grossMarginText: string;
  /** 单品毛利配色类名 */
  profitClass: 'positive' | 'negative';
  /** 单品利润分析（固定成本按预估产量分摊） */
  analysis: SaleAnalysisView;
  /** 单品本量利图（假设全店只卖该单品） */
  cvp: CvpChartView;
}

/** 销量字段 */
export type SaleField = 'sales';

/** 拖动中的销量预览草稿 */
export interface SaleDraft {
  /** 产品 ID */
  id: ID;
  /** 正在调整的字段 */
  field: SaleField;
  /** 目标值 */
  value: number;
}

/** 销量落盘补丁 */
export interface SalesPatch {
  /** 当日销量 */
  sales?: number;
}

/** 产品列表视图项 */
export interface ProductView {
  /** 产品 ID */
  id: ID;
  /** 产品名称 */
  name: string;
  /** 徽标文案 */
  badgeText: string;
  /** 徽标配色类名 */
  badgeClass: 'green' | 'red';
  /** 主信息行：售价 | 真实全成本 */
  line1: string;
  /** 次信息行：毛利 + 毛利率 */
  line2: string;
  /** 第三信息行：净利 + 净利率 */
  line3: string;
  /** 批次摘要行（未启用批次时为空字符串） */
  line4: string;
  /** 是否展示批次摘要行 */
  hasLine4: boolean;
}

/** 成本录入行（输入态，金额为字符串，允许为空） */
export interface CostRowDraft {
  /** 材料名称 */
  name: string;
  /** 金额输入文本（元） */
  amount: string;
}

/** 成本录入弹窗静态文案（ui-layer 直接渲染，页面不读取配置） */
export interface CostEntryTexts {
  /** 批次区标题 */
  batchTitle: string;
  /** 批次区说明 */
  batchHint: string;
  /** 批次材料名称占位 */
  batchNamePlaceholder: string;
  /** 批次材料金额占位 */
  batchAmountPlaceholder: string;
  /** 新增批次材料按钮 */
  batchAddText: string;
  /** 批次产量标签 */
  batchOutputLabel: string;
  /** 批次产量占位 */
  batchOutputPlaceholder: string;
  /** 批次材料合计标签 */
  batchTotalLabel: string;
  /** 批次每件摊分标签 */
  batchPerUnitLabel: string;
  /** 单件区标题 */
  unitTitle: string;
  /** 单件区说明 */
  unitHint: string;
  /** 单件区展开态箭头 */
  unitToggleOpen: string;
  /** 单件区折叠态箭头 */
  unitToggleClosed: string;
  /** 单件材料名称占位 */
  unitNamePlaceholder: string;
  /** 单件材料金额占位 */
  unitAmountPlaceholder: string;
  /** 新增单件成本按钮 */
  unitAddText: string;
  /** 单件另加合计标签 */
  unitTotalLabel: string;
  /** 直接材料成本标签（含损耗） */
  directCostLabel: string;
  /** 不含损耗的材料小计标签 */
  baseCostLabel: string;
  /** 损耗率标签 */
  lossLabel: string;
  /** 损耗率单位 */
  lossUnit: string;
  /** 损耗率输入占位 */
  lossPlaceholder: string;
  /** 损耗金额标签 */
  lossAmountLabel: string;
  /** 单件毛利标签（弹窗演算区） */
  grossProfitLabel: string;
  /** 毛利率标签（弹窗演算区） */
  grossMarginLabel: string;
  /** 建议售价标签（弹窗演算区） */
  suggestPriceLabel: string;
  /** 建议售价标题（含目标毛利率） */
  suggestPriceTitle: string;
  /** 建议售价说明（含目标毛利率与取整步长） */
  suggestPriceHint: string;
  /** 建议售价行标签（含目标毛利率） */
  suggestPriceRowLabel: string;
}

/** 产品草稿（弹窗编辑态） */
export interface ProductDraft {
  /** 编辑目标 ID，空字符串表示新建 */
  editId: string;
  /** 产品名称 */
  name: string;
  /** 售价 */
  price: string;
  /** 这批产量输入文本 */
  batchOutput: string;
  /** 批次材料明细（amount 为整批总金额输入文本） */
  batchMaterials: CostRowDraft[];
  /** 单件另加成本明细（amount 为每件金额输入文本） */
  unitMaterials: CostRowDraft[];
  /** 单件区是否默认展开 */
  unitOpen: boolean;
  /** 批次区至少保留的行数 */
  minBatchRows: number;
  /** 弹窗静态文案 */
  texts: CostEntryTexts;
  /** 直接材料成本文案 */
  materialCostText: string;
  /** 批次材料合计文案 */
  batchTotalText: string;
  /** 批次每件摊分文案 */
  batchPerUnitText: string;
  /** 单件另加合计文案 */
  unitTotalText: string;
  /** 损耗率百分数输入文本（如 `3`） */
  lossRate: string;
}

/** 直接成本录入预览 */
export interface DirectCostPreview {
  /** 批次材料合计文案 */
  batchTotalText: string;
  /** 批次每件摊分文案 */
  batchPerUnitText: string;
  /** 单件另加合计文案 */
  unitTotalText: string;
  /** 单件区折叠摘要文案 */
  unitSummaryText: string;
  /** 直接材料成本文案 */
  materialCostText: string;
  /** 直接材料成本数值（元，供定价预览使用） */
  materialCost: number;
  /** 不含损耗的直接成本文案 */
  baseCostText: string;
  /** 损耗金额文案 */
  lossAmountText: string;
  /** 损耗率展示文案（如 `3%`） */
  lossRateText: string;
  /** 是否已启用批次（产量 > 0 且批次材料合计 > 0） */
  batchActive: boolean;
}

/** 定价演算预览（毛利口径） */
export interface PricingPreview {
  /** 单件毛利文案 */
  grossProfit: string;
  /** 毛利率文案 */
  grossMargin: string;
  /** 毛利率配色类名 */
  grossMarginClass: 'highlight' | 'danger';
  /** 建议售价文案（按目标毛利率倒推并向上取整） */
  suggest: string;
  /** 目标毛利率展示文案，如「60%」 */
  targetGrossMarginText: string;
}

/** 固定开支视图项 */
export interface ExpenseView {
  /** 开支 ID */
  id: ID;
  /** 项目名称 */
  name: string;
  /** 计算方式 */
  kind: ExpenseKind;
  /** 是否设备折旧项（供 WXML 简写判断） */
  isDepreciation: boolean;
  /** 月金额（输入态字符串）；折旧项为派生值 */
  amount: string;
  /** 设备原值（输入态字符串，仅折旧项） */
  originalCost: string;
  /** 使用年限（输入态字符串，仅折旧项） */
  years: string;
  /** 月金额展示文案，如「￥16.66」 */
  monthlyAmountText: string;
}

/** 设备折旧实时预览 */
export interface DepreciationPreview {
  /** 月折旧文案，如「￥16.66」 */
  monthlyText: string;
  /** 原值与年限是否足以生成正的月折旧 */
  valid: boolean;
}

/** 固定成本视图数据（产品目录页） */
export interface FixedCostView {
  /** 折叠面板是否展开 */
  accordionOpen: boolean;
  /** 折叠箭头文案 */
  accordionArrow: string;
  /** 固定开支列表 */
  expenses: ExpenseView[];
  /** 新增开支名称输入 */
  newExpName: string;
  /** 新增开支金额输入 */
  newExpAmount: string;
  /** 每月营业天数输入 */
  days: string;
  /** 每日预估产量输入 */
  estimatedDailyOutput: string;
  /** 每日固定总开支文案 */
  dailyFixedText: string;
  /** 每月固定总开支文案 */
  monthlyFixedText: string;
}

/** 利润页视图数据 */
export interface ProfitView {
  /** 历史账本 */
  history: HistoryView[];
  /** 历史账本是否为空 */
  historyEmpty: boolean;
  /** 长按删除提示文案 */
  longPressHint: string;
  /** 整店毛利率 / 净利率 */
  margins: MarginSummaryView;
  /** 各产品利润分布 */
  distribution: ProfitDistributionView;
  /** 整店成本分布（成本构成饼图与利润率） */
  analysis: SaleAnalysisView;
  /** 整店本量利图 */
  cvp: CvpChartView;
}

/** 历史账本视图项 */
export interface HistoryView {
  /** 记录 ID */
  id: ID;
  /** 日期文案 */
  date: string;
  /** 文档名称（如「馒头店2026-11-10营收」） */
  docName: string;
  /** 营收文案 */
  revenue: string;
  /** 净利文案 */
  profit: string;
  /** 净利配色类名 */
  profitClass: 'success' | 'danger';
  /** 是否保存了可还原的商品与店面成本快照 */
  hasSnapshot: boolean;
  /** 点击主区域的操作提示（加载模拟 / 仅汇总） */
  loadHint: string;
  /** 列表项操作提示（查看明细 / 仅汇总） */
  detailHint: string;
}

/** 归档结果 */
export interface ArchiveResult {
  /** 归档后的记录 */
  record: DailyRecord;
  /** 是否覆盖了已有文档（true = 覆盖当前编辑中的文档，false = 按日期新建） */
  overwritten: boolean;
}

/** 文档选择列表项 */
export interface DocumentPickerItem {
  /** 归档记录 ID */
  id: ID;
  /** 归档日期 */
  date: string;
  /** 文档名称（如「馒头店2026-11-10营收」） */
  docName: string;
  /** 营收文案 */
  revenue: string;
  /** 净利文案 */
  profit: string;
  /** 净利配色类名 */
  profitClass: string;
  /** 是否为当前操作文档 */
  active: boolean;
  /** 是否含可还原快照 */
  hasSnapshot: boolean;
}

/** 店名设置项视图（产品目录页顶部） */
export interface StoreNameView {
  /** 店名输入文本 */
  storeName: string;
  /** 设置项标题 */
  label: string;
  /** 输入框占位文案 */
  placeholder: string;
  /** 设置项说明 */
  hint: string;
}

/** 启动时的文档选择视图 */
export interface DocumentPickerView {  /** 弹层标题 */
  title: string;
  /** 弹层副标题 */
  subtitle: string;
  /** 可载入的文档列表 */
  documents: DocumentPickerItem[];
  /** 没有归档时的空文案 */
  emptyText: string;
  /** 新建空白文档按钮文案 */
  createText: string;
  /** 单条文档的载入按钮文案 */
  loadText: string;
}

/** 历史模拟加载结果 */
export interface HistorySimulationLoadResult {
  /** 历史记录 ID */
  id: ID;
  /** 归档日期 */
  date: string;
  /** 按快照完整恢复的产品数 */
  restoredCount: number;
  /** 当前目录缺失、按快照重建的产品数 */
  createdCount: number;
  /** 保留但销量清零的现有产品数 */
  zeroedCount: number;
  /** 恢复的固定开支条数 */
  expenseCount: number;
}

/** 利润分布饼图项 */
export interface ProfitSliceView {
  /** 唯一键（用于 WXML wx:key） */
  key: string;
  /** 分区名称（产品名） */
  name: string;
  /** 净利文案 */
  amountText: string;
  /** 占总利润百分比（数值，如 42.31） */
  percent: number;
  /** 百分比文案 */
  percentText: string;
  /** 饼图颜色 */
  color: string;
}

/** 亏损产品视图项 */
export interface ProfitLossView {
  /** 产品 ID */
  id: ID;
  /** 产品名称 */
  name: string;
  /** 净利文案 */
  profitText: string;
  /** 销量文案 */
  qtyText: string;
}

/** 各产品利润分布视图 */
export interface ProfitDistributionView {
  /** 是否有可展示的饼图 */
  visible: boolean;
  /** 卡片标题 */
  title: string;
  /** 饼图分区标题 */
  sectionTitle: string;
  /** 无数据提示 */
  emptyText: string;
  /** 空态引导按钮文案 */
  emptyActionText: string;
  /** 空态引导按钮跳转路径 */
  emptyActionUrl: string;
  /** 饼图扇区 */
  slices: ProfitSliceView[];
  /** 盈利产品总净利文案 */
  totalProfitText: string;
  /** 饼图中心标题 */
  centerLabel: string;
  /** 饼图中心金额文案 */
  centerValue: string;
  /** 饼图中心标题颜色 */
  centerLabelColor: string;
  /** 饼图中心金额颜色 */
  centerValueColor: string;
  /** 亏损分区标题 */
  lossTitle: string;
  /** 亏损产品列表 */
  losses: ProfitLossView[];
  /** 亏损列表是否为空 */
  lossEmpty: boolean;
  /** 亏损为空时的提示文案 */
  lossEmptyText: string;
  /** 口径说明 */
  note: string;
}

/** 本量利图的图例项 */
export interface CvpLegendView {
  /** 图例文案 */
  label: string;
  /** 图例颜色 */
  color: string;
}

/** 本量利图的指标项 */
export interface CvpMetricView {
  /** 指标名称 */
  label: string;
  /** 指标值文案 */
  value: string;
  /** 是否为强调（负值 / 关键项） */
  emphasis: boolean;
}

/** 本量利图视图 */
export interface CvpChartView {
  /** 是否有可绘制的图表 */
  visible: boolean;
  /** 卡片标题 */
  title: string;
  /** 分区标题 */
  sectionTitle: string;
  /** 无数据提示 */
  emptyText: string;
  /** 空态引导按钮文案 */
  emptyActionText: string;
  /** 空态引导按钮跳转路径 */
  emptyActionUrl: string;
  /** 图例 */
  legends: CvpLegendView[];
  /** 关键指标 */
  metrics: CvpMetricView[];
  /** 是否存在保本点 */
  hasBreakeven: boolean;
  /** 保本销量文案（件/日） */
  breakevenQtyText: string;
  /** 保本营收文案 */
  breakevenRevenueText: string;
  /** 保本点纵坐标文案 */
  breakevenPointText: string;
  /** 无保本点时的提示 */
  noBreakevenText: string;
  /** 当前销量文案 */
  currentQtyText: string;
  /** 横轴最大值（件/日），供绘制使用 */
  maxQty: number;
  /** 纵轴最大值（元），供绘制使用 */
  maxAmount: number;
  /** 加权平均单价（元/件），供绘制使用 */
  unitPrice: number;
  /** 加权平均单位变动成本（元/件），供绘制使用 */
  unitVariableCost: number;
  /** 每日固定成本（元），供绘制使用 */
  dailyFixedCost: number;
  /** 当前总销量（件/日），供绘制使用 */
  currentQty: number;
  /** 当前营业额（元），供绘制使用 */
  currentRevenue: number;
  /** 当前净利（元），供绘制使用 */
  currentProfit: number;
  /** 保本销量（件/日），供绘制使用 */
  breakevenQty: number;
  /** 保本营业额（元），供绘制使用 */
  breakevenRevenue: number;
  /** 口径说明 */
  note: string;
}

/**
 * 计算当前分摊固定成本
 * @param data 店铺数据
 * @returns 单品分摊固定成本（元/件）
 */
function resolveApportion(data: StoreData): number {
  const dailyFixed = calc.getDailyFixedCost(data.expenses, data.days);
  return calc.getApportionPerItem(dailyFixed, data.estimatedDailyOutput);
}

/**
 * 归一化销量：非法/负数夹紧为 0，并记录诊断日志
 * @param value 原始值
 * @param field 字段名
 * @param id    产品 ID
 * @returns 非负整数销量
 */
function normalizeQty(value: unknown, field: SaleField, id: ID): number {
  const raw = Number(value);
  if (!isFinite(raw) || raw < 0) {
    log.warn('销量入参非法，已夹紧为 0', { module: 'domain.normalizeQty', id, field, value });
  }
  return Math.max(0, Math.round(num(value)));
}

/**
 * 将单个销量字段写入产品
 * @param product 产品
 * @param field   字段
 * @param value   目标值
 * @param id      产品 ID（日志上下文）
 */
function applySalesField(product: Product, field: SaleField, value: unknown, id: ID): void {
  if (field === 'sales') {
    product.sales = normalizeQty(value, field, id);
    return;
  }
  throw createAppError(ErrorCode.ValidationFailed, '未知销量字段', { id, field });
}

/**
 * 将销量补丁写入产品
 * @param product 产品
 * @param patch   销量补丁
 * @param id      产品 ID（日志上下文）
 */
function applySalesPatch(product: Product, patch: SalesPatch, id: ID): void {
  const safe = patch || ({} as SalesPatch);
  if (safe.sales !== undefined) applySalesField(product, 'sales', safe.sales, id);
}

/** 利润分析视图组装参数 */
interface AnalysisComposeParams {
  /** 分析标题 */
  title: string;
  /** 无数据提示 */
  emptyText: string;
  /** 分析口径说明 */
  note: string;
  /** 是否有可分析的数据 */
  visible: boolean;
  /** 营收（元） */
  revenue: number;
  /** 毛利（营收 − 直接材料成本） */
  grossProfit: number;
  /** 净利（元） */
  netProfit: number;
  /** 总成本（元） */
  totalCost: number;
  /** 已排序的成本项 */
  costItems: CostItem[];
}

/**
 * 组装毛利率 / 净利率视图
 * 毛利率 = 毛利 ÷ 营收；净利率 = 净利 ÷ 营收；营收为 0 时均记 0。
 * @param revenue     营收（元）
 * @param grossProfit 毛利（元）
 * @param netProfit   净利（元）
 * @returns 可直接渲染的利润率视图
 */
function buildMarginSummary(
  revenue: number,
  grossProfit: number,
  netProfit: number
): MarginSummaryView {
  const cfg = APP_CONFIG.analysis;
  const safeRevenue = num(revenue);
  const grossMargin = safeRevenue > 0 ? round2((num(grossProfit) / safeRevenue) * 100) : 0;
  const netMargin = safeRevenue > 0 ? round2((num(netProfit) / safeRevenue) * 100) : 0;

  return {
    grossLabel: cfg.grossMarginLabel,
    grossText: fmt.percent(grossMargin),
    grossClass: num(grossProfit) >= 0 ? 'positive' : 'negative',
    netLabel: cfg.netMarginLabel,
    netText: fmt.percent(netMargin),
    netClass: num(netProfit) >= 0 ? 'positive' : 'negative'
  };
}

/**
 * 按饼图上限拆分项目
 *
 * 项目数不超过上限时全部单独展示；超过上限时保留前 N−1 项，
 * 剩余项目合并为「其他」，保证最终扇区数不超过上限。
 *
 * @param items     已排序的项目列表
 * @param maxSlices 单张饼图最多展示的分区数（含「其他」）
 * @returns visible 单独展示的项目；rest 需要合并为「其他」的项目
 */
function splitPieItems<T>(items: T[], maxSlices: number): { visible: T[]; rest: T[] } {
  const max = Math.max(1, Math.floor(num(maxSlices)));
  if (items.length <= max) {
    return { visible: items, rest: [] };
  }
  return {
    visible: items.slice(0, max - 1),
    rest: items.slice(max - 1)
  };
}

/**
 * 将整店 / 单品的分析数据组装为统一视图
 * @param params 分析参数
 * @returns 可直接渲染的分析视图
 */
function composeAnalysisView(params: AnalysisComposeParams): SaleAnalysisView {
  const cfg = APP_CONFIG.analysis;
  const pieCfg = APP_CONFIG.pie;
  const split = splitPieItems(params.costItems, pieCfg.maxSlices);
  const visibleNames = split.visible.map((item) => item.name);
  if (split.rest.length) {
    visibleNames.push(pieCfg.otherLabel);
  }
  // 同图内一次性分配颜色：跨图同名同色，图内互不相同
  const colors = assignCostItemColors(visibleNames);
  const items: CostItemView[] = split.visible.map((item) =>
    toCostItemView(item, params.totalCost, colors)
  );
  if (split.rest.length) {
    const restAmount = round2(split.rest.reduce((sum, item) => sum + item.amount, 0));
    items.push(
      toCostItemView({ name: pieCfg.otherLabel, amount: restAmount }, params.totalCost, colors)
    );
  }
  const visible = params.visible && items.length > 0;

  return {
    visible,
    title: params.title,
    emptyText: params.emptyText,
    margins: buildMarginSummary(params.revenue, params.grossProfit, params.netProfit),
    netProfitLabel: cfg.netProfitLabel,
    netProfitText: fmt.signedMoney(params.netProfit),
    revenueLabel: cfg.revenueLabel,
    revenueText: fmt.money(params.revenue),
    costTitle: cfg.costTitle,
    totalCostText: fmt.money(params.totalCost),
    costItems: visible ? items : [],
    centerLabel: cfg.chartCenterLabel,
    centerValue: fmt.money(params.totalCost),
    centerLabelColor: cfg.chartCenterLabelColor,
    centerValueColor: cfg.chartCenterValueColor,
    note: params.note
  };
}

/**
 * 构建整店利润分析视图
 * @param overview 整店当日汇总
 * @param products 原始产品列表（含材料明细）
 * @returns 可直接渲染的分析视图
 */
function buildAnalysisView(overview: DailyOverview, products: Product[]): SaleAnalysisView {
  const cfg = APP_CONFIG.analysis;
  const totalCost = round2(overview.variableCost + overview.dailyFixed);
  const visible = overview.mode === SaleMode.Table && overview.totalQty > 0;
  let items: CostItem[] = [];

  if (visible) {
    try {
      items = calc.getCostBreakdown(products, overview.dailyFixed);
    } catch (e) {
      log.errorFrom(e, {
        module: 'domain.buildAnalysisView',
        totalQty: overview.totalQty,
        totalCost,
        productCount: products.length
      });
    }
  }

  return composeAnalysisView({
    title: cfg.title,
    emptyText: cfg.emptyText,
    note: cfg.note,
    visible,
    revenue: overview.revenue,
    grossProfit: round2(overview.revenue - overview.variableCost),
    netProfit: overview.netProfit,
    totalCost,
    costItems: items
  });
}

/**
 * 构建单品利润分析视图
 *
 * 固定成本口径：单品分摊固定成本（元/件）× 该单品销量。
 *
 * @param stat    单品当日统计
 * @param product 原始产品（含材料明细）
 * @returns 可直接渲染的分析视图
 */
function buildProductAnalysisView(stat: DailyProductStat, product: Product): SaleAnalysisView {
  const cfg = APP_CONFIG.analysis;
  const qty = Math.max(0, Math.round(num(stat.sales)));
  const fixedCost = round2(qty * num(stat.apportion));
  const totalCost = round2(num(stat.cost) + fixedCost);
  const netProfit = round2(num(stat.revenue) - totalCost);
  const visible = qty > 0;
  let items: CostItem[] = [];

  if (visible) {
    try {
      const target = Object.assign({}, product, { sales: qty });
      items = calc.getCostBreakdown([target], fixedCost);
    } catch (e) {
      log.errorFrom(e, {
        module: 'domain.buildProductAnalysisView',
        productId: stat.id,
        qty,
        fixedCost,
        totalCost
      });
    }
  }

  return composeAnalysisView({
    title: cfg.productTitle,
    emptyText: cfg.productEmptyText,
    note: cfg.productNote,
    visible,
    revenue: stat.revenue,
    grossProfit: round2(num(stat.revenue) - num(stat.cost)),
    netProfit,
    totalCost,
    costItems: items
  });
}

/**
 * 为同一张成本饼图分配颜色
 *
 * 规则：跨图同名同色 + 图内互不相同。
 * 详见 logic/color.ts 的 assignByName。
 *
 * @param names 该图内全部成本项名称
 * @returns 名称 → 颜色
 */
function assignCostItemColors(names: string[]): Record<string, string> {
  const cfg = APP_CONFIG.analysis;
  const pieCfg = APP_CONFIG.pie;
  const assignment = assignByName(names, {
    palette: cfg.chartColors,
    fixedColors: {
      ...(cfg.fixedCostColors as Record<string, string>),
      [pieCfg.otherLabel]: pieCfg.otherColor
    },
    minDistance: cfg.chartMinColorDistance
  });
  return assignment.colors;
}

/**
 * 将成本项转换为视图项
 * @param item      成本项
 * @param totalCost 总成本
 * @param colors    本图已分配的颜色（名称 → 颜色）
 * @returns 成本项视图
 */
function toCostItemView(
  item: { name: string; amount: number },
  totalCost: number,
  colors: Record<string, string>
): CostItemView {
  const percent = totalCost > 0 ? round2((item.amount / totalCost) * 100) : 0;
  return {
    name: item.name,
    amountText: fmt.money(item.amount),
    percent,
    percentText: fmt.percent(percent),
    color: colors[item.name] || ''
  };
}

/**
 * 读取售卖页视图数据
 * @param mode         记账模式
 * @param quickRevenue 方案B 已录入总额
 * @param draft        可选：拖动中的预览草稿（不落盘）
 * @returns 售卖页视图数据
 */
export function getSaleView(mode: SaleMode, quickRevenue: number, draft?: SaleDraft): SaleView {
  const data = store.get();

  if (draft) {
    const target = data.products.find((p) => String(p.id) === String(draft.id));
    if (!target) {
      throw createAppError(ErrorCode.NotFound, '产品不存在', { id: draft.id, module: 'domain.getSaleView.draft' });
    }
    applySalesField(target, draft.field, draft.value, draft.id);
  }

  const overview = calc.calcDailyOverview({
    products: data.products,
    expenses: data.expenses,
    days: data.days,
    estimatedDailyOutput: data.estimatedDailyOutput,
    mode,
    quickRevenue
  });

  const cfg = APP_CONFIG.analysis;
  const activeDoc = findActiveDocument(data);
  const productById = new Map<string, Product>();
  data.products.forEach((p) => productById.set(String(p.id), p));

  const rows: SaleRow[] = overview.products.map((p) => {
    const profit = round2(p.revenue - p.cost);
    const source = productById.get(String(p.id));
    let analysis: SaleAnalysisView;
    let productCvp: CvpChartView;

    if (source) {
      analysis = buildProductAnalysisView(p, source);
      try {
        productCvp = getProductCvpChartView(p.id);
      } catch (e) {
        log.errorFrom(e, {
          module: 'domain.getSaleView',
          productId: p.id,
          productName: p.name
        });
        productCvp = buildCvpChartView({
          products: [],
          dailyFixedCost: 0,
          currentRevenue: 0,
          currentProfit: 0,
          title: APP_CONFIG.cvp.productSectionTitle,
          sectionTitle: String(p.name || ''),
          note: cfg.productNote
        });
      }
    } else {
      log.error('单品分析缺少产品源数据，已降级为空分析', {
        module: 'domain.getSaleView',
        productId: p.id,
        productName: p.name
      });
      analysis = composeAnalysisView({
        title: cfg.productTitle,
        emptyText: cfg.productEmptyText,
        note: cfg.productNote,
        visible: false,
        revenue: p.revenue,
        grossProfit: 0,
        netProfit: 0,
        totalCost: 0,
        costItems: []
      });
      productCvp = buildCvpChartView({
        products: [],
        dailyFixedCost: 0,
        currentRevenue: 0,
        currentProfit: 0,
        title: APP_CONFIG.cvp.productSectionTitle,
        sectionTitle: String(p.name || ''),
        note: cfg.productNote
      });
    }

    return {
      id: p.id,
      name: p.name,
      fullCostText: `全成本:${fmt.money(p.fullCost)}`,
      priceText: fmt.money(p.price),
      materialCostText: fmt.money(p.materialCost),
      sales: p.sales,
      profitText: fmt.money(profit),
      grossMarginText: `${cfg.grossMarginLabel} ${fmt.percent(p.grossMargin)}`,
      profitClass: profit >= 0 ? 'positive' : 'negative',
      analysis,
      cvp: productCvp
    };
  });

  return {
    mode,
    breakeven: fmt.money(overview.breakevenLine),
    dailyFixedText: fmt.money(overview.dailyFixed),
    revenue: fmt.money(overview.revenue),
    netProfit: fmt.money(overview.netProfit),
    netProfitClass: overview.netProfit >= 0 ? 'positive' : 'negative',
    rows,
    quickRevenue: quickRevenue ? fmt.plain(quickRevenue) : '',
    showEmpty: rows.length === 0,
    emptyText: APP_CONFIG.ui.saleEmptyText,
    totalQty: overview.totalQty,
    totalQtyText: String(overview.totalQty),
    sliderMin: APP_CONFIG.sale.sliderMin,
    sliderMax: APP_CONFIG.sale.sliderMax,
    sliderStep: APP_CONFIG.sale.sliderStep,
    docStatusText: activeDoc
      ? APP_CONFIG.document.activeTemplate.replace('{date}', activeDoc.date)
      : APP_CONFIG.document.draftText,
    hasActiveDoc: !!activeDoc,
    docName: resolveCurrentDocName(data, activeDoc),
    docNameCustomized: !!activeDoc ? !!activeDoc.docName : !!data.draftDocName
  };
}

/**
 * 解析当前操作文档的展示名称
 *
 * 规则：
 * - 已归档文档：优先取归档时保存的 docName；旧记录缺该字段时按规则回算；
 * - 未归档的新建文档：优先取用户自定义的 draftDocName；
 *   否则按「店名 + 当天日期 + 营收」自动生成。
 *
 * @param data     当前店铺数据
 * @param activeDoc 当前归档记录（可能为空）
 * @returns 文档名称
 */
function resolveCurrentDocName(data: StoreData, activeDoc: DailyRecord | null): string {
  if (activeDoc) {
    return documentName.resolveDocName(activeDoc, data.storeName);
  }
  const draft = String(data.draftDocName || '').trim();
  if (draft) return draft;
  return documentName.buildDocName(fmt.date(), data.storeName);
}

/**
 * 解析归档时写入记录的文档名称
 *
 * 规则：
 * - 覆盖已有文档：保留该文档已有的名称（用户重命名过就不被自动规则覆盖）；
 *   旧记录没有名称时按规则回算。
 * - 新建归档：优先用未归档文档的自定义名称（重命名 / 另存为预填），
 *   否则按「店名 + 日期 + 营收」生成。
 *
 * @param data  当前店铺数据
 * @param target 目标归档记录（覆盖时非空）
 * @param today  当天日期
 * @returns 归档文档名称
 */
function resolveArchiveDocName(
  data: StoreData,
  target: DailyRecord | null,
  today: string
): string {
  if (target) {
    const existing = String(target.docName || '').trim();
    if (existing) return existing;
    return documentName.buildDocName(target.date || today, data.storeName);
  }
  const draft = String(data.draftDocName || '').trim();
  if (draft) return draft;
  return documentName.buildDocName(today, data.storeName);
}

/**
 * 调整某产品当日销量
 * @param id    产品 ID
 * @param delta 增减数量（可为负），下限为 0
 * @returns 更新后的售卖页视图数据
 */
export function stepSales(id: ID, delta: number): SaleView {
  const step = num(delta);
  if (step === 0) {
    log.warn('销量步进为 0，已忽略', { id, delta });
  }
  try {
    store.update((data) => {
      const product = data.products.find((p) => String(p.id) === String(id));
      if (!product) {
        throw createAppError(ErrorCode.NotFound, '产品不存在', { id });
      }
      product.sales = Math.max(0, num(product.sales) + step);
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.stepSales', id, delta });
    throw e;
  }
  return getSaleView(SaleMode.Table, 0);
}

/**
 * 落盘产品的销量
 * @param id           产品 ID
 * @param patch        待更新字段
 * @param mode         返回视图使用的记账模式
 * @param quickRevenue 方案B 已录入总额
 * @returns 更新后的售卖页视图数据
 */
export function updateProductSales(
  id: ID,
  patch: SalesPatch,
  mode: SaleMode = SaleMode.Table,
  quickRevenue = 0
): SaleView {
  try {
    store.update((data) => {
      const product = data.products.find((p) => String(p.id) === String(id));
      if (!product) {
        throw createAppError(ErrorCode.NotFound, '产品不存在', { id });
      }
      applySalesPatch(product, patch, id);
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.updateProductSales', id, patch, mode });
    throw e;
  }
  return getSaleView(mode, quickRevenue);
}

/**
 * 归档当日账单：写入历史账本、清零所有产品销量
 * @param mode         记账模式
 * @param quickRevenue 方案B 录入总额
 * @returns 归档后的记录
 */
export function archiveDailyRecord(mode: SaleMode, quickRevenue: number): ArchiveResult {
  const data = store.get();
  const overview = calc.calcDailyOverview({
    products: data.products,
    expenses: data.expenses,
    days: data.days,
    estimatedDailyOutput: data.estimatedDailyOutput,
    mode,
    quickRevenue
  });

  const today = fmt.date();
  // 当前正在编辑的文档：保存归档时覆盖它，保留原 ID、日期与历史账本中的位置
  const active = findActiveDocument(data);
  // 同日已存在的归档记录：即使当前没有编辑中的文档，也按日期覆盖同一条记录
  const sameDay = (data.history || []).find((h) => h.date === today);
  const target = active || sameDay || null;

  const record: DailyRecord = {
    id: target ? target.id : fmt.uid(),
    date: target ? target.date : today,
    docName: resolveArchiveDocName(data, target, today),
    revenue: round2(overview.revenue),
    netProfit: round2(overview.netProfit),
    dailyFixed: round2(overview.dailyFixed),
    variableCost: round2(overview.variableCost),
    breakeven: round2(overview.breakevenLine),
    mode: overview.mode,
    totalQty: overview.totalQty,
    // 冻结归档瞬间的商品成本/售价/销量与店面成本，供历史账本还原明细
    snapshot: history.buildSnapshot(data, quickRevenue)
  };

  const overwritten = !!target;

  try {
    store.update((d) => {
      if (overwritten) {
        // 原地覆盖：保持原记录在历史账本中的位置不变
        const index = d.history.findIndex((h) => String(h.id) === String(record.id));
        if (index >= 0) {
          d.history[index] = record;
        } else {
          d.history.unshift(record);
        }
      } else {
        d.history.unshift(record);
      }
      // 当前操作文档指向刚保存的这条记录
      d.activeDocId = record.id;
      // 名称已固化到归档记录上，清空未归档文档的临时名称
      d.draftDocName = undefined;
      return d;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.archiveDailyRecord', overwritten, recordId: record.id });
    throw e;
  }

  api.uploadDailyRecord(record).catch((e) => {
    log.errorFrom(e, { module: 'domain.archiveDailyRecord.upload', recordId: record.id });
  });

  return { record, overwritten };
}

/**
 * 查找当前正在编辑的归档文档
 *
 * activeDocId 指向 history 中的一条记录；为空或指向的记录已不存在时视为没有文档。
 *
 * @param data 当前店铺数据
 * @returns 当前归档记录或空值
 */
function findActiveDocument(data: StoreData): DailyRecord | null {
  if (data.activeDocId === undefined || data.activeDocId === null) return null;
  const id = String(data.activeDocId);
  const found = (data.history || []).find((h) => String(h.id) === id);
  return found || null;
}

/**
 * 占位符模板替换（仅支持 {key} 形式）
 * @param template 模板文本
 * @param vars     占位符取值表
 * @returns 替换后的文本
 */
function applyTemplate(template: string, vars: Record<string, string>): string {
  return String(template).replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match
  );
}

/**
 * 产品材料的读取兜底：优先 unitMaterials，其次旧版 materials
 * @param product 产品
 * @returns 每件金额口径的材料明细
 */
function readUnitMaterials(product: Product): Material[] {
  if (Array.isArray(product.unitMaterials)) return product.unitMaterials;
  return Array.isArray(product.materials) ? product.materials : [];
}

/**
 * 产品批次配方的读取兜底（旧数据没有 batch 字段）
 * @param product 产品
 * @returns 批次配方
 */
function readBatch(product: Product): { output: number; materials: Material[] } {
  const batch = product.batch;
  if (!batch) return { output: 0, materials: [] };
  return {
    output: Math.max(0, num(batch.output)),
    materials: Array.isArray(batch.materials) ? batch.materials : []
  };
}

/**
 * 草稿行：把数值材料转成输入态（金额为 0 时留空，便于直接输入）
 * @param materials 数值材料明细
 * @returns 输入态行
 */
function toCostRowDrafts(materials: Material[]): CostRowDraft[] {
  return (Array.isArray(materials) ? materials : []).map((m) => ({
    name: String((m && m.name) || ''),
    amount: num(m && m.amount) > 0 ? fmt.plain(m.amount) : ''
  }));
}

/**
 * 保存前清洗成本行：空行剔除，空名称用默认名兜底
 * @param rows         输入行
 * @param fallbackName 名称兜底
 * @returns 金额 > 0 的材料明细
 */
function sanitizeCostRows(
  rows: Array<{ name?: string; amount?: number | string }> | undefined,
  fallbackName: string
): Material[] {
  return (Array.isArray(rows) ? rows : [])
    .map((m) => ({
      name: String((m && m.name) || '').trim() || fallbackName,
      amount: num(m && m.amount)
    }))
    .filter((m) => m.amount > 0);
}

/**
 * 百分数输入 → 损耗率
 * 空值/非法/负数按 0 处理（即不折算损耗），超过上限夹到 maxLossRate。
 * @param input 百分数（如 `3` 表示 3%）
 * @returns 损耗率（0~0.99）
 */
function parseLossPercent(input: number | string | undefined | null): number {
  const cfg = APP_CONFIG.costEntry;
  if (input === undefined || input === null || input === '') return 0;
  const percent = num(input);
  if (!Number.isFinite(percent) || percent < 0) return 0;
  return Math.min(percent / 100, cfg.maxLossRate);
}

/**
 * 损耗率 → 百分数输入文本
 * @param rate 损耗率（0~1）
 * @returns 如 `3`
 */
function toLossPercentText(rate: number): string {
  const safe = Math.max(0, Math.min(num(rate), 1));
  return fmt.plain(safe * 100);
}

/**
 * 构建成本录入弹窗静态文案
 *
 * 建议售价相关文案含目标毛利率与取整步长，需要读取当前店铺配置，
 * 因此本函数接收店铺数据。
 *
 * @param data 店铺数据（提供 targetMargin）
 * @returns 文案集合
 */
function buildCostEntryTexts(data: StoreData): CostEntryTexts {
  const cfg = APP_CONFIG.costEntry;
  // 模板里的 {rate} 后面自带 '%'，因此这里传裸数字
  const rateText = fmt.plain(round2(num(data.targetMargin) * 100));
  const stepText = `${fmt.plain(APP_CONFIG.pricing.suggestPriceStep)}`;
  return {
    batchTitle: cfg.batchTitle,
    batchHint: cfg.batchHint,
    batchNamePlaceholder: cfg.batchNamePlaceholder,
    batchAmountPlaceholder: cfg.batchAmountPlaceholder,
    batchAddText: cfg.batchAddText,
    batchOutputLabel: cfg.batchOutputLabel,
    batchOutputPlaceholder: cfg.batchOutputPlaceholder,
    batchTotalLabel: cfg.batchTotalLabel,
    batchPerUnitLabel: cfg.batchPerUnitLabel,
    unitTitle: cfg.unitTitle,
    unitHint: cfg.unitHint,
    unitToggleOpen: cfg.unitToggleOpen,
    unitToggleClosed: cfg.unitToggleClosed,
    unitNamePlaceholder: cfg.unitNamePlaceholder,
    unitAmountPlaceholder: cfg.unitAmountPlaceholder,
    unitAddText: cfg.unitAddText,
    unitTotalLabel: cfg.unitTotalLabel,
    directCostLabel: cfg.directCostLabel,
    baseCostLabel: cfg.baseCostLabel,
    lossLabel: cfg.lossLabel,
    lossUnit: cfg.lossUnit,
    lossPlaceholder: cfg.lossPlaceholder,
    lossAmountLabel: cfg.lossAmountLabel,
    grossProfitLabel: cfg.grossProfitLabel,
    grossMarginLabel: cfg.grossMarginLabel,
    suggestPriceLabel: cfg.suggestPriceLabel,
    suggestPriceTitle: applyTemplate(cfg.suggestPriceTitleTemplate, { rate: rateText }),
    suggestPriceHint: applyTemplate(cfg.suggestPriceHintTemplate, {
      rate: rateText,
      step: stepText
    }),
    suggestPriceRowLabel: applyTemplate(cfg.suggestPriceRowLabelTemplate, { rate: rateText })
  };
}

/**
 * 统计产品的直接成本项数
 *
 * 直接成本项 = 批次材料 + 单件另加成本中「金额 > 0」的条目。
 * 仅用于毛利健康徽标判定，不参与任何成本金额计算。
 *
 * @param product 产品
 * @returns 直接成本项数（非负整数）
 */
function countDirectCostItems(product: Product): number {
  const batch = readBatch(product);
  // 批次未启用（产量 ≤ 0）时，批次材料不参与单件成本，也不计为成本项
  const batchRows = batch.output > 0 ? batch.materials : [];
  const rows = batchRows.concat(readUnitMaterials(product));
  return rows.filter((item) => num(item && item.amount) > 0).length;
}

/**
 * 判断产品毛利是否达到健康阈值
 *
 * 阈值按直接成本项数选择：项数 ≤ strictCostItemLimit 时用 strictGrossMargin，
 * 其余用 grossMargin；两种情况都要求毛利率严格高于阈值。
 *
 * @param price         售价（元）
 * @param materialCost  直接成本（元）
 * @param costItemCount 直接成本项数
 * @returns 是否达到健康阈值
 */
function isGrossMarginHealthy(price: number, materialCost: number, costItemCount: number): boolean {
  const cfg = APP_CONFIG.productList.health;
  const margin = calc.getGrossProfit(num(price), num(materialCost)).margin;
  const threshold =
    costItemCount <= cfg.strictCostItemLimit ? cfg.strictGrossMargin : cfg.grossMargin;
  return margin > threshold;
}

/**
 * 读取产品列表视图数据
 * @returns 产品视图数组
 */
export function getProductListView(): ProductView[] {
  const data = store.get();
  const apportion = resolveApportion(data);
  const costCfg = APP_CONFIG.costEntry;
  const healthCfg = APP_CONFIG.productList.health;
  const listCfg = APP_CONFIG.productList;

  return data.products.map((p) => {
    const materialCost = num(p.materialCost);
    const price = num(p.price);
    const fullCost = calc.getFullCost(materialCost, apportion);
    const gross = calc.getGrossProfit(price, materialCost);
    const net = calc.getNetProfit(price, fullCost);
    const healthy = isGrossMarginHealthy(price, materialCost, countDirectCostItems(p));
    const batch = readBatch(p);
    const batchTotal = calc.getDirectCost(batch, readUnitMaterials(p)).batchTotal;
    const hasBatch = batch.output > 0 && batchTotal > 0;

    return {
      id: p.id,
      name: p.name,
      badgeText: healthy ? healthCfg.healthyBadge : healthCfg.lowMarginBadge,
      badgeClass: healthy ? 'green' : 'red',
      line1: `售价: ${fmt.money(p.price)} | 真实全成本: ${fmt.money(fullCost)}`,
      line2: applyTemplate(listCfg.grossLineTemplate, {
        profit: fmt.money(gross.profit),
        margin: fmt.percent(gross.margin)
      }),
      line3: applyTemplate(listCfg.netLineTemplate, {
        profit: fmt.money(net.profit),
        margin: fmt.percent(net.margin)
      }),
      line4: hasBatch
        ? applyTemplate(costCfg.listBatchLineTemplate, {
            output: String(batch.output),
            material: fmt.money(batchTotal)
          })
        : '',
      hasLine4: hasBatch
    };
  });
}

/**
 * 载入产品编辑草稿
 * @param id 产品 ID，缺省表示新建
 * @returns 产品草稿
 */
export function getProductDraft(id?: ID): ProductDraft {
  const data = store.get();
  const costCfg = APP_CONFIG.costEntry;
  const target = id === undefined || id === null || id === '' ? null : data.products.find((p) => String(p.id) === String(id));

  if (id !== undefined && id !== null && id !== '' && !target) {
    throw createAppError(ErrorCode.NotFound, '产品不存在', { id });
  }

  if (!target) {
    const detail = calc.getDirectCost({ output: 0, materials: [] }, [], costCfg.defaultLossRate);
    return {
      editId: '',
      name: '',
      price: costCfg.defaultPrice,
      batchOutput: '',
      batchMaterials: [{ name: '', amount: '' }],
      unitMaterials: [],
      unitOpen: costCfg.unitDefaultOpen,
      minBatchRows: costCfg.minBatchRows,
      texts: buildCostEntryTexts(data),
      lossRate: toLossPercentText(costCfg.defaultLossRate),
      materialCostText: fmt.money(detail.materialCost),
      batchTotalText: fmt.money(detail.batchTotal),
      batchPerUnitText: fmt.money(detail.batchPerUnit),
      unitTotalText: fmt.money(detail.unitExtra)
    };
  }

  const batch = readBatch(target);
  const unitMaterials = readUnitMaterials(target);
  const lossRate = num(target.lossRate);
  const detail = calc.getDirectCost(batch, unitMaterials, lossRate);

  return {
    editId: String(target.id),
    name: target.name,
    price: fmt.plain(target.price),
    batchOutput: batch.output > 0 ? String(batch.output) : '',
    batchMaterials: toCostRowDrafts(batch.materials),
    unitMaterials: toCostRowDrafts(unitMaterials),
    unitOpen: costCfg.unitDefaultOpen || unitMaterials.some((m) => num(m && m.amount) > 0),
    minBatchRows: costCfg.minBatchRows,
    texts: buildCostEntryTexts(data),
    lossRate: toLossPercentText(lossRate),
    materialCostText: fmt.money(detail.materialCost),
    batchTotalText: fmt.money(detail.batchTotal),
    batchPerUnitText: fmt.money(detail.batchPerUnit),
    unitTotalText: fmt.money(detail.unitExtra)
  };
}

/**
 * 成本录入实时预览（批次 + 单件）
 *
 * 页面在任一成本输入变化时调用，返回可直接 setData 的文案与数值。
 * 批次产量为 0/空时批次部分按 0 计，不抛错（录入中途不打断）。
 *
 * @param input.batchOutput   这批产量输入
 * @param input.batchMaterials 批次材料（amount 为整批总金额输入）
 * @param input.unitMaterials  单件另加材料（amount 为每件金额输入）
 * @param input.lossRate      损耗率百分数（如 3 表示 3%；空/非法回落 0，即不折算损耗）
 * @returns 直接成本预览
 */
export function getDirectCostPreview(input: {
  batchOutput?: number | string;
  batchMaterials?: Array<{ name?: string; amount?: number | string }>;
  unitMaterials?: Array<{ name?: string; amount?: number | string }>;
  lossRate?: number | string;
}): DirectCostPreview {
  const costCfg = APP_CONFIG.costEntry;
  const src = input || ({} as typeof input);
  const batchRows = Array.isArray(src.batchMaterials) ? src.batchMaterials : [];
  const unitRows = Array.isArray(src.unitMaterials) ? src.unitMaterials : [];
  const batchMaterials: Material[] = batchRows.map((m) => ({
    name: String((m && m.name) || ''),
    amount: num(m && m.amount)
  }));
  const unitMaterials: Material[] = unitRows.map((m) => ({
    name: String((m && m.name) || ''),
    amount: num(m && m.amount)
  }));
  const batch = { output: num(src.batchOutput), materials: batchMaterials };
  const lossRate = parseLossPercent(src.lossRate);
  const detail = calc.getDirectCost(batch, unitMaterials, lossRate);
  const unitCount = unitMaterials.filter((m) => m.amount > 0).length;

  return {
    batchTotalText: fmt.money(detail.batchTotal),
    batchPerUnitText: fmt.money(detail.batchPerUnit),
    unitTotalText: fmt.money(detail.unitExtra),
    unitSummaryText:
      unitCount === 0
        ? costCfg.unitSummaryEmpty
        : applyTemplate(costCfg.unitSummaryTemplate, {
            count: String(unitCount),
            amount: fmt.money(detail.unitExtra)
          }),
    materialCostText: fmt.money(detail.materialCost),
    materialCost: detail.materialCost,
    baseCostText: fmt.money(detail.baseCost),
    lossAmountText: fmt.money(detail.lossAmount),
    lossRateText: `${toLossPercentText(detail.lossRate)}%`,
    batchActive: detail.batchOutput > 0 && detail.batchTotal > 0
  };
}

/**
 * 计算定价演算预览（毛利口径）
 *
 * 建议售价 = 向上取整(直接材料成本 ÷ (1 − 目标毛利率), 步长)
 *
 * @param materialCost 直接材料成本（元）
 * @param price        用户输入售价（元）
 * @returns 定价演算预览
 */
export function getPricingPreview(materialCost: number, price: number): PricingPreview {
  const data = store.get();
  const cost = num(materialCost);
  const gross = calc.getGrossProfit(num(price), cost);

  const targetRate = num(data.targetMargin);
  const rawSuggest = calc.getSuggestPriceByGrossMargin(cost, targetRate);
  const suggest = APP_CONFIG.pricing.roundUpEnabled
    ? calc.roundUpToStep(rawSuggest, APP_CONFIG.pricing.suggestPriceStep)
    : rawSuggest;

  // 毛利率未达目标毛利率时标红，提示店主该调价
  const targetPercent = targetRate * 100;
  const belowTarget = gross.margin < targetPercent;

  return {
    grossProfit: fmt.money(gross.profit),
    grossMargin: fmt.percent(gross.margin),
    grossMarginClass: belowTarget ? 'danger' : 'highlight',
    suggest: fmt.money(suggest),
    targetGrossMarginText: `${fmt.plain(round2(targetPercent))}%`
  };
}

/**
 * 保存产品（新建或更新）
 *
 * 直接材料成本统一由 calc.getDirectCost 推导：
 *   每件成本 = 批次材料合计 ÷ 产量 + 单件另加合计
 *
 * @param draft 产品草稿
 * @param draft.batch          批次配方（output 可传输入态字符串）
 * @param draft.unitMaterials  单件另加成本
 * @param draft.materials      旧版调用兼容字段（等同 unitMaterials）
 * @returns 保存后的产品列表视图
 */
export function saveProduct(draft: {
  editId: string;
  name: string;
  price: number | string;
  batch?: { output?: number | string; materials?: Array<{ name?: string; amount?: number | string }> };
  unitMaterials?: Array<{ name?: string; amount?: number | string }>;
  /** 损耗率百分数（如 3 表示 3%）；缺省按 0，即不折算损耗（新建产品弹窗预填配置默认值） */
  lossRate?: number | string;
  /** @deprecated 旧调用兼容：每件材料明细 */
  materials?: Array<{ name?: string; amount?: number | string }>;
}): ProductView[] {
  const costCfg = APP_CONFIG.costEntry;
  const batchMaterials = sanitizeCostRows(
    draft.batch && draft.batch.materials,
    costCfg.defaultMaterialName
  );
  const unitSource = Array.isArray(draft.unitMaterials) ? draft.unitMaterials : draft.materials;
  const unitMaterials = sanitizeCostRows(unitSource, costCfg.defaultUnitName);
  const batch = {
    output: Math.max(0, num(draft.batch && draft.batch.output)),
    materials: batchMaterials
  };
  const lossRate = parseLossPercent(draft.lossRate);
  const detail = calc.getDirectCost(batch, unitMaterials, lossRate);
  const name = String(draft.name || '').trim() || costCfg.defaultProductName;
  const price = num(draft.price);

  try {
    store.update((data) => {
      if (draft.editId) {
        const target = data.products.find((p) => String(p.id) === String(draft.editId));
        if (!target) {
          throw createAppError(ErrorCode.NotFound, '产品不存在', { editId: draft.editId });
        }
        target.name = name;
        target.price = price;
        target.batch = batch;
        target.unitMaterials = unitMaterials;
        target.lossRate = lossRate;
        target.materialCost = detail.materialCost;
        return data;
      }
      const product: Product = {
        id: fmt.uid(),
        name,
        batch,
        unitMaterials,
        lossRate,
        materialCost: detail.materialCost,
        price,
        sales: 0,
        pricingPlans: []
      };
      data.products.push(product);
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.saveProduct', editId: draft.editId, name });
    throw e;
  }

  return getProductListView();
}

/**
 * 删除产品
 * @param id 产品 ID
 * @returns 删除后的产品列表视图
 */
export function removeProduct(id: ID): ProductView[] {
  try {
    store.update((data) => {
      const before = data.products.length;
      data.products = data.products.filter((p) => String(p.id) !== String(id));
      if (data.products.length === before) {
        throw createAppError(ErrorCode.NotFound, '产品不存在', { id });
      }
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.removeProduct', id });
    throw e;
  }
  return getProductListView();
}

/**
 * 构建各产品利润分布视图
 *
 * 计算口径由 calc.getProfitDistribution 提供：
 * 净利 = 营收 − 直接材料成本 − 分摊固定成本（分摊成本按预估产量摊到单件）。
 *
 * 展示规则：
 * - 饼图只展示净利 > 0 的产品（亏损产品无法用扇区表达，改由亏损列表单独呈现）；
 * - 盈利产品按净利降序展示，最多 maxSlices 个扇区；超过上限时前 N−1 项单独展示，
 *   其余合并为「其他」；
 * - 无销量的产品不参与分布。
 *
 * @param data 店铺数据
 * @returns 利润分布视图
 */
function buildProfitDistributionView(data: StoreData): ProfitDistributionView {
  const cfg = APP_CONFIG.profitDistribution;
  const apportion = resolveApportion(data);

  let distribution: ReturnType<typeof calc.getProfitDistribution> = [];
  try {
    distribution = calc.getProfitDistribution(data.products, apportion);
  } catch (e) {
    log.errorFrom(e, {
      module: 'domain.buildProfitDistributionView',
      productCount: data.products.length,
      apportion
    });
  }

  const winners = distribution.filter((item) => item.netProfit > 0);
  const losers = distribution.filter((item) => item.netProfit <= 0);
  const totalProfit = round2(winners.reduce((sum, item) => sum + item.netProfit, 0));

  const pieCfg = APP_CONFIG.pie;
  const split = splitPieItems(winners, pieCfg.maxSlices);
  const visibleNames = split.visible.map((item) => item.name);
  if (split.rest.length) {
    visibleNames.push(pieCfg.otherLabel);
  }
  // 同图内一次性分配颜色：跨图同名同色，图内互不相同
  const colors = assignProfitSliceColors(visibleNames);
  const slices: ProfitSliceView[] = split.visible.map((item) =>
    toProfitSliceView(String(item.id), item.name, item.netProfit, totalProfit, colors)
  );
  if (split.rest.length) {
    const restAmount = round2(split.rest.reduce((sum, item) => sum + item.netProfit, 0));
    slices.push(
      toProfitSliceView(
        pieCfg.otherLabel,
        pieCfg.otherLabel,
        restAmount,
        totalProfit,
        colors
      )
    );
  }

  const visible = slices.length > 0;

  return {
    visible,
    title: cfg.title,
    sectionTitle: cfg.sectionTitle,
    emptyText: distribution.length === 0 ? cfg.emptyText : cfg.allLossText,
    emptyActionText: cfg.emptyActionText,
    emptyActionUrl: cfg.emptyActionUrl,
    slices,
    totalProfitText: fmt.money(totalProfit),
    centerLabel: cfg.centerLabel,
    centerValue: fmt.money(totalProfit),
    centerLabelColor: cfg.centerLabelColor,
    centerValueColor: cfg.centerValueColor,
    lossTitle: cfg.lossTitle,
    losses: losers.map((item) => ({
      id: item.id,
      name: item.name,
      profitText: fmt.signedMoney(item.netProfit),
      qtyText: String(item.sales)
    })),
    lossEmpty: losers.length === 0,
    lossEmptyText: cfg.lossEmptyText,
    note: cfg.note
  };
}

/**
 * 为同一张利润分布饼图分配颜色
 *
 * 规则：跨图同名同色 + 图内互不相同。
 * 详见 logic/color.ts 的 assignByName。
 *
 * @param names 该图内全部分区名称
 * @returns 名称 → 颜色
 */
function assignProfitSliceColors(names: string[]): Record<string, string> {
  const cfg = APP_CONFIG.profitDistribution;
  const pieCfg = APP_CONFIG.pie;
  const assignment = assignByName(names, {
    palette: cfg.chartColors,
    // 产品按名称稳定取色；「其他」使用固定灰色
    fixedColors: { [pieCfg.otherLabel]: pieCfg.otherColor },
    minDistance: cfg.chartMinColorDistance
  });
  return assignment.colors;
}

/**
 * 将利润分布项转换为饼图扇区视图
 * @param key        唯一键（产品 ID）
 * @param name       分区名称
 * @param amount    净利金额（元）
 * @param total     盈利总净利（元）
 * @param colors     本图已分配的颜色（名称 → 颜色）
 * @returns 饼图扇区视图
 */
function toProfitSliceView(
  key: string,
  name: string,
  amount: number,
  total: number,
  colors: Record<string, string>
): ProfitSliceView {
  const percent = total > 0 ? round2((amount / total) * 100) : 0;
  return {
    key,
    name,
    amountText: fmt.money(amount),
    percent,
    percentText: fmt.percent(percent),
    color: colors[name] || ''
  };
}

/**
 * 读取各产品利润分布视图
 *
 * 供利润页绘制利润饼图使用；内部复用 buildProfitDistributionView。
 * @returns 利润分布视图
 */
export function getProfitDistributionView(): ProfitDistributionView {
  return buildProfitDistributionView(store.get());
}

/**
 * 构建本量利图视图
 *
 * 计算口径由 cvp 模块提供：
 * - 加权平均单价 / 单位变动成本按各产品当前销量加权；
 * - 总成本线在 y 轴的截距为每日固定总开支；
 * - 保本点 = 总收入线与总成本线交点。
 *
 * @param products       参与计算的产品列表（整店传全部，单品传单个）
 * @param dailyFixedCost 每日固定总开支（元）
 * @param currentRevenue 当前营业额（元）
 * @param currentProfit  当前净利（元）
 * @param title          卡片标题
 * @param sectionTitle   分区标题
 * @param note           口径说明
 * @returns 本量利图视图
 */
function buildCvpChartView(params: {
  products: Product[];
  dailyFixedCost: number;
  currentRevenue: number;
  currentProfit: number;
  title: string;
  sectionTitle: string;
  note: string;
}): CvpChartView {
  const cfg = APP_CONFIG.cvp;
  const products = Array.isArray(params.products) ? params.products : [];

  const currentQty = products.reduce(
    (sum, p) => (p && p.sales > 0 ? sum + Math.max(0, Math.round(num(p.sales))) : sum),
    0
  );

  let chart: ReturnType<typeof cvp.buildCvpChart>;
  try {
    chart = cvp.buildCvpChart({
      products,
      dailyFixedCost: params.dailyFixedCost,
      currentQty,
      currentRevenue: params.currentRevenue,
      currentProfit: params.currentProfit,
      rangeMultiplier: cfg.rangeMultiplier,
      breakevenPadding: cfg.breakevenPadding
    });
  } catch (e) {
    log.errorFrom(e, {
      module: 'domain.buildCvpChartView',
      productCount: products.length,
      currentQty
    });
    chart = cvp.buildCvpChart({
      products: [],
      dailyFixedCost: 0,
      currentQty: 0,
      currentRevenue: 0,
      currentProfit: 0,
      rangeMultiplier: cfg.rangeMultiplier,
      breakevenPadding: cfg.breakevenPadding
    });
  }

  const visible = chart.visible;
  const hasBreakeven = chart.breakeven.reachable;

  const metrics: CvpMetricView[] = [
    {
      label: cfg.breakevenQtyLabel,
      value: hasBreakeven ? `${chart.breakeven.qty} 件` : '—',
      emphasis: false
    },
    {
      label: cfg.breakevenRevenueLabel,
      value: hasBreakeven ? fmt.money(chart.breakeven.revenue) : '—',
      emphasis: false
    },
    {
      label: cfg.avgPriceLabel,
      value: fmt.money(chart.unitPrice),
      emphasis: false
    },
    {
      label: cfg.variableCostLabel,
      value: fmt.money(chart.unitVariableCost),
      emphasis: false
    },
    {
      label: cfg.contributionLabel,
      value: fmt.money(chart.contributionMargin),
      emphasis: chart.contributionMargin <= 0
    },
    {
      label: cfg.currentQtyLabel,
      value: `${chart.currentQty} 件`,
      emphasis: false
    },
    {
      label: cfg.currentProfitLabel,
      value: fmt.signedMoney(chart.currentProfit),
      emphasis: chart.currentProfit < 0
    }
  ];

  return {
    visible,
    title: params.title,
    sectionTitle: params.sectionTitle,
    emptyText: cfg.emptyText,
    emptyActionText: cfg.emptyActionText,
    emptyActionUrl: cfg.emptyActionUrl,
    legends: [
      { label: cfg.revenueLegend, color: cfg.revenueLineColor },
      { label: cfg.costLegend, color: cfg.costLineColor },
      { label: cfg.currentLegend, color: cfg.currentLineColor }
    ],
    metrics,
    hasBreakeven,
    breakevenQtyText: hasBreakeven ? String(chart.breakeven.qty) : '',
    breakevenRevenueText: hasBreakeven ? fmt.money(chart.breakeven.revenue) : '',
    breakevenPointText: hasBreakeven
      ? `(${chart.breakeven.qty} 件, ${fmt.money(chart.breakeven.revenue)})`
      : '',
    noBreakevenText: cfg.noBreakevenText,
    currentQtyText: String(chart.currentQty),
    maxQty: chart.maxQty,
    maxAmount: chart.maxAmount,
    unitPrice: chart.unitPrice,
    unitVariableCost: chart.unitVariableCost,
    dailyFixedCost: chart.dailyFixedCost,
    currentQty: chart.currentQty,
    currentRevenue: chart.currentRevenue,
    currentProfit: chart.currentProfit,
    breakevenQty: chart.breakeven.qty,
    breakevenRevenue: chart.breakeven.revenue,
    note: params.note
  };
}

/**
 * 读取整店本量利图视图
 *
 * 整店口径：所有有销量的产品按销量加权合成一条收入线与一条成本线。
 * @returns 整店本量利图视图
 */
export function getCvpChartView(): CvpChartView {
  const data = store.get();
  const cfg = APP_CONFIG.cvp;

  const dailyFixedCost = calc.getDailyFixedCost(data.expenses, data.days);

  const currentRevenue = round2(
    data.products.reduce((sum, p) => {
      if (!p || p.sales <= 0) return sum;
      return sum + Math.max(0, Math.round(num(p.sales))) * num(p.price);
    }, 0)
  );
  // 当前净利：直接调用算法层，避免从文案反解数值
  const profitItems = calc.getProfitDistribution(
    data.products,
    calc.getApportionPerItem(dailyFixedCost, data.estimatedDailyOutput)
  );
  const currentProfit = round2(profitItems.reduce((sum, item) => sum + item.netProfit, 0));

  log.debug('整店本量利图数据', {
    module: 'domain.getCvpChartView',
    dailyFixedCost,
    currentRevenue,
    currentProfit
  });

  return buildCvpChartView({
    products: data.products,
    dailyFixedCost,
    currentRevenue,
    currentProfit,
    title: cfg.title,
    sectionTitle: cfg.sectionTitle,
    note: cfg.note
  });
}

/**
 * 读取单品本量利图视图
 *
 * 单品口径：假设全店只卖该单品，由其承担全部每日固定成本。
 * @param productId 产品 ID
 * @returns 单品本量利图视图
 */
export function getProductCvpChartView(productId: ID): CvpChartView {
  const data = store.get();
  const cfg = APP_CONFIG.cvp;

  const product = data.products.find((p) => String(p.id) === String(productId));
  if (!product) {
    throw createAppError(ErrorCode.NotFound, '产品不存在', {
      id: productId,
      module: 'domain.getProductCvpChartView'
    });
  }

  const dailyFixedCost = calc.getDailyFixedCost(data.expenses, data.days);
  const qty = Math.max(0, Math.round(num(product.sales)));
  const currentRevenue = round2(qty * num(product.price));
  const currentProfit = round2(currentRevenue - qty * num(product.materialCost) - dailyFixedCost);

  return buildCvpChartView({
    products: [product],
    dailyFixedCost,
    currentRevenue,
    currentProfit,
    title: APP_CONFIG.cvp.productSectionTitle,
    sectionTitle: `${product.name}`,
    note: cfg.productNote
  });
}

/**
 * 读取利润页视图数据
 * @returns 利润页视图数据
 */
export function getProfitView(): ProfitView {
  const data = store.get();

  const overview = calc.calcDailyOverview({
    products: data.products,
    expenses: data.expenses,
    days: data.days,
    estimatedDailyOutput: data.estimatedDailyOutput,
    mode: SaleMode.Table,
    quickRevenue: 0
  });

  const historyView: HistoryView[] = (data.history || []).map((h) => {
    const hasSnapshot = history.hasSnapshot(h);
    return {
      id: h.id,
      date: h.date,
      docName: documentName.resolveDocName(h, data.storeName),
      revenue: fmt.money(h.revenue),
      profit: fmt.signedMoney(h.netProfit),
      profitClass: num(h.netProfit) >= 0 ? 'success' : 'danger',
      hasSnapshot,
      loadHint: hasSnapshot
        ? APP_CONFIG.history.ledgerLoadText
        : APP_CONFIG.history.ledgerSummaryText,
      detailHint: hasSnapshot
        ? APP_CONFIG.history.ledgerDetailText
        : APP_CONFIG.history.ledgerSummaryText
    };
  });

  return {
    history: historyView,
    historyEmpty: historyView.length === 0,
    longPressHint: APP_CONFIG.document.longPressHint,
    margins: buildMarginSummary(
      overview.revenue,
      round2(overview.revenue - overview.variableCost),
      overview.netProfit
    ),
    distribution: buildProfitDistributionView(data),
    analysis: buildAnalysisView(overview, data.products),
    cvp: getCvpChartView()
  };
}

/**
 * 读取固定成本视图数据
 * @param accordionOpen 折叠面板当前是否展开
 * @returns 产品目录页固定成本卡片视图
 */
export function getExpenseView(accordionOpen = false): FixedCostView {
  const data = store.get();
  const monthlyFixed = data.expenses.reduce((sum, item) => sum + num(item.amount), 0);
  const dailyFixed = calc.getDailyFixedCost(data.expenses, data.days);

  return {
    accordionOpen,
    accordionArrow: accordionOpen
      ? APP_CONFIG.ui.fixedCostOpen
      : APP_CONFIG.ui.fixedCostClosed,
    expenses: data.expenses.map((e) => {
      const isDepreciation = e.kind === 'depreciation';
      return {
        id: e.id,
        name: e.name,
        kind: e.kind,
        isDepreciation,
        amount: fmt.plain(e.amount),
        originalCost: isDepreciation ? fmt.plain(e.originalCost) : '',
        years: isDepreciation ? String(e.years) : '',
        monthlyAmountText: fmt.money(e.amount)
      };
    }),
    newExpName: '',
    newExpAmount: '',
    days: String(data.days),
    estimatedDailyOutput: String(data.estimatedDailyOutput),
    dailyFixedText: fmt.money(dailyFixed),
    monthlyFixedText: fmt.money(monthlyFixed)
  };
}

/**
 * 读取文档选择视图
 *
 * 启动时用于让用户选择「载入某个历史文档」或「新建空白文档」。
 *
 * @returns 文档选择弹层视图
 */
export function getDocumentPickerView(): DocumentPickerView {
  const cfg = APP_CONFIG.document;
  const data = store.get();
  const activeId = data.activeDocId;

  const documents: DocumentPickerItem[] = (data.history || []).map((h) => {
    const hasSnapshot = history.hasSnapshot(h);
    return {
      id: h.id,
      date: h.date,
      docName: documentName.resolveDocName(h, data.storeName),
      revenue: fmt.money(h.revenue),
      profit: fmt.signedMoney(h.netProfit),
      profitClass: num(h.netProfit) >= 0 ? 'success' : 'danger',
      active: activeId !== undefined && String(activeId) === String(h.id),
      hasSnapshot
    };
  });

  return {
    title: cfg.pickerTitle,
    subtitle: cfg.pickerSubtitle,
    documents,
    emptyText: cfg.emptyText,
    createText: cfg.createText,
    loadText: cfg.loadText
  };
}

/**
 * 新建空白文档
 *
 * 只清零各产品销量，保留产品目录、配方、售价、固定开支与营业参数；
 * 清空当前文档指针，之后保存归档会按日期生成一条新记录。
 *
 * @returns 新建后的售卖页视图
 */
export function createNewDocument(): SaleView {
  try {
    store.update((d) => {
      d.products.forEach((product) => {
        product.sales = 0;
      });
      d.activeDocId = undefined;
      d.draftDocName = undefined;
      return d;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.createNewDocument' });
    throw e;
  }
  return getSaleView(SaleMode.Table, 0);
}

/**
 * 读取店名设置项
 *
 * @returns 店名视图（含输入态文本、占位与说明文案）
 */
export function getStoreNameView(): StoreNameView {
  const cfg = APP_CONFIG.store;
  const data = store.get();
  return {
    storeName: data.storeName || '',
    label: cfg.nameLabel,
    placeholder: cfg.namePlaceholder,
    hint: cfg.nameHint
  };
}

/**
 * 保存店名
 *
 * 店名会参与文档名称生成（{店名}{日期}营收）。
 * 未归档的新建文档会同步刷新其预生成名称；
 * 已归档文档的名称保持不变（历史文档名不应被店名变更追溯影响）。
 *
 * @param name 店名
 * @returns 保存后的店名视图
 * @throws AppError ValidationFailed 店名超长
 */
export function setStoreName(name: string): StoreNameView {
  const cfg = APP_CONFIG.store;
  const trimmed = String(name === undefined || name === null ? '' : name)
    .replace(/\s+/g, ' ')
    .trim();
  if (trimmed.length > cfg.maxNameLength) {
    throw createAppError(ErrorCode.ValidationFailed, '店名超长', {
      length: trimmed.length,
      max: cfg.maxNameLength
    });
  }
  try {
    store.update((d) => {
      d.storeName = trimmed;
      // 未归档文档没有自定义名称时，跟随新店名重新预生成
      if (!d.activeDocId && !String(d.draftDocName || '').trim()) {
        d.draftDocName = undefined;
      }
      return d;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.setStoreName', length: trimmed.length });
    throw e;
  }
  return getStoreNameView();
}

/**
 * 重命名当前文档
 *
 * 已归档文档：覆盖该归档记录的 docName；
 * 未归档文档：写入 draftDocName，保存归档时生效。
 *
 * @param name 新名称
 * @returns 重命名后的售卖页视图
 * @throws AppError ValidationFailed 名称为空
 */
export function renameDocument(name: string): SaleView {
  const normalized = documentName.normalizeDocName(name);
  if (!normalized) {
    throw createAppError(ErrorCode.ValidationFailed, '文档名称不能为空', { name });
  }
  try {
    store.update((d) => {
      const active = d.activeDocId
        ? d.history.find((h) => String(h.id) === String(d.activeDocId))
        : undefined;
      if (active) {
        active.docName = normalized;
      } else {
        d.draftDocName = normalized;
      }
      return d;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.renameDocument', name: normalized });
    throw e;
  }
  return getSaleView(SaleMode.Table, 0);
}

/**
 * 另存为新文档
 *
 * 以当前数据另生成一条归档记录（不复用当前文档 ID、不覆盖原文档），
 * 并把新记录设为当前操作文档。名称按「店名 + 当天日期 + 营收」生成。
 * 记录的营收、净利、销量等指标与当前经营数据一致，供文档列表与历史明细展示。
 *
 * @param mode         记账模式
 * @param quickRevenue 方案B 录入的当日总营收
 * @returns 另存为后的售卖页视图
 */
export function saveDocumentAs(
  mode: SaleMode = SaleMode.Table,
  quickRevenue = 0
): SaleView {
  try {
    const data = store.get();
    const overview = calc.calcDailyOverview({
      products: data.products,
      expenses: data.expenses,
      days: data.days,
      estimatedDailyOutput: data.estimatedDailyOutput,
      mode,
      quickRevenue
    });
    const today = fmt.date();
    const record: DailyRecord = {
      id: fmt.uid(),
      date: today,
      docName: documentName.buildDocName(today, data.storeName),
      revenue: round2(overview.revenue),
      netProfit: round2(overview.netProfit),
      dailyFixed: round2(overview.dailyFixed),
      variableCost: round2(overview.variableCost),
      breakeven: round2(overview.breakevenLine),
      mode: overview.mode,
      totalQty: overview.totalQty,
      snapshot: history.buildSnapshot(data, quickRevenue)
    };
    store.update((d) => {
      d.history.unshift(record);
      d.activeDocId = record.id;
      d.draftDocName = undefined;
      return d;
    });
    log.info('已另存为新文档', { recordId: record.id, docName: record.docName });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.saveDocumentAs' });
    throw e;
  }
  return getSaleView(SaleMode.Table, 0);
}

/**
 * 删除一条历史归档
 *
 * 删除后该归档不可恢复；若删除的是当前操作文档，当前文档指针置空，
 * 后续保存归档会按日期生成新记录。
 *
 * @param id 历史记录 ID
 * @returns 删除后的历史条目数量
 * @throws AppError NotFound 记录不存在
 */
export function removeHistoryRecord(id: ID): number {
  try {
    store.update((d) => {
      const index = d.history.findIndex((h) => String(h.id) === String(id));
      if (index < 0) {
        throw createAppError(ErrorCode.NotFound, '历史记录不存在', { id });
      }
      d.history.splice(index, 1);
      if (String(d.activeDocId) === String(id)) {
        d.activeDocId = undefined;
      }
      return d;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.removeHistoryRecord', id });
    throw e;
  }
  return store.get().history.length;
}

/**
 * 读取单条历史账本明细
 *
 * 有快照的记录会还原归档当日的商品成本、售价、销量与店面成本；
 * 旧版本记录没有快照时降级为「仅汇总」，由视图里的 legacyTip 提示。
 *
 * @param id 历史记录 ID
 * @returns 可直接渲染的明细视图
 * @throws AppError NotFound 记录不存在
 */
export function getHistoryDetail(id: ID): HistoryDetailView {
  try {
    const data = store.get();
    const record = (data.history || []).find((h) => String(h.id) === String(id));
    if (!record) {
      throw createAppError(ErrorCode.NotFound, '历史记录不存在', { id });
    }
    return history.buildHistoryDetail(record);
  } catch (e) {
    log.errorFrom(e, { module: 'domain.getHistoryDetail', id });
    throw e;
  }
}

/**
 * 按快照深拷贝单个商品
 * @param src 历史商品快照
 * @returns 可写入当前产品目录的独立副本
 */
function cloneSnapshotProduct(src: DailyProductSnapshot): Product {
  return {
    id: src.id,
    name: String(src.name || ''),
    batch: {
      output: Math.max(0, num(src.batch && src.batch.output)),
      materials: (src.batch && Array.isArray(src.batch.materials) ? src.batch.materials : []).map(
        (m) => ({ name: String(m.name || ''), amount: round2(num(m.amount)) })
      )
    },
    unitMaterials: (src.unitMaterials || []).map((m) => ({
      name: String(m.name || ''),
      amount: round2(num(m.amount))
    })),
    lossRate: Math.max(0, num(src.lossRate)),
    materialCost: round2(num(src.materialCost)),
    price: round2(num(src.price)),
    sales: Math.max(0, Math.round(num(src.sales))),
    pricingPlans: (src.pricingPlans || []).map((p) => ({
      id: p.id,
      name: String(p.name || ''),
      price: round2(num(p.price)),
      kind: p.kind
    }))
  };
}

/**
 * 把一条历史快照加载为当前模拟数据
 *
 * 覆盖规则：
 * - 快照内产品完整恢复名称、配方、损耗、成本、售价、价格方案与销量；
 * - 快照内已删除的产品按快照重建；
 * - 当前目录中快照没有的产品保留，但销量清零；
 * - 固定开支整组替换，营业天数 / 预估产量 / 目标毛利率同步恢复。
 *
 * @param id 历史记录 ID
 * @returns 恢复结果概要（供页面提示）
 * @throws AppError NotFound 记录不存在
 * @throws AppError ValidationFailed 记录由旧版本归档、没有快照
 */
export function loadHistorySimulation(id: ID): HistorySimulationLoadResult {
  try {
    const data = store.get();
    const record = (data.history || []).find((h) => String(h.id) === String(id));
    if (!record) {
      throw createAppError(ErrorCode.NotFound, '历史记录不存在', { id });
    }
    const snapshot = record.snapshot;
    if (!snapshot) {
      throw createAppError(ErrorCode.ValidationFailed, '该历史记录没有可加载的模拟快照', {
        id,
        date: record.date
      });
    }

    let restoredCount = 0;
    let createdCount = 0;
    let zeroedCount = 0;

    store.update((current) => {
      const snapshotById = new Map(
        (snapshot.products || []).map((p) => [String(p.id), p] as [string, DailyProductSnapshot])
      );
      const currentIds = new Set(current.products.map((p) => String(p.id)));

      current.products = current.products.map((product) => {
        const snap = snapshotById.get(String(product.id));
        if (!snap) {
          if (num(product.sales) > 0) zeroedCount += 1;
          return Object.assign({}, product, { sales: 0 });
        }
        restoredCount += 1;
        return cloneSnapshotProduct(snap);
      });

      (snapshot.products || []).forEach((snap) => {
        if (!currentIds.has(String(snap.id))) {
          current.products.push(cloneSnapshotProduct(snap));
          createdCount += 1;
        }
      });

      current.expenses = (snapshot.expenses || []).map((e) => normalizeExpense(e));
      current.days = snapshot.days > 0 ? snapshot.days : APP_CONFIG.business.days;
      current.estimatedDailyOutput =
        snapshot.estimatedDailyOutput > 0
          ? snapshot.estimatedDailyOutput
          : APP_CONFIG.business.estimatedDailyOutput;
      current.targetMargin =
        snapshot.targetMargin >= 0 && snapshot.targetMargin < 1
          ? snapshot.targetMargin
          : APP_CONFIG.business.targetMargin;
      // 载入的文档成为当前操作文档，之后保存归档会覆盖它
      current.activeDocId = record.id;
      return current;
    });

    const result: HistorySimulationLoadResult = {
      id: record.id,
      date: record.date,
      restoredCount,
      createdCount,
      zeroedCount,
      expenseCount: (snapshot.expenses || []).length
    };
    log.info('已加载历史模拟数据', {
      id: result.id,
      date: result.date,
      restoredCount: result.restoredCount,
      createdCount: result.createdCount,
      zeroedCount: result.zeroedCount,
      expenseCount: result.expenseCount
    });
    return result;
  } catch (e) {
    log.errorFrom(e, { module: 'domain.loadHistorySimulation', id });
    throw e;
  }
}

/**
 * 新增固定开支
 * @param name   项目名称
 * @param amount 每月金额
 * @returns 更新后的固定成本视图
 */
export function addExpense(name: string, amount: number | string): FixedCostView {
  const trimmed = String(name || '').trim();
  const value = num(amount);
  if (!trimmed) {
    throw createAppError(ErrorCode.ValidationFailed, '开支项目名称不能为空', { name });
  }
  if (value <= 0) {
    throw createAppError(ErrorCode.ValidationFailed, '开支金额必须大于 0', { name: trimmed, amount });
  }
  try {
    store.update((data) => {
      data.expenses.push({
        id: fmt.uid(),
        name: trimmed,
        kind: 'monthly',
        amount: round2(value)
      });
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.addExpense', name: trimmed });
    throw e;
  }
  return getExpenseView(true);
}

/**
 * 修改固定开支
 * @param id    开支 ID
 * @param patch 待修改字段（name / amount）
 * @returns 更新后的固定成本视图
 */
export function updateExpense(
  id: ID,
  patch: { name?: string; amount?: number | string }
): FixedCostView {
  try {
    store.update((data) => {
      const target = data.expenses.find((e) => String(e.id) === String(id));
      if (!target) {
        throw createAppError(ErrorCode.NotFound, '开支项不存在', { id });
      }
      if (patch.name !== undefined) {
        target.name = String(patch.name);
      }
      if (patch.amount !== undefined) {
        if (target.kind === 'depreciation') {
          throw createAppError(
            ErrorCode.ValidationFailed,
            '设备折旧的月金额由原值和年限自动计算',
            { id, amount: patch.amount }
          );
        }
        target.amount = round2(num(patch.amount));
      }
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.updateExpense', id, patch });
    throw e;
  }
  return getExpenseView(true);
}

/**
 * 删除固定开支
 * @param id 开支 ID
 * @returns 更新后的固定成本视图
 */
export function removeExpense(id: ID): FixedCostView {
  try {
    store.update((data) => {
      const before = data.expenses.length;
      data.expenses = data.expenses.filter((e) => String(e.id) !== String(id));
      if (data.expenses.length === before) {
        throw createAppError(ErrorCode.NotFound, '开支项不存在', { id });
      }
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.removeExpense', id });
    throw e;
  }
  return getExpenseView(true);
}

/**
 * 设备折旧实时预览
 *
 * 页面新增折旧项时调用，只做展示，不写存储。
 *
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年）
 * @returns 月折旧文案与合法性
 */
export function getDepreciationPreview(
  originalCost: number | string,
  years: number | string
): DepreciationPreview {
  const monthly = monthlyDepreciation(originalCost, years);
  return {
    monthlyText: fmt.money(monthly),
    valid: monthly > 0
  };
}

/**
 * 校验设备折旧入参
 * @param name         设备名称
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年）
 * @returns 去除首尾空白的设备名称
 */
function validateDepreciationInput(
  name: string,
  originalCost: number | string,
  years: number | string
): string {
  const cfg = APP_CONFIG.depreciation;
  const trimmed = String(name || '').trim();
  const cost = num(originalCost);
  const life = num(years);

  if (!trimmed) {
    throw createAppError(ErrorCode.ValidationFailed, '设备名称不能为空', { name });
  }
  if (cost <= 0 || cost > cfg.maxOriginalCost) {
    throw createAppError(ErrorCode.ValidationFailed, '设备原值必须在有效范围内', {
      name: trimmed,
      originalCost,
      maxOriginalCost: cfg.maxOriginalCost
    });
  }
  if (life <= 0 || life > cfg.maxYears) {
    throw createAppError(ErrorCode.ValidationFailed, '使用年限必须在有效范围内', {
      name: trimmed,
      years,
      maxYears: cfg.maxYears
    });
  }
  if (monthlyDepreciation(cost, life) <= 0) {
    throw createAppError(ErrorCode.ValidationFailed, '月折旧金额不足 0.01 元', {
      name: trimmed,
      originalCost: cost,
      years: life
    });
  }
  return trimmed;
}

/**
 * 新增设备折旧项
 *
 * 月折旧 = 设备原值 ÷ 使用年限 ÷ 12，自动计入每月固定成本。
 *
 * @param name         设备名称，如「压面机」
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年）
 * @returns 更新后的固定成本视图
 */
export function addDepreciationExpense(
  name: string,
  originalCost: number | string,
  years: number | string
): FixedCostView {
  const trimmed = validateDepreciationInput(name, originalCost, years);
  try {
    store.update((data) => {
      data.expenses.push(
        normalizeExpense({
          id: fmt.uid(),
          name: trimmed,
          kind: 'depreciation',
          originalCost: num(originalCost),
          years: num(years)
        })
      );
      return data;
    });
  } catch (e) {
    log.errorFrom(e, {
      module: 'domain.addDepreciationExpense',
      name: trimmed,
      originalCost,
      years
    });
    throw e;
  }
  return getExpenseView(true);
}

/**
 * 修改设备折旧项
 *
 * 修改原值或年限后自动重算月折旧，并保持固定成本汇总同步。
 *
 * @param id    开支 ID
 * @param patch 待修改字段（name / originalCost / years）
 * @returns 更新后的固定成本视图
 */
export function updateDepreciationExpense(
  id: ID,
  patch: { name?: string; originalCost?: number | string; years?: number | string }
): FixedCostView {
  try {
    store.update((data) => {
      const target = data.expenses.find((e) => String(e.id) === String(id));
      if (!target) {
        throw createAppError(ErrorCode.NotFound, '开支项不存在', { id });
      }
      if (target.kind !== 'depreciation') {
        throw createAppError(ErrorCode.ValidationFailed, '该开支项不是设备折旧', {
          id,
          kind: target.kind
        });
      }

      const nextName = patch.name !== undefined ? patch.name : target.name;
      const nextCost =
        patch.originalCost !== undefined ? patch.originalCost : target.originalCost;
      const nextYears = patch.years !== undefined ? patch.years : target.years;
      const trimmed = validateDepreciationInput(nextName, nextCost || 0, nextYears || 0);

      target.name = trimmed;
      target.originalCost = round2(num(nextCost));
      target.years = num(nextYears);
      target.amount = monthlyDepreciation(target.originalCost, target.years);
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.updateDepreciationExpense', id, patch });
    throw e;
  }
  return getExpenseView(true);
}

/**
 * 修改经营配置
 * @param patch 待修改字段（days / estimatedDailyOutput / targetMargin）
 * @returns 更新后的固定成本视图
 */
export function updateConfig(patch: {
  days?: number | string;
  estimatedDailyOutput?: number | string;
  targetMargin?: number | string;
}): FixedCostView {
  try {
    store.update((data) => {
      if (patch.days !== undefined) {
        const d = Math.round(num(patch.days));
        data.days = d > 0 ? d : APP_CONFIG.business.days;
      }
      if (patch.estimatedDailyOutput !== undefined) {
        const q = num(patch.estimatedDailyOutput);
        data.estimatedDailyOutput = q > 0 ? q : APP_CONFIG.business.estimatedDailyOutput;
      }
      if (patch.targetMargin !== undefined) {
        const m = num(patch.targetMargin);
        data.targetMargin = m >= 0 && m < 1 ? m : APP_CONFIG.business.targetMargin;
      }
      return data;
    });
  } catch (e) {
    log.errorFrom(e, { module: 'domain.updateConfig', patch });
    throw e;
  }
  return getExpenseView(true);
}

/** 领域服务聚合导出 */
export const domain = {
  getSaleView,
  stepSales,
  updateProductSales,
  archiveDailyRecord,
  getProductListView,
  getProductDraft,
  getDirectCostPreview,
  getPricingPreview,
  saveProduct,
  removeProduct,
  getProfitView,
  getExpenseView,
  getHistoryDetail,
  loadHistorySimulation,
  createNewDocument,
  removeHistoryRecord,
  getDocumentPickerView,
  getStoreNameView,
  setStoreName,
  renameDocument,
  saveDocumentAs,
  getProfitDistributionView,
  getCvpChartView,
  getProductCvpChartView,
  addExpense,
  updateExpense,
  removeExpense,
  getDepreciationPreview,
  addDepreciationExpense,
  updateDepreciationExpense,
  updateConfig
};

export default domain;
