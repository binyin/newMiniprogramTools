/**
 * ============================================================================
 * 契约边界测试 —— logic-layer
 * ============================================================================
 *
 * 核心职责
 *   针对 logic-layer 各模块的**公开接口边界**做断言：输入契约、输出契约、
 *   错误契约、降级契约。不测试内部实现细节。
 *
 * 输入
 *   node tests/logic-contract.test.js
 *   运行时注入 wx 全局桩（getStorageSync / setStorageSync / removeStorageSync /
 *   request），用于模拟微信宿主环境。
 *
 * 输出
 *   进程退出码 0 = 全部通过；1 = 存在失败项。
 *
 * @packageDocumentation
 * ============================================================================
 */

const assert = require('assert');
const path = require('path');

/* ---------- 宿主环境桩：先于 logic 层加载注入 ---------- */
const storage = new Map();
global.wx = {
  getStorageSync(key) {
    return storage.has(key) ? storage.get(key) : '';
  },
  setStorageSync(key, value) {
    storage.set(key, JSON.parse(JSON.stringify(value)));
  },
  removeStorageSync(key) {
    storage.delete(key);
  },
  request() {
    /* 远程未启用，不应被调用 */
    throw new Error('远程请求不应在 USE_REMOTE=false 时发起');
  },
  getLaunchOptionsSync() {
    /* 默认无启动场景；测试按需覆盖 */
    return { path: '', scene: 0, query: {} };
  }
};

/* ---------- 加载被测模块（编译产物） ---------- */
const ROOT = path.join(__dirname, '..');
const calc = require(path.join(ROOT, 'logic/calc.js')).default;
const fmt = require(path.join(ROOT, 'logic/format.js')).default;
const expense = require(path.join(ROOT, 'logic/expense.js')).expense;
const store = require(path.join(ROOT, 'logic/storage.js')).default;
const api = require(path.join(ROOT, 'logic/api.js')).default;
const domain = require(path.join(ROOT, 'logic/domain.js')).default;
const errors = require(path.join(ROOT, 'logic/errors.js'));
const logger = require(path.join(ROOT, 'logic/logger.js')).logger;
const cvp = require(path.join(ROOT, 'logic/cvp.js')).cvp;
const cvpChart = require(path.join(ROOT, 'logic/cvp-chart.js')).cvpChart;
const donutChart = require(path.join(ROOT, 'logic/donut-chart.js')).donutChart;
const colorTool = require(path.join(ROOT, 'logic/color.js')).default;
const APP_CONFIG = require(path.join(ROOT, 'logic/config.js')).APP_CONFIG;

/* ---------- 测试脚手架 ---------- */
let passed = 0;
let failed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failed += 1;
    failures.push({ name, message: e.message });
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}

function group(title) {
  console.log(`\n=== ${title} ===`);
}

/* ======================== calc 契约 ======================== */
group('calc —— 成本与利润算法契约');

check('getDailyFixedCost：8200 ÷ 30 = 273.33', () => {
  const expenses = [
    { id: 1, name: '房租', amount: 3000 },
    { id: 2, name: '人工', amount: 4000 },
    { id: 3, name: '水费', amount: 200 },
    { id: 4, name: '电费', amount: 600 },
    { id: 5, name: '燃气/油费', amount: 400 }
  ];
  assert.strictEqual(calc.getDailyFixedCost(expenses, 30), 273.33);
});

check('getDailyFixedCost：days 非正数回落默认 30', () => {
  const expenses = [{ id: 1, name: '房租', amount: 3000 }];
  assert.strictEqual(calc.getDailyFixedCost(expenses, 0), 100);
  assert.strictEqual(calc.getDailyFixedCost(expenses, -5), 100);
});

check('getApportionPerItem：273.33 ÷ 400 = 0.68', () => {
  assert.strictEqual(calc.getApportionPerItem(273.33, 400), 0.68);
});

check('getApportionPerItem：基数为 0 返回 0（除零安全）', () => {
  assert.strictEqual(calc.getApportionPerItem(273.33, 0), 0);
  assert.strictEqual(calc.getApportionPerItem(273.33, -1), 0);
});

check('getMaterialCost：默认损耗率 3% 计入产出率', () => {
  assert.strictEqual(calc.getMaterialCost([{ name: '面粉', amount: 0.97 }], 0.03), 1);
  assert.strictEqual(calc.getMaterialCost([{ name: '面粉', amount: 1 }], 0), 1);
});

check('getMaterialCost：损耗率 >= 1 视为 0 损耗', () => {
  assert.strictEqual(calc.getMaterialCost([{ name: 'x', amount: 5 }], 1.5), 5);
});

check('getBatchPerUnit：一批材料合计 ÷ 产量', () => {
  const batch = [
    { name: '面粉', amount: 10 },
    { name: '红糖', amount: 6 },
    { name: '大枣', amount: 10 }
  ];
  assert.strictEqual(calc.getBatchPerUnit(batch, 20), 1.3);
});

check('getBatchPerUnit：产量为 0 或负数返回 0（不抛错）', () => {
  assert.strictEqual(calc.getBatchPerUnit([{ name: '面粉', amount: 10 }], 0), 0);
  assert.strictEqual(calc.getBatchPerUnit([{ name: '面粉', amount: 10 }], -3), 0);
});

check('getDirectCost：批次摊分 + 单件另加 = 1.31', () => {
  const detail = calc.getDirectCost(
    {
      output: 20,
      materials: [
        { name: '面粉', amount: 10 },
        { name: '红糖', amount: 6 },
        { name: '大枣', amount: 10 }
      ]
    },
    [{ name: '包装袋', amount: 0.01 }]
  );
  assert.strictEqual(detail.batchTotal, 26);
  assert.strictEqual(detail.batchOutput, 20);
  assert.strictEqual(detail.batchPerUnit, 1.3);
  assert.strictEqual(detail.unitExtra, 0.01);
  assert.strictEqual(detail.materialCost, 1.31);
});

check('getDirectCost：产量为 0 时只计单件另加成本', () => {
  const detail = calc.getDirectCost(
    { output: 0, materials: [{ name: '面粉', amount: 10 }] },
    [{ name: '包装袋', amount: 0.01 }]
  );
  assert.strictEqual(detail.batchPerUnit, 0);
  assert.strictEqual(detail.materialCost, 0.01);
});

check('getDirectCost：空入参安全返回 0', () => {
  assert.strictEqual(calc.getDirectCost(null, null).materialCost, 0);
  assert.strictEqual(calc.getDirectCost(undefined, undefined).batchTotal, 0);
});

check('getDirectCost：损耗按全部直接材料折算，默认无损', () => {
  const batch = { output: 20, materials: [{ name: '面粉', amount: 26 }] };
  const unit = [{ name: '包装袋', amount: 0.01 }];
  const noLoss = calc.getDirectCost(batch, unit, 0);
  assert.strictEqual(noLoss.baseCost, 1.31);
  assert.strictEqual(noLoss.lossAmount, 0);
  assert.strictEqual(noLoss.materialCost, 1.31);

  const withLoss = calc.getDirectCost(batch, unit, 0.03);
  assert.strictEqual(withLoss.baseCost, 1.31);
  assert.strictEqual(withLoss.lossRate, 0.03);
  assert.strictEqual(withLoss.lossAmount, 0.04);
  assert.strictEqual(withLoss.materialCost, 1.35);
});

check('getDirectCost：损耗率 >= 1 不折算（除零安全）', () => {
  const d = calc.getDirectCost({ output: 0, materials: [] }, [{ name: '面粉', amount: 1 }], 1.5);
  assert.strictEqual(d.lossRate, 0);
  assert.strictEqual(d.lossAmount, 0);
  assert.strictEqual(d.materialCost, 1);
});

check('getCostBreakdown：损耗单独成项且材料项不含损耗', () => {
  const products = [
    {
      id: 1,
      name: '红糖馒头',
      batch: { output: 20, materials: [{ name: '面粉', amount: 26 }] },
      unitMaterials: [{ name: '包装袋', amount: 0.01 }],
      lossRate: 0.03,
      materialCost: 1.35,
      price: 2,
      sales: 10,
      pricingPlans: []
    }
  ];
  const items = calc.getCostBreakdown(products, 0);
  const byName = {};
  items.forEach((i) => {
    byName[i.name] = i.amount;
  });
  assert.strictEqual(byName['损耗'], 0.4);
  assert.strictEqual(byName['面粉'], 13);
  assert.strictEqual(byName['包装袋'], 0.1);
  const total = items.reduce((s, i) => s + i.amount, 0);
  assert.strictEqual(calc.round2(total), 13.5);
});

check('getUnitMaterialBreakdown：批次材料按产量折算为每件金额', () => {
  const items = calc.getUnitMaterialBreakdown({
    batch: { output: 20, materials: [{ name: '面粉', amount: 10 }] },
    unitMaterials: [{ name: '包装袋', amount: 0.01 }]
  });
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].name, '面粉');
  assert.strictEqual(items[0].amount, 0.5);
  assert.strictEqual(items[1].name, '包装袋');
  assert.strictEqual(items[1].amount, 0.01);
});

check('getUnitMaterialBreakdown：旧版 materials 读侧兼容', () => {
  const items = calc.getUnitMaterialBreakdown({
    materials: [{ name: '黄豆', amount: 0.5 }]
  });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].name, '黄豆');
  assert.strictEqual(items[0].amount, 0.5);
});

check('getCostBreakdown：批次产品按每件口径拆分材料', () => {
  const products = [
    {
      id: 1,
      name: '红糖馒头',
      batch: {
        output: 20,
        materials: [
          { name: '面粉', amount: 10 },
          { name: '红糖', amount: 6 },
          { name: '大枣', amount: 10 }
        ]
      },
      unitMaterials: [{ name: '包装袋', amount: 0.01 }],
      materialCost: 1.31,
      price: 3,
      sales: 10,
      pricingPlans: []
    }
  ];
  const items = calc.getCostBreakdown(products, 0);
  const byName = {};
  items.forEach((item) => {
    byName[item.name] = item.amount;
  });
  assert.strictEqual(byName['面粉'], 5);
  assert.strictEqual(byName['红糖'], 3);
  assert.strictEqual(byName['大枣'], 5);
  assert.strictEqual(byName['包装袋'], 0.1);
});

check('getFullCost：0.85 + 0.68 = 1.53', () => {
  assert.strictEqual(calc.getFullCost(0.85, 0.68), 1.53);
});

check('getGrossProfit：毛利以直接成本计', () => {
  const r = calc.getGrossProfit(2.5, 0.85);
  assert.strictEqual(r.profit, 1.65);
  assert.strictEqual(r.margin, 66);
});

check('getNetProfit：净利以全成本计', () => {
  const r = calc.getNetProfit(2.5, 1.53);
  assert.strictEqual(r.profit, 0.97);
  assert.strictEqual(r.margin, 38.8);
});

check('getGrossProfit / getNetProfit：售价为 0 时利润率记 0', () => {
  assert.strictEqual(calc.getGrossProfit(0, 0.85).margin, 0);
  assert.strictEqual(calc.getNetProfit(0, 1.53).margin, 0);
});

check('getSuggestPriceByGrossMargin：直接材料成本 ÷ (1 − 0.6)', () => {
  assert.strictEqual(calc.getSuggestPriceByGrossMargin(0.88, 0.6), 2.2);
  assert.strictEqual(calc.getSuggestPriceByGrossMargin(1.53, 0.4), 2.55);
});

check('getSuggestPriceByGrossMargin：目标毛利率 >= 1 时封顶，负值按 0', () => {
  assert.strictEqual(calc.getSuggestPriceByGrossMargin(1.53, 1), 153);
  assert.strictEqual(calc.getSuggestPriceByGrossMargin(1.53, -1), 1.53);
});

check('roundUpToStep：向上取整到 0.5 元步长', () => {
  assert.strictEqual(calc.roundUpToStep(2.2, 0.5), 2.5);
  assert.strictEqual(calc.roundUpToStep(2.26, 0.5), 2.5);
  assert.strictEqual(calc.roundUpToStep(2.5, 0.5), 2.5);
  assert.strictEqual(calc.roundUpToStep(2.51, 0.5), 3);
  assert.strictEqual(calc.roundUpToStep(0.4, 0.5), 0.5);
  assert.strictEqual(calc.roundUpToStep(0, 0.5), 0);
  assert.strictEqual(calc.roundUpToStep(2.2, 1), 3);
});

check('roundUpToStep：步长非正数时原样返回', () => {
  assert.strictEqual(calc.roundUpToStep(2.2, 0), 2.2);
  assert.strictEqual(calc.roundUpToStep(2.2, -1), 2.2);
});

check('getAvgGrossMargin：无销量时按产品数简单平均', () => {
  const products = [
    { id: 1, name: 'a', materials: [], materialCost: 0.5, price: 1, sales: 0, pricingPlans: [] },
    { id: 2, name: 'b', materials: [], materialCost: 0.5, price: 3, sales: 0, pricingPlans: [] }
  ];
  // (50% + 83.33%) / 2 = 66.67
  assert.strictEqual(calc.getAvgGrossMargin(products), 66.67);
});

check('getAvgGrossMargin：有销量时按销量加权', () => {
  const products = [
    { id: 1, name: 'a', materials: [], materialCost: 0.5, price: 1, sales: 10, pricingPlans: [] },
    { id: 2, name: 'b', materials: [], materialCost: 0.5, price: 3, sales: 10, pricingPlans: [] }
  ];
  // 营收 = 10×1 + 10×3 = 40；材料 = 10×0.5 + 10×0.5 = 10；(40−10)/40 = 75%
  assert.strictEqual(calc.getAvgGrossMargin(products), 75);
});

check('getAvgGrossMargin：忽略历史折扣字段，只按销量与售价加权', () => {
  const products = [
    {
      id: 1,
      name: 'a',
      materials: [],
      materialCost: 0.5,
      price: 2,
      sales: 10,
      discountSales: 10,
      discountRate: 0.5,
      pricingPlans: []
    }
  ];
  // 只按 10×2=20 营收，材料 10×0.5=5；(20−5)/20 = 75%
  assert.strictEqual(calc.getAvgGrossMargin(products), 75);
});

check('getSaleRevenue：销量 × 售价', () => {
  assert.strictEqual(calc.getSaleRevenue(2, 10), 20);
  assert.strictEqual(calc.getSaleRevenue(2.5, 10), 25);
});

check('getBreakevenRevenue：每日固定成本 ÷ 综合毛利率', () => {
  assert.strictEqual(calc.getBreakevenRevenue(273.33, 72.56), 376.7);
});

check('getBreakevenRevenue：毛利率为 0 返回 0（除零安全）', () => {
  assert.strictEqual(calc.getBreakevenRevenue(273.33, 0), 0);
});

check('calcProduct：盈利判定基于售价 >= 全成本', () => {
  const stat = calc.calcProduct(
    {
      id: 1,
      name: 'x',
      materials: [],
      materialCost: 0.85,
      price: 2.5,
      sales: 10,
      pricingPlans: []
    },
    0.68
  );
  assert.strictEqual(stat.fullCost, 1.53);
  assert.strictEqual(stat.profitable, true);
  assert.strictEqual(stat.netProfit, 0.97);
  assert.strictEqual(stat.netMargin, 38.8);
  assert.strictEqual(stat.sales, 10);
});

check('calcProduct：售价低于全成本 → profitable = false', () => {
  const stat = calc.calcProduct(
    { id: 1, name: 'x', materials: [], materialCost: 0.85, price: 1, sales: 0, pricingPlans: [] },
    0.68
  );
  assert.strictEqual(stat.profitable, false);
});

check('calcDailyOverview：方案A 口径（营收 − 变动成本 − 固定成本）', () => {
  const products = [
    { id: 1, name: 'a', materials: [], materialCost: 0.85, price: 2.5, sales: 30, pricingPlans: [] },
    { id: 2, name: 'b', materials: [], materialCost: 0.35, price: 1.5, sales: 40, pricingPlans: [] },
    { id: 3, name: 'c', materials: [], materialCost: 0.5, price: 2, sales: 50, pricingPlans: [] }
  ];
  const expenses = [{ id: 1, name: '房租', amount: 8200 }];
  const r = calc.calcDailyOverview({
    products,
    expenses,
    days: 30,
    estimatedDailyOutput: 400,
    mode: 'table',
    quickRevenue: 0
  });
  assert.strictEqual(r.revenue, 235);
  assert.strictEqual(r.dailyFixed, 273.33);
  assert.strictEqual(r.totalQty, 120);
  // 直接材料成本 = 30×0.85 + 40×0.35 + 50×0.5 = 64.5
  assert.strictEqual(r.variableCost, 64.5);
  // 净利 = 235 − 64.5 − 273.33 = -102.83
  assert.strictEqual(r.netProfit, -102.83);
});

check('calcDailyOverview：营收按销量×售价，材料按销量计', () => {
  const products = [
    {
      id: 1,
      name: 'a',
      materials: [{ name: '面粉', amount: 0.5 }],
      materialCost: 0.5,
      price: 2,
      sales: 10,
      pricingPlans: []
    }
  ];
  const r = calc.calcDailyOverview({
    products,
    expenses: [{ id: 1, name: '房租', amount: 300 }],
    days: 30,
    estimatedDailyOutput: 400,
    mode: 'table',
    quickRevenue: 0
  });
  assert.strictEqual(r.itemRevenue, 20);
  assert.strictEqual(r.variableCost, 5);
  assert.strictEqual(r.totalQty, 10);
  assert.strictEqual(r.netProfit, 5);
  assert.strictEqual(r.products[0].revenue, 20);
  assert.strictEqual(r.products[0].cost, 5);
  assert.strictEqual(r.products[0].grossProfit, 15);
  assert.strictEqual(r.products[0].qty, 10);
});

check('calcDailyOverview：方案B 口径（营收 − 固定成本）', () => {
  const r = calc.calcDailyOverview({
    products: [],
    expenses: [{ id: 1, name: '房租', amount: 8200 }],
    days: 30,
    estimatedDailyOutput: 400,
    mode: 'total',
    quickRevenue: 880
  });
  assert.strictEqual(r.revenue, 880);
  assert.strictEqual(r.netProfit, 606.67);
});

check('calcDailyOverview：breakevenLine 无毛利率时退化为每日固定成本', () => {
  const r = calc.calcDailyOverview({
    products: [],
    expenses: [{ id: 1, name: '房租', amount: 8200 }],
    days: 30,
    estimatedDailyOutput: 400,
    mode: 'total',
    quickRevenue: 0
  });
  assert.strictEqual(r.breakeven, 0);
  assert.strictEqual(r.breakevenLine, 273.33);
});

check('getCostBreakdown：材料按名称汇总并追加固定成本', () => {
  const products = [
    {
      id: 1,
      name: 'a',
      materials: [
        { name: '面粉', amount: 0.35 },
        { name: '猪肉', amount: 0.5 }
      ],
      materialCost: 0.85,
      price: 2.5,
      sales: 30,
      pricingPlans: []
    },
    {
      id: 2,
      name: 'b',
      materials: [{ name: '面粉', amount: 0.35 }],
      materialCost: 0.35,
      price: 1.5,
      sales: 40,
      pricingPlans: []
    },
    {
      id: 3,
      name: 'c',
      materials: [{ name: '黄豆', amount: 0.5 }],
      materialCost: 0.5,
      price: 2,
      sales: 50,
      pricingPlans: []
    }
  ];
  const items = calc.getCostBreakdown(products, 273.33);
  assert.deepStrictEqual(items.map((i) => i.name), ['固定成本', '黄豆', '面粉', '猪肉']);
  assert.strictEqual(items[0].amount, 273.33);
  assert.strictEqual(items[1].amount, 25);
  assert.strictEqual(items[2].amount, 24.5);
  assert.strictEqual(items[3].amount, 15);
});

check('getCostBreakdown：材料明细与 materialCost 不一致时按比例校准', () => {
  const products = [
    {
      id: 1,
      name: 'a',
      materials: [{ name: '面粉', amount: 0.8 }],
      materialCost: 0.85,
      price: 2.5,
      sales: 10,
      pricingPlans: []
    }
  ];
  const items = calc.getCostBreakdown(products, 0);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].name, '面粉');
  assert.strictEqual(items[0].amount, 8.5);
});

check('getCostBreakdown：无销量时只保留固定成本，零成本返回空数组', () => {
  const fixed = calc.getCostBreakdown([], 273.33);
  assert.deepStrictEqual(fixed, [{ name: '固定成本', amount: 273.33 }]);
  assert.deepStrictEqual(calc.getCostBreakdown([], 0), []);
});

check('getProfitDistribution：净利 = 营收 − 材料 − 分摊固定成本', () => {
  const products = [
    {
      id: 1,
      name: 'a',
      materials: [{ name: '面粉', amount: 0.35 }],
      materialCost: 0.35,
      price: 1.5,
      sales: 10,
      pricingPlans: []
    }
  ];
  const items = calc.getProfitDistribution(products, 0.68);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].sales, 10);
  assert.strictEqual(items[0].revenue, 15);
  // 材料 = 10×0.35 = 3.5；分摊固定 = 10×0.68 = 6.8；总成本 = 10.3
  assert.strictEqual(items[0].totalCost, 10.3);
  assert.strictEqual(items[0].netProfit, 4.7);
});

check('getProfitDistribution：忽略无销量产品，亏损产品保留且按净利降序', () => {
  const products = [
    {
      id: 1,
      name: '盈利品',
      materials: [],
      materialCost: 0.5,
      price: 3,
      sales: 10,
      pricingPlans: []
    },
    {
      id: 2,
      name: '亏损品',
      materials: [],
      materialCost: 5,
      price: 1,
      sales: 10,
      pricingPlans: []
    },
    {
      id: 3,
      name: '无销量',
      materials: [],
      materialCost: 0.5,
      price: 3,
      sales: 0,
      pricingPlans: []
    }
  ];
  const items = calc.getProfitDistribution(products, 0);
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].name, '盈利品');
  assert.strictEqual(items[0].netProfit, 25);
  assert.strictEqual(items[1].name, '亏损品');
  assert.strictEqual(items[1].netProfit, -40);
});

check('getProfitDistribution：空列表与非法入参安全返回空数组', () => {
  assert.deepStrictEqual(calc.getProfitDistribution([], 1), []);
  assert.deepStrictEqual(calc.getProfitDistribution(null, 1), []);
});

check('assertFinite：非法数值抛 AppError', () => {
  assert.throws(
    () => calc.assertFinite('abc', 'price', { field: 'price' }),
    (e) => e.code === errors.ErrorCode.ValidationFailed && /price/.test(e.message)
  );
});

/* ======================== cvp 契约 ======================== */
group('cvp —— 本量利图算法契约');

check('getWeightedAveragePrice：按当前销量加权平均单价', () => {
  const products = [
    { id: 'a', name: '大包', price: 2.5, materialCost: 0.85, sales: 200, materials: [] },
    { id: 'b', name: '馒头', price: 1.5, materialCost: 0.35, sales: 150, materials: [] }
  ];
  // (200×2.5 + 150×1.5) ÷ 350 = (500 + 225) ÷ 350 = 2.07
  assert.strictEqual(cvp.getWeightedAveragePrice(products), 2.07);
});

check('getWeightedAveragePrice：销量为 0 的产品不参与加权', () => {
  const products = [
    { id: 'a', name: '大包', price: 2.5, materialCost: 0.85, sales: 200, materials: [] },
    { id: 'b', name: '无人买', price: 99, materialCost: 50, sales: 0, materials: [] }
  ];
  assert.strictEqual(cvp.getWeightedAveragePrice(products), 2.5);
});

check('getWeightedAverageVariableCost：按当前销量加权单位变动成本', () => {
  const products = [
    { id: 'a', name: '大包', price: 2.5, materialCost: 0.85, sales: 200, materials: [] },
    { id: 'b', name: '馒头', price: 1.5, materialCost: 0.35, sales: 150, materials: [] }
  ];
  // (200×0.85 + 150×0.35) ÷ 350 = (170 + 52.5) ÷ 350 = 0.64
  assert.strictEqual(cvp.getWeightedAverageVariableCost(products), 0.64);
});

check('getWeightedAverage：空列表或全部无销量时安全返回 0', () => {
  assert.strictEqual(cvp.getWeightedAveragePrice([]), 0);
  assert.strictEqual(cvp.getWeightedAverageVariableCost([]), 0);
  assert.strictEqual(
    cvp.getWeightedAveragePrice([{ id: 'a', price: 2, materialCost: 1, sales: 0, materials: [] }]),
    0
  );
});

check('getBreakevenPoint：保本销量 = 固定成本 ÷ 边际贡献', () => {
  const point = cvp.getBreakevenPoint(2.07, 0.64, 233.33);
  // 边际贡献 = 1.43；保本销量 = ceil(233.33 ÷ 1.43) = ceil(163.16) = 164
  assert.strictEqual(point.contributionMargin, 1.43);
  assert.strictEqual(point.reachable, true);
  assert.strictEqual(point.qty, 164);
  assert.strictEqual(point.revenue, 339.48);
});

check('getBreakevenPoint：边际贡献为 0 时不存在保本点', () => {
  const point = cvp.getBreakevenPoint(2, 2, 233.33);
  assert.strictEqual(point.contributionMargin, 0);
  assert.strictEqual(point.reachable, false);
  assert.strictEqual(point.qty, 0);
  assert.strictEqual(point.revenue, 0);
});

check('getBreakevenPoint：边际贡献为负时不存在保本点', () => {
  const point = cvp.getBreakevenPoint(1, 2, 233.33);
  assert.strictEqual(point.contributionMargin, -1);
  assert.strictEqual(point.reachable, false);
  assert.strictEqual(point.qty, 0);
});

check('buildCvpChart：横轴范围含当前销量倍数与保本点，visible 依赖有效销量', () => {
  const products = [
    { id: 'a', name: '大包', price: 2.5, materialCost: 0.85, sales: 200, materials: [] },
    { id: 'b', name: '馒头', price: 1.5, materialCost: 0.35, sales: 150, materials: [] }
  ];
  const chart = cvp.buildCvpChart({
    products,
    dailyFixedCost: 233.33,
    currentQty: 350,
    currentRevenue: 725,
    currentProfit: 236.67,
    rangeMultiplier: 2,
    breakevenPadding: 0.2
  });
  assert.strictEqual(chart.visible, true);
  assert.strictEqual(chart.unitPrice, 2.07);
  assert.strictEqual(chart.unitVariableCost, 0.64);
  assert.strictEqual(chart.contributionMargin, 1.43);
  assert.strictEqual(chart.currentQty, 350);
  // 保本 164 件，164×1.2 = 196.8；当前销量 350×2 = 700 → maxQty = 700
  assert.strictEqual(chart.maxQty, 700);
  // 末端收入 700×2.07 = 1449；末端成本 233.33 + 700×0.64 = 681.33 → maxAmount = 1449
  assert.strictEqual(chart.maxAmount, 1449);
});

check('buildCvpChart：保本点超出横轴时按保本点扩展范围', () => {
  const products = [{ id: 'a', name: '大包', price: 2, materialCost: 0.5, sales: 10, materials: [] }];
  const chart = cvp.buildCvpChart({
    products,
    dailyFixedCost: 1000,
    currentQty: 10,
    currentRevenue: 20,
    currentProfit: -985,
    rangeMultiplier: 2,
    breakevenPadding: 0.2
  });
  // 保本 = ceil(1000 ÷ 1.5) = 667；667×1.2 = 800.4 → 向上取整 801；当前销量 10×2 = 20 → maxQty = 801
  assert.strictEqual(chart.breakeven.qty, 667);
  assert.strictEqual(chart.maxQty, 801);
});

check('buildCvpChart：无销量时不可展示', () => {
  const chart = cvp.buildCvpChart({
    products: [{ id: 'a', name: '大包', price: 2.5, materialCost: 0.85, sales: 0, materials: [] }],
    dailyFixedCost: 233.33,
    currentQty: 0,
    currentRevenue: 0,
    currentProfit: -233.33,
    rangeMultiplier: 2,
    breakevenPadding: 0.2
  });
  assert.strictEqual(chart.visible, false);
});

check('buildCvpChart：非法入参安全降级不抛错', () => {
  const chart = cvp.buildCvpChart({
    products: null,
    dailyFixedCost: 'abc',
    currentQty: NaN,
    currentRevenue: undefined,
    currentProfit: null,
    rangeMultiplier: 2,
    breakevenPadding: 0.2
  });
  assert.strictEqual(chart.visible, false);
  assert.strictEqual(chart.maxQty, 1);
});

check('cvpChart.paintCvpChart：绘制总收入线、总成本线与保本点', () => {
  const calls = [];
  const ctx = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        return (...args) => calls.push({ fn: prop, args });
      },
      set(_t, prop, value) {
        calls.push({ fn: `set:${prop}`, args: [value] });
        return true;
      }
    }
  );

  const chart = {
    visible: true,
    unitPrice: 2.07,
    unitVariableCost: 0.64,
    contributionMargin: 1.43,
    dailyFixedCost: 233.33,
    currentQty: 350,
    currentRevenue: 725,
    currentProfit: 236.67,
    breakevenQty: 164,
    breakevenRevenue: 339.48,
    maxQty: 700,
    maxAmount: 1449
  };

  cvpChart.paintCvpChart(ctx, 300, 200, chart, {
    revenueLineColor: '#2563EB',
    costLineColor: '#F97316',
    axisColor: '#94A3B8',
    gridColor: '#E2E8F0',
    currentLineColor: '#10B981',
    breakevenPointColor: '#EF4444',
    textColor: '#0F172A',
    subTextColor: '#64748B',
    lineWidth: 2,
    axisLineWidth: 1,
    dashPattern: [4, 4],
    padding: 28,
    pointRadius: 4,
    tickCount: 4,
    revenueAxisLabel: '营收(元)',
    revenueLegend: '总收入',
    costLegend: '总成本',
    currentLegend: '当前销量',
    breakevenQtyLabel: '保本销量'
  });

  const fns = calls.map((c) => c.fn);
  assert.ok(fns.includes('clearRect'), '应清空画布');
  assert.ok(fns.includes('arc'), '应绘制保本点圆点');
  assert.ok(fns.includes('fillText'), '应绘制文字标注');
  // 两条直线 + 网格 + 当前销量竖线
  assert.ok(fns.filter((f) => f === 'stroke').length >= 3, '应绘制收入线、成本线与当前销量竖线');
  // 蓝色收入线与橙色成本线都要出现
  const colors = calls.filter((c) => c.fn === 'set:strokeStyle').map((c) => c.args[0]);
  assert.ok(colors.includes('#2563EB'), '应使用蓝色总收入线');
  assert.ok(colors.includes('#F97316'), '应使用橙色总成本线');
});

check('cvpChart.paintCvpChart：保本点不再画文字，纵轴轴顶标注营收', () => {
  const calls = [];
  const ctx = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        return (...args) => calls.push({ fn: prop, args });
      },
      set(_t, prop, value) {
        calls.push({ fn: `set:${prop}`, args: [value] });
        return true;
      }
    }
  );

  const chart = {
    visible: true,
    unitPrice: 2.07,
    unitVariableCost: 0.64,
    contributionMargin: 1.43,
    dailyFixedCost: 233.33,
    currentQty: 350,
    currentRevenue: 725,
    currentProfit: 236.67,
    breakevenQty: 164,
    breakevenRevenue: 339.48,
    maxQty: 700,
    maxAmount: 1449
  };

  cvpChart.paintCvpChart(ctx, 300, 200, chart, {
    revenueLineColor: '#2563EB',
    costLineColor: '#F97316',
    axisColor: '#94A3B8',
    gridColor: '#E2E8F0',
    currentLineColor: '#10B981',
    breakevenPointColor: '#EF4444',
    textColor: '#0F172A',
    subTextColor: '#64748B',
    lineWidth: 2,
    axisLineWidth: 1,
    dashPattern: [4, 4],
    padding: 28,
    pointRadius: 4,
    tickCount: 4,
    revenueAxisLabel: '营收(元)'
  });

  const texts = calls.filter((c) => c.fn === 'fillText').map((c) => c.args[0]);
  assert.ok(texts.includes('营收(元)'), '纵轴轴顶应有营收(元)标注');
  assert.ok(texts.includes('销量(件)'), '横轴应有销量(件)标注');
  assert.ok(
    texts.every((t) => typeof t !== 'string' || !t.includes('保本')),
    '不应再绘制保本点文字标注'
  );
  assert.ok(calls.some((c) => c.fn === 'arc'), '保本点圆点仍应保留');
});

/* ======================== format 契约 ======================== */
group('format —— 展示格式化契约');

check('money：带千分位与货币符号', () => {
  assert.strictEqual(fmt.money(1234.5), '￥1,234.50');
  assert.strictEqual(fmt.money(0), '￥0.00');
  assert.strictEqual(fmt.money(-12.3), '￥-12.30');
});

check('money：非法值归零', () => {
  assert.strictEqual(fmt.money('abc'), '￥0.00');
  assert.strictEqual(fmt.money(undefined), '￥0.00');
  assert.strictEqual(fmt.money(NaN), '￥0.00');
});

check('plain：用于 input 回填', () => {
  assert.strictEqual(fmt.plain(1234.567), '1234.57');
  assert.strictEqual(fmt.plain('abc'), '0');
});

check('percent：带 % 号，默认 1 位小数', () => {
  assert.strictEqual(fmt.percent(52), '52.0%');
  assert.strictEqual(fmt.percent(52.567, 2), '52.57%');
});

check('signedMoney：正负号 + 金额', () => {
  assert.strictEqual(fmt.signedMoney(12), '+￥12.00');
  assert.strictEqual(fmt.signedMoney(-12), '-￥12.00');
  assert.strictEqual(fmt.signedMoney(0), '+￥0.00');
});

check('折扣能力已移除：format 不再暴露 discount', () => {
  assert.strictEqual(fmt.discount, undefined);
});

check('date：非法输入回落当前日期且不抛异常', () => {
  const d = new Date(2026, 9, 27);
  assert.strictEqual(fmt.date(d), '2026-10-27');
  assert.match(fmt.date('not-a-date'), /^\d{4}-\d{2}-\d{2}$/);
});

check('uid：生成唯一字符串', () => {
  const a = fmt.uid();
  const b = fmt.uid();
  assert.strictEqual(typeof a, 'string');
  assert.notStrictEqual(a, b);
});

/* ======================== storage 契约 ======================== */
group('storage —— 本地仓库契约');

check('get：无存储时返回默认种子数据', () => {
  store.clear();
  const data = store.get();
  assert.strictEqual(data.expenses.length, 5);
  assert.strictEqual(data.products.length, 3);
  assert.strictEqual(data.days, 30);
  assert.strictEqual(data.estimatedDailyOutput, 400);
  assert.strictEqual(data.targetMargin, 0.6);
  assert.strictEqual(data.history.length, 0);
});

check('get：返回深拷贝，外部修改不污染仓库', () => {
  store.clear();
  const a = store.get();
  a.expenses[0].amount = 999999;
  a.products[0].price = 999999;
  const b = store.get();
  assert.strictEqual(b.expenses[0].amount, 3000);
  assert.strictEqual(b.products[0].price, 2.5);
});

check('set：写入后可读回', () => {
  store.clear();
  const data = store.get();
  data.expenses[0].name = '改过的房租';
  store.set(data);
  assert.strictEqual(store.get().expenses[0].name, '改过的房租');
});

check('normalize：旧数据缺字段自动补齐', () => {
  const normalized = store.normalize({ products: [{ id: 1, name: 'x' }] });
  assert.strictEqual(normalized.days, 30);
  assert.strictEqual(normalized.targetMargin, 0.6);
  assert.strictEqual(normalized.products[0].unitMaterials.length, 0);
  assert.deepStrictEqual(normalized.products[0].batch, { output: 0, materials: [] });
  assert.strictEqual(normalized.products[0].pricingPlans.length, 0);
  assert.strictEqual(normalized.products[0].sales, 0);
  assert.strictEqual(normalized.history.length, 0);
});

check('normalize：旧版 materials 迁移到 unitMaterials，成本按默认 3% 重算', () => {
  const normalized = store.normalize({
    products: [
      {
        id: 'm1',
        name: '红糖馒头',
        materials: [{ name: '面粉', amount: 0.35 }],
        materialCost: 0.35,
        price: 1.5,
        sales: 0,
        pricingPlans: []
      }
    ]
  });
  const p = normalized.products[0];
  assert.strictEqual('materials' in p, false);
  assert.strictEqual(p.unitMaterials.length, 1);
  assert.strictEqual(p.unitMaterials[0].amount, 0.35);
  assert.strictEqual(p.lossRate, 0.03);
  assert.strictEqual(p.materialCost, 0.36);
  assert.deepStrictEqual(p.batch, { output: 0, materials: [] });
});

check('normalize：已有 unitMaterials 与 batch 时保留明细并按损耗重算成本', () => {
  const normalized = store.normalize({
    products: [
      {
        id: 'm2',
        name: '红糖馒头',
        batch: { output: 20, materials: [{ name: '面粉', amount: 10 }] },
        unitMaterials: [{ name: '包装袋', amount: 0.01 }],
        materialCost: 0.51,
        price: 1.5
      }
    ]
  });
  const p = normalized.products[0];
  assert.strictEqual(p.batch.output, 20);
  assert.strictEqual(p.batch.materials.length, 1);
  assert.strictEqual(p.unitMaterials.length, 1);
  assert.strictEqual(p.lossRate, 0.03);
  assert.strictEqual(p.materialCost, 0.53);
});

check('normalize：显式 0 损耗保留，超上限夹到 99%', () => {
  const zero = store.normalize({
    products: [
      {
        id: 'z1',
        name: '无损耗',
        unitMaterials: [{ name: '面粉', amount: 0.85 }],
        lossRate: 0
      }
    ]
  });
  assert.strictEqual(zero.products[0].lossRate, 0);
  assert.strictEqual(zero.products[0].materialCost, 0.85);

  const capped = store.normalize({
    products: [
      {
        id: 'z2',
        name: '损耗过高',
        unitMaterials: [{ name: '面粉', amount: 0.85 }],
        lossRate: 5
      }
    ]
  });
  assert.strictEqual(capped.products[0].lossRate, 0.99);
});

check('normalize：材料明细为空时保留原 materialCost 并按损耗折算', () => {
  const normalized = store.normalize({
    products: [{ id: 'z3', name: '只有汇总成本', materials: [], materialCost: 5, price: 9 }]
  });
  assert.strictEqual(normalized.products[0].materialCost, 5.15);
});

check('normalize：批次产量为负数时归零', () => {
  const normalized = store.normalize({
    products: [{ id: 'm3', name: 'x', batch: { output: -5, materials: [] } }]
  });
  assert.strictEqual(normalized.products[0].batch.output, 0);
});

check('normalize：历史折扣字段被丢弃', () => {
  const normalized = store.normalize({
    products: [{ id: 1, name: 'x', discountSales: 5, discountRate: 0.7 }]
  });
  assert.strictEqual('discountSales' in normalized.products[0], false);
  assert.strictEqual('discountRate' in normalized.products[0], false);
});

check('normalize：损坏数据回落默认值', () => {
  const normalized = store.normalize(null);
  assert.strictEqual(normalized.products.length, 3);
  const normalized2 = store.normalize('garbage');
  assert.strictEqual(normalized2.products.length, 3);
});

check('update：局部更新生效', () => {
  store.clear();
  store.update((d) => {
    d.days = 20;
    return d;
  });
  assert.strictEqual(store.get().days, 20);
});

check('reset：恢复默认种子数据', () => {
  store.clear();
  store.update((d) => {
    d.days = 20;
    return d;
  });
  store.reset();
  assert.strictEqual(store.get().days, 30);
});

check('clear：清空后回落种子数据', () => {
  store.update((d) => {
    d.days = 20;
    return d;
  });
  store.clear();
  assert.strictEqual(store.get().days, 30);
});

/* ======================== api 契约 ======================== */
group('api —— 服务端预留层契约');

check('USE_REMOTE 默认 false，BASE_URL 空占位', () => {
  assert.strictEqual(api.USE_REMOTE, false);
  assert.strictEqual(api.BASE_URL, '');
});

check('暴露 request 供后端接入复用', () => {
  assert.strictEqual(typeof api.request, 'function');
});

check('fetchStore 本地回退可用', () => {
  store.clear();
  return api.fetchStore().then((data) => {
    assert.strictEqual(data.products.length, 3);
  });
});

check('uploadDailyRecord 本地回退不阻塞', () => {
  const record = { id: 'r1', date: '2026-10-27' };
  return api.uploadDailyRecord(record).then((res) => {
    assert.strictEqual(res.id, 'r1');
  });
});

check('fetchDailyRecords 返回数组', () => {
  return api.fetchDailyRecords().then((list) => {
    assert.ok(Array.isArray(list));
  });
});

check('request 在 BASE_URL 未配置时 reject NO_BASE_URL', () => {
  return api.request('/api/x').then(
    () => {
      throw new Error('应当 reject');
    },
    (e) => {
      assert.strictEqual(e.code, errors.ErrorCode.NoBaseUrl);
    }
  );
});

/* ======================== domain 契约 ======================== */
group('domain —— 领域服务契约');

check('getSaleView：返回完整视图契约', () => {
  store.clear();
  const v = domain.getSaleView('table', 0);
  assert.strictEqual(v.rows.length, 3);
  assert.strictEqual(v.mode, 'table');
  assert.strictEqual(typeof v.breakeven, 'string');
  assert.strictEqual(typeof v.netProfit, 'string');
  assert.ok(['positive', 'negative'].includes(v.netProfitClass));
  assert.strictEqual(v.showEmpty, false);
  assert.strictEqual(v.totalQty, 0);
  assert.strictEqual(v.totalQtyText, '0');
  assert.strictEqual(v.rows[0].sales, 0);
  assert.strictEqual(v.rows[0].profitText, '￥0.00');
  assert.strictEqual(v.rows[0].grossMarginText, '毛利率 64.8%');
  assert.strictEqual(v.rows[0].profitClass, 'positive');
  assert.strictEqual('analysis' in v, false);
  assert.strictEqual(v.rows[0].analysis.visible, false);
  assert.strictEqual(v.rows[0].analysis.title, '单品利润分析');
  assert.strictEqual(v.rows[0].analysis.emptyText, '拖动销量后查看该单品利润分析');
  assert.strictEqual(v.rows[0].analysis.costTitle, '成本项明细');
  assert.strictEqual(v.rows[0].analysis.note, '固定成本按预估产量分摊；毛利率只扣原材料，净利率已扣固定成本。');
  assert.ok(v.sliderMax > 0);
  assert.strictEqual(v.discountOptions, undefined);
});

check('stepSales：销量增减且下限为 0', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.stepSales(id, 3);
  assert.strictEqual(store.get().products[0].sales, 3);
  domain.stepSales(id, -10);
  assert.strictEqual(store.get().products[0].sales, 0);
});

check('stepSales：不存在的产品抛 NOT_FOUND', () => {
  store.clear();
  assert.throws(
    () => domain.stepSales('nope', 1),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('getSaleView：草稿预览实时生效但不落盘', () => {
  store.clear();
  const id = store.get().products[0].id;
  const v = domain.getSaleView('table', 0, { id, field: 'sales', value: 9 });
  assert.strictEqual(v.rows[0].sales, 9);
  assert.strictEqual(store.get().products[0].sales, 0);
});

check('updateProductSales：销量落盘并汇总', () => {
  store.clear();
  const id = store.get().products[0].id;
  const v = domain.updateProductSales(id, { sales: 10 });
  const p = store.get().products[0];
  assert.strictEqual(p.sales, 10);
  assert.strictEqual(v.totalQty, 10);
  assert.strictEqual(v.rows[0].profitText, '￥16.20');
  assert.strictEqual(v.rows[0].grossMarginText, '毛利率 64.8%');
  assert.strictEqual('discountSales' in p, false);
  assert.strictEqual('discountRate' in p, false);
});

check('getSaleView：单品利润分析按销量分摊固定成本', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.updateProductSales(id, { sales: 10 });
  const v = domain.getSaleView('table', 0);
  const a = v.rows[0].analysis;
  assert.strictEqual(a.visible, true);
  assert.strictEqual(a.revenueText, '￥25.00');
  assert.strictEqual(a.netProfitText, '+￥9.40');
  assert.strictEqual(a.margins.grossLabel, '毛利率');
  assert.strictEqual(a.margins.grossText, '64.8%');
  assert.strictEqual(a.margins.netLabel, '净利率');
  assert.strictEqual(a.margins.netText, '37.6%');
  assert.strictEqual(a.totalCostText, '￥15.60');
  assert.strictEqual(a.centerValue, '￥15.60');
  assert.deepStrictEqual(
    a.costItems.map((i) => i.name),
    ['固定成本', '猪肉', '面粉', '损耗']
  );
  assert.deepStrictEqual(
    a.costItems.map((i) => i.amountText),
    ['￥6.80', '￥5.00', '￥3.50', '￥0.30']
  );
});

check('getProfitView：成本分布口径与整店净利对账', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.updateProductSales(id, { sales: 200 });
  const sale = domain.getSaleView('table', 0);
  const v = domain.getProfitView();
  assert.strictEqual(sale.revenue, '￥500.00');
  assert.strictEqual(sale.netProfit, '￥50.67');
  assert.strictEqual(v.analysis.visible, true);
  assert.strictEqual(v.analysis.title, '成本分布');
  assert.strictEqual(v.analysis.margins.grossText, '64.8%');
  assert.strictEqual(v.analysis.margins.netText, '10.1%');
  assert.strictEqual(v.analysis.margins.netClass, 'positive');
  assert.strictEqual(v.margins.grossText, '64.8%');
  assert.strictEqual(v.margins.netText, '10.1%');
  assert.strictEqual(v.analysis.netProfitText, '+￥50.67');
  assert.strictEqual(v.analysis.revenueText, '￥500.00');
  assert.strictEqual(v.analysis.totalCostText, '￥449.33');
  assert.strictEqual(v.analysis.costTitle, '成本项明细');
  assert.strictEqual(v.analysis.costItems.length, 4);
  assert.strictEqual(v.analysis.costItems[0].name, '固定成本');
  assert.strictEqual(v.analysis.costItems[0].amountText, '￥273.33');
  assert.strictEqual(v.analysis.costItems[0].percentText, '60.8%');
  assert.strictEqual(v.analysis.costItems[1].name, '猪肉');
  assert.strictEqual(v.analysis.costItems[1].amountText, '￥100.00');
  assert.strictEqual(v.analysis.costItems[2].name, '面粉');
  assert.strictEqual(v.analysis.costItems[2].amountText, '￥70.00');
  assert.strictEqual(v.analysis.costItems[3].name, '损耗');
  assert.strictEqual(v.analysis.costItems[3].amountText, '￥6.00');
  assert.strictEqual(v.analysis.centerValue, '￥449.33');
});

check('getProfitView：成本项颜色按名称固定，与金额排名无关', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.updateProductSales(id, { sales: 200 });
  const first = domain.getProfitView().analysis.costItems;

  // 换一种销量，让「固定成本」与材料的金额排名发生颠倒
  domain.updateProductSales(id, { sales: 1 });
  const second = domain.getProfitView().analysis.costItems;

  const pick = (items, name) => items.find((i) => i.name === name);
  assert.ok(pick(first, '面粉'), '应包含面粉成本项');
  assert.ok(pick(second, '面粉'), '应包含面粉成本项');
  assert.strictEqual(
    pick(first, '面粉').color,
    pick(second, '面粉').color,
    '面粉颜色在排名变化后必须保持一致'
  );
  assert.strictEqual(
    pick(first, '损耗').color,
    pick(second, '损耗').color,
    '损耗颜色在排名变化后必须保持一致'
  );
  assert.strictEqual(
    pick(first, '固定成本').color,
    pick(second, '固定成本').color,
    '固定成本颜色在排名变化后必须保持一致'
  );
});

check('getProfitDistributionView：扇区颜色按产品名固定，与净利排名无关', () => {
  store.clear();
  store.update((d) => {
    d.products = [
      {
        id: 'a',
        name: '大包',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 1 }],
        lossRate: 0,
        materialCost: 1,
        price: 5,
        sales: 10,
        pricingPlans: []
      },
      {
        id: 'b',
        name: '馒头',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 10,
        pricingPlans: []
      }
    ];
  });

  const first = domain.getProfitDistributionView().slices;
  const colorOf = (slices, name) => (slices.find((s) => s.name === name) || {}).color;
  assert.ok(colorOf(first, '大包'), '应有大包扇区');
  assert.ok(colorOf(first, '馒头'), '应有馒头扇区');

  // 让大包净利低于馒头，排名颠倒
  store.update((d) => {
    d.products[0].sales = 1;
    d.products[1].sales = 100;
  });
  const second = domain.getProfitDistributionView().slices;

  assert.strictEqual(
    colorOf(second, '大包'),
    colorOf(first, '大包'),
    '大包颜色在排名变化后必须保持一致'
  );
  assert.strictEqual(
    colorOf(second, '馒头'),
    colorOf(first, '馒头'),
    '馒头颜色在排名变化后必须保持一致'
  );
});

check('color.assignByName：同图内不同名称分配到互不相同的颜色', () => {
  const names = ['大包', '馒头', '豆浆', '花卷', '油条'];
  const assignment = colorTool.assignByName(names, {
    palette: APP_CONFIG.profitDistribution.chartColors,
    fixedColors: {},
    minDistance: APP_CONFIG.profitDistribution.chartMinColorDistance
  });

  const used = names.map((n) => assignment.colors[n]);
  names.forEach((n) => {
    assert.ok(assignment.colors[n], `${n} 应分配到颜色`);
  });
  assert.strictEqual(new Set(used).size, names.length, '同图内颜色不得重复');

  // 两两色差必须达到阈值
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      const d = colorTool.colorDistance(used[i], used[j]);
      assert.ok(
        d >= APP_CONFIG.profitDistribution.chartMinColorDistance,
        `${names[i]} 与 ${names[j]} 色差过小：${d.toFixed(3)}`
      );
    }
  }
});

check('color.assignByName：固定名称优先采用固定色，且该色被同图其他名称避开', () => {
  const assignment = colorTool.assignByName(['损耗', '猪肉', '面粉'], {
    palette: APP_CONFIG.analysis.chartColors,
    fixedColors: APP_CONFIG.analysis.fixedCostColors,
    minDistance: APP_CONFIG.analysis.chartMinColorDistance
  });

  assert.strictEqual(
    assignment.colors['损耗'],
    APP_CONFIG.analysis.fixedCostColors['损耗'],
    '损耗必须使用固定色'
  );
  assert.strictEqual(
    assignment.colors['猪肉'],
    APP_CONFIG.analysis.fixedCostColors['猪肉'],
    '猪肉必须使用固定色'
  );
  assert.notStrictEqual(
    assignment.colors['损耗'],
    assignment.colors['猪肉'],
    '损耗与猪肉不得同色'
  );
  assert.ok(
    colorTool.colorDistance(
      assignment.colors['损耗'],
      assignment.colors['猪肉']
    ) >= APP_CONFIG.analysis.chartMinColorDistance,
    '损耗与猪肉色差必须达到阈值'
  );
});

check('color.assignByName：同一名称跨次分配颜色稳定', () => {
  const names = ['大包', '馒头', '豆浆'];
  const options = {
    palette: APP_CONFIG.profitDistribution.chartColors,
    fixedColors: {},
    minDistance: APP_CONFIG.profitDistribution.chartMinColorDistance
  };
  const a = colorTool.assignByName(names, options);
  const b = colorTool.assignByName(names.slice().reverse(), options);
  names.forEach((n) => {
    assert.strictEqual(a.colors[n], b.colors[n], `${n} 颜色应稳定`);
  });
});

check('getProfitView：损耗与猪肉使用可分辨的颜色', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.updateProductSales(id, { sales: 200 });
  const items = domain.getProfitView().analysis.costItems;

  const loss = items.find((i) => i.name === '损耗');
  const pork = items.find((i) => i.name === '猪肉');
  assert.ok(loss, '应包含损耗成本项');
  assert.ok(pork, '应包含猪肉成本项');
  assert.notStrictEqual(loss.color, pork.color, '损耗与猪肉不得同色');
  assert.ok(
    colorTool.colorDistance(loss.color, pork.color) >=
      APP_CONFIG.analysis.chartMinColorDistance,
    '损耗与猪肉色差必须达到阈值'
  );
});

check('getProfitDistributionView：多个产品扇区颜色互不相同', () => {
  store.clear();
  store.update((d) => {
    d.products = ['大包', '馒头', '豆浆', '花卷'].map((name, i) => ({
      id: `p${i}`,
      name,
      batch: { output: 0, materials: [] },
      unitMaterials: [{ name: '面粉', amount: 1 }],
      lossRate: 0,
      materialCost: 1,
      price: 5,
      sales: 10,
      pricingPlans: []
    }));
  });

  const slices = domain.getProfitDistributionView().slices;
  assert.strictEqual(slices.length, 4, '应有 4 个扇区');
  const used = slices.map((s) => s.color);
  assert.strictEqual(new Set(used).size, 4, '扇区颜色不得重复');
  for (let i = 0; i < slices.length; i += 1) {
    for (let j = i + 1; j < slices.length; j += 1) {
      assert.ok(
        colorTool.colorDistance(used[i], used[j]) >=
          APP_CONFIG.profitDistribution.chartMinColorDistance,
        `${slices[i].name} 与 ${slices[j].name} 色差过小`
      );
    }
  }
});

check('color.colorDistance：同色为 0，黑白对比为最大值', () => {
  assert.strictEqual(colorTool.colorDistance('#0F766E', '#0F766E'), 0);
  assert.ok(colorTool.colorDistance('#000000', '#FFFFFF') > 0.9);
});

check('getProfitView：成本项恰好 5 项时全部展示', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 1, name: '房租', amount: 30 }];
    d.days = 30;
    d.products = [
      {
        id: 'x',
        name: 'x',
        materials: [
          { name: 'a', amount: 1 },
          { name: 'b', amount: 2 },
          { name: 'c', amount: 3 },
          { name: 'd', amount: 4 }
        ],
        materialCost: 10,
        lossRate: 0,
        price: 20,
        sales: 10,
        pricingPlans: []
      }
    ];
    return d;
  });
  const v = domain.getProfitView();
  // 材料 = 10+20+30+40=100，固定成本 = 1，总成本 = 101
  assert.strictEqual(v.analysis.totalCostText, '￥101.00');
  assert.strictEqual(v.analysis.costItems.length, 5);
  assert.deepStrictEqual(v.analysis.costItems.map((i) => i.name), ['d', 'c', 'b', 'a', '固定成本']);
});

check('getProfitView：全部成本项单独展示，不合并为其他', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 1, name: '房租', amount: 30 }];
    d.days = 30;
    d.products = [
      {
        id: 'x',
        name: 'x',
        materials: [
          { name: 'a', amount: 1 },
          { name: 'b', amount: 2 },
          { name: 'c', amount: 3 },
          { name: 'd', amount: 4 },
          { name: 'e', amount: 5 },
          { name: 'f', amount: 6 }
        ],
        materialCost: 21,
        lossRate: 0,
        price: 30,
        sales: 10,
        pricingPlans: []
      }
    ];
    return d;
  });
  const v = domain.getProfitView();
  // 材料 = 10+20+30+40+50+60=210，固定成本 = 1，总成本 = 211
  assert.strictEqual(v.analysis.totalCostText, '￥211.00');
  assert.strictEqual(v.analysis.costItems.length, 7);
  assert.deepStrictEqual(
    v.analysis.costItems.map((i) => i.name),
    ['f', 'e', 'd', 'c', 'b', 'a', '固定成本']
  );
  assert.strictEqual(v.analysis.costItems[5].amountText, '￥10.00');
  assert.strictEqual(v.analysis.costItems[6].amountText, '￥1.00');
  assert.strictEqual(
    v.analysis.costItems.some((i) => i.name === '其他'),
    false,
    '不得出现「其他」合并项'
  );
});

check('getProfitView：成本项超过 12 项时保留前 11 项并合并其他', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 1, name: '房租', amount: 30 }];
    d.days = 30;
    d.products = [
      {
        id: 'x',
        name: 'x',
        materials: Array.from({ length: 13 }, (_, i) => ({
          name: `m${i + 1}`,
          amount: i + 1
        })),
        materialCost: 91,
        lossRate: 0,
        price: 30,
        sales: 10,
        pricingPlans: []
      }
    ];
    return d;
  });
  const v = domain.getProfitView();
  const items = v.analysis.costItems;
  // 13 个材料 + 固定成本 = 14 项，超出上限后保留 11 项 + 其他
  assert.strictEqual(items.length, APP_CONFIG.pie.maxSlices);
  assert.strictEqual(items[0].name, 'm13');
  assert.strictEqual(items[10].name, 'm3');
  assert.strictEqual(items[11].name, APP_CONFIG.pie.otherLabel);
  // 其他 = m2(20) + m1(10) + 固定成本(1) = 31
  assert.strictEqual(items[11].amountText, '￥31.00');
  assert.strictEqual(items[11].color, APP_CONFIG.pie.otherColor);
  assert.strictEqual(
    items.some((i) => i.name === 'm2' || i.name === 'm1'),
    false,
    '超出上限的成本项应并入「其他」'
  );
});

check('updateProductSales：不存在的产品抛 NOT_FOUND', () => {
  store.clear();
  assert.throws(
    () => domain.updateProductSales('nope', { sales: 1 }),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('archiveDailyRecord：入库并登记当前操作文档', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.updateProductSales(id, { sales: 5 });
  const rec = domain.archiveDailyRecord('table', 0).record;
  const data = store.get();
  assert.strictEqual(data.history.length, 1);
  assert.strictEqual(data.history[0].id, rec.id);
  assert.strictEqual(data.history[0].totalQty, 5);
  assert.strictEqual(data.activeDocId, rec.id);
  // 文档模型：归档即保存当前文档，不再清零销量
  assert.strictEqual(data.products[0].sales, 5);
  assert.strictEqual('discountSales' in data.products[0], false);
});

check('archiveDailyRecord：保存商品成本/价格/销量与店面成本快照', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 'rent', name: '房租', amount: 300 }];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = [
      {
        id: 'p1',
        name: '包子',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 7,
        pricingPlans: []
      }
    ];
    return d;
  });

  const rec = domain.archiveDailyRecord('table', 0).record;
  const saved = store.get().history[0];
  assert.ok(saved.snapshot, '归档记录必须包含快照');
  assert.strictEqual(saved.snapshot.products.length, 1);
  assert.strictEqual(saved.snapshot.products[0].name, '包子');
  assert.strictEqual(saved.snapshot.products[0].materialCost, 0.5);
  assert.strictEqual(saved.snapshot.products[0].price, 2);
  assert.strictEqual(saved.snapshot.products[0].sales, 7);
  assert.strictEqual(saved.snapshot.expenses[0].name, '房租');
  assert.strictEqual(saved.snapshot.expenses[0].amount, 300);
  assert.strictEqual(saved.snapshot.days, 30);
  assert.strictEqual(saved.snapshot.estimatedDailyOutput, 100);
  assert.strictEqual(rec.snapshot.products[0].sales, 7);
  // 文档模型：归档只保存快照，不清零当前销量
  assert.strictEqual(store.get().products[0].sales, 7);
});

check('getHistoryDetail：按快照还原商品与店面成本明细', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 'rent', name: '房租', amount: 300 }];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = [
      {
        id: 'p1',
        name: '包子',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 7,
        pricingPlans: []
      }
    ];
    return d;
  });

  const rec = domain.archiveDailyRecord('table', 0).record;
  const detail = domain.getHistoryDetail(rec.id);
  assert.strictEqual(detail.hasSnapshot, true);
  assert.strictEqual(detail.date, rec.date);
  assert.strictEqual(detail.legacyTip, '');
  assert.strictEqual(detail.products.length, 1);
  assert.strictEqual(detail.products[0].name, '包子');
  assert.strictEqual(detail.products[0].costText, '成本 ￥0.50');
  assert.strictEqual(detail.products[0].priceText, '售价 ￥2.00');
  assert.strictEqual(detail.products[0].qtyText, '销量 7 件');
  assert.strictEqual(detail.products[0].revenueText, '营业额 ￥14.00');
  assert.strictEqual(detail.products[0].grossText, '毛利 +￥10.50');
  assert.strictEqual(detail.expenses.length, 1);
  assert.strictEqual(detail.expenses[0].name, '房租');
  assert.strictEqual(detail.expenses[0].amountText, '￥300.00/月');
  assert.strictEqual(detail.expenseTotalText, '￥300.00/月');
  assert.strictEqual(detail.metrics.length, 6);
  assert.strictEqual(detail.metrics[0].value, '￥14.00');
});

check('getHistoryDetail：旧记录无快照时降级为汇总且不报错', () => {
  store.clear();
  store.update((d) => {
    d.history = [
      {
        id: 'legacy',
        date: '2026-01-01',
        revenue: 10,
        netProfit: 2,
        dailyFixed: 1,
        variableCost: 7,
        breakeven: 5,
        mode: 'table',
        totalQty: 3
      }
    ];
    return d;
  });

  const detail = domain.getHistoryDetail('legacy');
  assert.strictEqual(detail.hasSnapshot, false);
  assert.strictEqual(detail.products.length, 0);
  assert.strictEqual(detail.expenses.length, 0);
  assert.ok(detail.legacyTip.length > 0);
  assert.strictEqual(detail.metrics[0].value, '￥10.00');
  assert.strictEqual(detail.metrics[4].value, '￥5.00');
});

check('getHistoryDetail：记录不存在抛 NOT_FOUND', () => {
  store.clear();
  assert.throws(
    () => domain.getHistoryDetail('missing'),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('loadHistorySimulation：完整恢复快照并合并当前目录', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 'rent', name: '房租', amount: 300 }];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.targetMargin = 0.2;
    d.products = [
      {
        id: 'p1',
        name: '包子',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 7,
        pricingPlans: []
      }
    ];
    return d;
  });

  const rec = domain.archiveDailyRecord('table', 0).record;
  store.update((d) => {
    d.products[0].price = 9;
    d.products[0].materialCost = 3;
    d.products[0].sales = 2;
    d.products.push({
      id: 'p2',
      name: '新馒头',
      batch: { output: 0, materials: [] },
      unitMaterials: [],
      lossRate: 0,
      materialCost: 0.2,
      price: 1,
      sales: 5,
      pricingPlans: []
    });
    d.expenses = [{ id: 'power', name: '电费', amount: 99 }];
    d.days = 20;
    d.estimatedDailyOutput = 50;
    d.targetMargin = 0.4;
    return d;
  });

  const result = domain.loadHistorySimulation(rec.id);
  assert.strictEqual(result.id, rec.id);
  assert.strictEqual(result.date, rec.date);
  assert.strictEqual(result.restoredCount, 1);
  assert.strictEqual(result.createdCount, 0);
  assert.strictEqual(result.zeroedCount, 1);
  assert.strictEqual(result.expenseCount, 1);

  const data = store.get();
  const p1 = data.products.find((p) => p.id === 'p1');
  const p2 = data.products.find((p) => p.id === 'p2');
  assert.strictEqual(p1.price, 2);
  assert.strictEqual(p1.materialCost, 0.5);
  assert.strictEqual(p1.sales, 7);
  assert.strictEqual(p2.sales, 0);
  assert.deepStrictEqual(data.expenses.map((e) => e.name), ['房租']);
  assert.strictEqual(data.expenses[0].amount, 300);
  assert.strictEqual(data.days, 30);
  assert.strictEqual(data.estimatedDailyOutput, 100);
  assert.strictEqual(data.targetMargin, 0.2);
});

check('loadHistorySimulation：快照中已删除产品会被重建', () => {
  store.clear();
  store.update((d) => {
    d.products = [
      {
        id: 'p1',
        name: '包子',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 5,
        pricingPlans: []
      }
    ];
    return d;
  });
  const rec = domain.archiveDailyRecord('table', 0).record;
  store.update((d) => {
    d.products = [];
    return d;
  });

  const result = domain.loadHistorySimulation(rec.id);
  assert.strictEqual(result.restoredCount, 0);
  assert.strictEqual(result.createdCount, 1);
  assert.strictEqual(result.zeroedCount, 0);
  const data = store.get();
  assert.strictEqual(data.products.length, 1);
  assert.strictEqual(data.products[0].id, 'p1');
  assert.strictEqual(data.products[0].sales, 5);
});

check('loadHistorySimulation：旧记录无快照抛 VALIDATION_FAILED', () => {
  store.clear();
  store.update((d) => {
    d.history = [
      {
        id: 'legacy',
        date: '2026-01-01',
        revenue: 10,
        netProfit: 2,
        dailyFixed: 1,
        variableCost: 7,
        breakeven: 5,
        mode: 'table',
        totalQty: 3
      }
    ];
    return d;
  });
  assert.throws(
    () => domain.loadHistorySimulation('legacy'),
    (e) => e.code === errors.ErrorCode.ValidationFailed
  );
});

check('loadHistorySimulation：记录不存在抛 NOT_FOUND', () => {
  store.clear();
  assert.throws(
    () => domain.loadHistorySimulation('missing'),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('storage：activeDocId 缺失时归一化为 undefined', () => {
  store.clear();
  const data = store.get();
  assert.strictEqual(data.activeDocId, undefined);
});

check('storage：activeDocId 指向不存在的记录时归一化为 undefined', () => {
  store.clear();
  store.update((d) => {
    d.activeDocId = 'ghost';
    return d;
  });
  assert.strictEqual(store.get().activeDocId, undefined);
});

check('storage：activeDocId 指向有效记录时原样保留', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  const data = store.get();
  assert.strictEqual(String(data.activeDocId), String(rec.id));
});

check('archiveDailyRecord：同日再次归档覆盖原记录并保留位置', () => {
  store.clear();
  const first = domain.archiveDailyRecord('table', 0);
  assert.strictEqual(first.overwritten, false);
  const second = domain.archiveDailyRecord('table', 0);
  assert.strictEqual(second.overwritten, true);
  assert.strictEqual(String(second.record.id), String(first.record.id));
  assert.strictEqual(second.record.date, first.record.date);
  const data = store.get();
  assert.strictEqual(data.history.length, 1);
  assert.strictEqual(String(data.activeDocId), String(first.record.id));
});

check('archiveDailyRecord：当前文档被载入后归档覆盖该文档', () => {
  store.clear();
  const older = domain.archiveDailyRecord('table', 0).record;
  const other = domain.archiveDailyRecord('table', 0).record;
  assert.strictEqual(String(other.id), String(older.id));

  const data = store.get();
  assert.strictEqual(data.history.length, 1);
});

check('loadHistorySimulation：载入后成为当前操作文档', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  store.update((d) => {
    d.activeDocId = undefined;
    return d;
  });
  const result = domain.loadHistorySimulation(rec.id);
  assert.strictEqual(result.id, rec.id);
  const data = store.get();
  assert.strictEqual(String(data.activeDocId), String(rec.id));
});

check('createNewDocument：清零销量但保留产品与固定成本', () => {
  store.clear();
  domain.archiveDailyRecord('table', 0);
  const before = store.get();
  const salesBefore = before.products[0].sales;

  const view = domain.createNewDocument();
  const data = store.get();
  assert.strictEqual(data.activeDocId, undefined);
  assert.strictEqual(data.products.length, before.products.length);
  assert.strictEqual(data.products[0].name, before.products[0].name);
  assert.strictEqual(data.products[0].price, before.products[0].price);
  assert.strictEqual(data.expenses.length, before.expenses.length);
  data.products.forEach((product) => {
    assert.strictEqual(product.sales, 0);
  });
  assert.strictEqual(typeof view.docStatusText, 'string');
  assert.strictEqual(view.hasActiveDoc, false);
  assert.ok(salesBefore >= 0);
});

check('removeHistoryRecord：删除归档并把当前文档置空', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  const remaining = domain.removeHistoryRecord(rec.id);
  assert.strictEqual(remaining, 0);
  const data = store.get();
  assert.strictEqual(data.history.length, 0);
  assert.strictEqual(data.activeDocId, undefined);
});

check('removeHistoryRecord：不存在的记录抛 NOT_FOUND', () => {
  store.clear();
  assert.throws(
    () => domain.removeHistoryRecord('missing'),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('getDocumentPickerView：列出归档文档并标记当前文档', () => {
  store.clear();
  const view = domain.getDocumentPickerView();
  assert.strictEqual(view.title, APP_CONFIG.document.pickerTitle);
  assert.strictEqual(view.createText, APP_CONFIG.document.createText);
  assert.strictEqual(view.loadText, APP_CONFIG.document.loadText);
  assert.deepStrictEqual(view.documents, []);

  const rec = domain.archiveDailyRecord('table', 0).record;
  const after = domain.getDocumentPickerView();
  assert.strictEqual(after.documents.length, 1);
  assert.strictEqual(String(after.documents[0].id), String(rec.id));
  assert.strictEqual(after.documents[0].date, rec.date);
  assert.strictEqual(after.documents[0].active, true);
  assert.strictEqual(after.documents[0].hasSnapshot, true);
});

check('getSaleView：返回当前文档状态文案', () => {
  store.clear();
  const draft = domain.getSaleView('table', 0);
  assert.strictEqual(draft.hasActiveDoc, false);
  assert.strictEqual(draft.docStatusText, APP_CONFIG.document.draftText);

  const rec = domain.archiveDailyRecord('table', 0).record;
  const active = domain.getSaleView('table', 0);
  assert.strictEqual(active.hasActiveDoc, true);
  assert.strictEqual(active.docStatusText, APP_CONFIG.document.activeTemplate.replace('{date}', rec.date));
});

check('storage：历史快照深拷贝，外部修改不污染仓库', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.updateProductSales(id, { sales: 5 });
  domain.archiveDailyRecord('table', 0);

  const first = store.get();
  first.history[0].snapshot.products[0].sales = 999;
  first.history[0].snapshot.expenses[0].amount = 999;

  const second = store.get();
  assert.strictEqual(second.history[0].snapshot.products[0].sales, 5);
  assert.strictEqual(second.history[0].snapshot.expenses[0].amount, 3000);
});

check('getProductListView：按毛利率健康阈值显示徽标', () => {
  store.clear();
  const list = domain.getProductListView();
  assert.strictEqual(list.length, 3);
  // 鲜肉大包：2 项直接成本、毛利率 64.8% → 低于 75% 健康线
  assert.strictEqual(list[0].badgeText, APP_CONFIG.productList.health.lowMarginBadge);
  assert.strictEqual(list[0].badgeClass, 'red');
  // 红糖馒头：1 项直接成本、毛利率 76% → 高于 75% 健康线
  assert.strictEqual(list[1].badgeText, APP_CONFIG.productList.health.healthyBadge);
  assert.strictEqual(list[1].badgeClass, 'green');
  // 豆浆：1 项直接成本、毛利率 74% → 低于 75% 健康线
  assert.strictEqual(list[2].badgeText, APP_CONFIG.productList.health.lowMarginBadge);
  assert.strictEqual(list[2].badgeClass, 'red');
  assert.ok(list[0].line1.includes('真实全成本'));
});

check('getProductListView：直接成本项 ≤ 2 时健康线为毛利率 75%（须严格高于）', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '两项高毛利',
    price: 4,
    batch: { output: '', materials: [] },
    unitMaterials: [
      { name: '材料A', amount: '0.49' },
      { name: '材料B', amount: '0.49' }
    ],
    lossRate: 0
  });
  let view = domain.getProductListView().filter((item) => item.name === '两项高毛利')[0];
  // (4 − 0.98) ÷ 4 = 75.5% → 健康
  assert.strictEqual(view.badgeText, APP_CONFIG.productList.health.healthyBadge);
  assert.strictEqual(view.badgeClass, 'green');

  domain.saveProduct({
    editId: '',
    name: '两项边界',
    price: 4,
    batch: { output: '', materials: [] },
    unitMaterials: [
      { name: '材料A', amount: '0.4' },
      { name: '材料B', amount: '0.6' }
    ],
    lossRate: 0
  });
  view = domain.getProductListView().filter((item) => item.name === '两项边界')[0];
  // (4 − 1) ÷ 4 = 75% → 不算健康（刚好等于阈值）
  assert.strictEqual(view.badgeText, APP_CONFIG.productList.health.lowMarginBadge);
  assert.strictEqual(view.badgeClass, 'red');
});

check('getProductListView：直接成本项超过 2 时健康线为毛利率 60%（须严格高于）', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '三项达标',
    price: 4,
    batch: { output: '', materials: [] },
    unitMaterials: [
      { name: '材料A', amount: '0.52' },
      { name: '材料B', amount: '0.52' },
      { name: '材料C', amount: '0.52' }
    ],
    lossRate: 0
  });
  let view = domain.getProductListView().filter((item) => item.name === '三项达标')[0];
  // (4 − 1.56) ÷ 4 = 61% → 健康
  assert.strictEqual(view.badgeText, APP_CONFIG.productList.health.healthyBadge);
  assert.strictEqual(view.badgeClass, 'green');

  domain.saveProduct({
    editId: '',
    name: '三项边界',
    price: 4,
    batch: { output: '', materials: [] },
    unitMaterials: [
      { name: '材料A', amount: '0.54' },
      { name: '材料B', amount: '0.53' },
      { name: '材料C', amount: '0.53' }
    ],
    lossRate: 0
  });
  view = domain.getProductListView().filter((item) => item.name === '三项边界')[0];
  // (4 − 1.6) ÷ 4 = 60% → 不算健康（刚好等于阈值）
  assert.strictEqual(view.badgeText, APP_CONFIG.productList.health.lowMarginBadge);
  assert.strictEqual(view.badgeClass, 'red');
});

check('getProductDraft：新建草稿有一条空批次行、无单件行', () => {
  store.clear();
  const d = domain.getProductDraft();
  assert.strictEqual(d.editId, '');
  assert.strictEqual(d.batchMaterials.length, 1);
  assert.strictEqual(d.batchMaterials[0].name, '');
  assert.strictEqual(d.batchMaterials[0].amount, '');
  assert.strictEqual(d.unitMaterials.length, 0);
  assert.strictEqual(d.batchOutput, '');
  assert.strictEqual(d.unitOpen, false);
  assert.strictEqual(d.price, '2.50');
  // 新建产品仍预填默认损耗率 3%（只有用户清空/填错时才回落 0）
  assert.strictEqual(d.lossRate, '3');
});

check('getProductDraft：编辑草稿载入单件成本并自动展开', () => {
  store.clear();
  const id = store.get().products[0].id;
  const d = domain.getProductDraft(id);
  assert.strictEqual(d.name, '鲜肉大包 (个)');
  assert.strictEqual(d.unitMaterials.length, 2);
  assert.strictEqual(d.batchMaterials.length, 0);
  assert.strictEqual(d.batchOutput, '');
  assert.strictEqual(d.unitOpen, true);
});

check('getProductDraft：不存在的 ID 抛 NOT_FOUND', () => {
  assert.throws(
    () => domain.getProductDraft('nope'),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('getPricingPreview：毛利率低于目标毛利率时标红', () => {
  store.clear();
  // 成本 0.85、售价 0.5 → 毛利率为负，低于目标毛利率 60%
  const p = domain.getPricingPreview(0.85, 0.5);
  assert.strictEqual(p.grossMarginClass, 'danger');
  assert.strictEqual(p.targetGrossMarginText, '60%');
});

check('getPricingPreview：毛利率达到目标时正常显示', () => {
  store.clear();
  // 成本 0.85、售价 3 → 毛利率 71.67% ≥ 60%
  const p = domain.getPricingPreview(0.85, 3);
  assert.strictEqual(p.grossMarginClass, 'highlight');
});

check('getPricingPreview：建议售价按目标毛利率倒推并向上取整到 0.5 元', () => {
  store.clear();
  // 0.85 ÷ (1 − 0.6) = 2.125 → 向上取整到 2.5
  const p = domain.getPricingPreview(0.85, 0);
  assert.strictEqual(p.suggest, '￥2.50');
});

check('getProductDraft：弹窗文案含目标毛利率且无重复百分号', () => {
  store.clear();
  const draft = domain.getProductDraft();
  assert.ok(draft.texts.suggestPriceTitle.indexOf('60%') >= 0);
  assert.ok(draft.texts.suggestPriceTitle.indexOf('%%') < 0);
  assert.ok(draft.texts.suggestPriceHint.indexOf('%%') < 0);
  assert.ok(draft.texts.suggestPriceRowLabel.indexOf('60%') >= 0);
  assert.ok(draft.texts.suggestPriceRowLabel.indexOf('%%') < 0);
});

check('saveProduct：新建产品生效', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '手工馒头',
    price: 2.5,
    materials: [{ name: '面粉', amount: 0.6 }],
    lossRate: '3'
  });
  const data = store.get();
  assert.strictEqual(data.products.length, 4);
  assert.strictEqual(data.products[3].name, '手工馒头');
  assert.strictEqual(data.products[3].materialCost, 0.62);
  assert.strictEqual(data.products[3].lossRate, 0.03);
  assert.strictEqual(data.products[3].sales, 0);
  assert.strictEqual('discountSales' in data.products[3], false);
  assert.strictEqual('discountRate' in data.products[3], false);
});

check('saveProduct：更新产品价格', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.saveProduct({
    editId: String(id),
    name: '鲜肉大包 (个)',
    price: 3,
    materials: [{ name: '面粉', amount: 0.35 }, { name: '猪肉', amount: 0.5 }]
  });
  assert.strictEqual(store.get().products[0].price, 3);
});

check('saveProduct：未传损耗率按 0 保存，不隐式加 3%', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '无损耗品',
    price: 2,
    unitMaterials: [{ name: '面粉', amount: 0.6 }]
  });
  const p = store.get().products[3];
  assert.strictEqual(p.lossRate, 0);
  assert.strictEqual(p.materialCost, 0.6);
});

check('getDirectCostPreview：批次 + 单件实时预览，显式 3% 损耗', () => {
  store.clear();
  const p = domain.getDirectCostPreview({
    batchOutput: '20',
    batchMaterials: [
      { name: '面粉', amount: '10' },
      { name: '红糖', amount: '6' },
      { name: '大枣', amount: '10' }
    ],
    unitMaterials: [{ name: '包装袋', amount: '0.01' }],
    lossRate: '3'
  });
  assert.strictEqual(p.materialCost, 1.35);
  assert.strictEqual(p.lossRateText, '3%');
  assert.ok(p.batchTotalText.indexOf('26.00') >= 0);
  assert.ok(p.batchPerUnitText.indexOf('1.30') >= 0);
  assert.ok(p.baseCostText.indexOf('1.31') >= 0);
  assert.ok(p.lossAmountText.indexOf('0.04') >= 0);
  assert.ok(p.materialCostText.indexOf('1.35') >= 0);
  assert.strictEqual(p.batchActive, true);
});

check('getDirectCostPreview：损耗率填 0 时按无损耗计算', () => {
  store.clear();
  const p = domain.getDirectCostPreview({
    batchOutput: '20',
    batchMaterials: [{ name: '面粉', amount: '26' }],
    unitMaterials: [{ name: '包装袋', amount: '0.01' }],
    lossRate: '0'
  });
  assert.strictEqual(p.materialCost, 1.31);
  assert.strictEqual(p.lossRateText, '0%');
  assert.ok(p.lossAmountText.indexOf('0.00') >= 0);
});

check('getDirectCostPreview：损耗率留空或填错回落 0，不按 3% 折算', () => {
  store.clear();
  const input = {
    batchOutput: '20',
    batchMaterials: [{ name: '面粉', amount: '26' }],
    unitMaterials: [{ name: '包装袋', amount: '0.01' }]
  };
  const empty = domain.getDirectCostPreview(Object.assign({}, input, { lossRate: '' }));
  assert.strictEqual(empty.materialCost, 1.31);
  assert.strictEqual(empty.lossRateText, '0%');
  assert.ok(empty.lossAmountText.indexOf('0.00') >= 0);

  const invalid = domain.getDirectCostPreview(Object.assign({}, input, { lossRate: 'abc' }));
  assert.strictEqual(invalid.materialCost, 1.31);
  assert.strictEqual(invalid.lossRateText, '0%');

  const negative = domain.getDirectCostPreview(Object.assign({}, input, { lossRate: '-5' }));
  assert.strictEqual(negative.materialCost, 1.31);
  assert.strictEqual(negative.lossRateText, '0%');
});

check('getDirectCostPreview：产量为空时只计单件成本', () => {
  store.clear();
  const p = domain.getDirectCostPreview({
    batchOutput: '',
    batchMaterials: [{ name: '面粉', amount: '10' }],
    unitMaterials: [{ name: '包装袋', amount: '0.01' }]
  });
  assert.strictEqual(p.materialCost, 0.01);
  assert.strictEqual(p.batchActive, false);
});

check('getDirectCostPreview：空入参不抛错且成本为 0', () => {
  const p = domain.getDirectCostPreview({});
  assert.strictEqual(p.materialCost, 0);
  assert.strictEqual(p.materialCostText, '￥0.00');
});

check('saveProduct：批次录入换算单件直接成本', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '红糖馒头',
    price: 2,
    batch: {
      output: '20',
      materials: [
        { name: '面粉', amount: '10' },
        { name: '红糖', amount: '6' },
        { name: '大枣', amount: '10' }
      ]
    },
    unitMaterials: [{ name: '包装袋', amount: '0.01' }],
    lossRate: '3'
  });
  const products = store.get().products;
  const p = products[products.length - 1];
  assert.strictEqual(p.materialCost, 1.35);
  assert.strictEqual(p.lossRate, 0.03);
  assert.strictEqual(p.batch.output, 20);
  assert.strictEqual(p.batch.materials.length, 3);
  assert.strictEqual(p.unitMaterials.length, 1);
  assert.strictEqual('materials' in p, false);
});

check('saveProduct：空行与 0 金额被剔除，名称回落默认值', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '   ',
    price: '3',
    batch: {
      output: '0',
      materials: [
        { name: '', amount: '' },
        { name: '面粉', amount: '0' }
      ]
    },
    unitMaterials: [{ name: '', amount: '' }]
  });
  const products = store.get().products;
  const p = products[products.length - 1];
  assert.strictEqual(p.name, '新品');
  assert.strictEqual(p.batch.materials.length, 0);
  assert.strictEqual(p.unitMaterials.length, 0);
  assert.strictEqual(p.materialCost, 0);
});

check('getProductListView：批次产品展示批次摘要行', () => {
  store.clear();
  domain.saveProduct({
    editId: '',
    name: '红糖馒头',
    price: 2,
    batch: { output: '20', materials: [{ name: '面粉', amount: '26' }] },
    unitMaterials: []
  });
  const list = domain.getProductListView();
  const view = list.filter((item) => item.name === '红糖馒头')[0];
  assert.strictEqual(view.hasLine4, true);
  assert.ok(view.line4.indexOf('20') >= 0);
  assert.ok(view.line4.indexOf('26.00') >= 0);
  assert.strictEqual(list[0].hasLine4, false);
});

check('getProductListView：展示毛利行与净利参考行', () => {
  store.clear();
  const list = domain.getProductListView();
  const view = list[0];
  // 鲜肉大包：售价 2.50、直接材料成本 0.88 → 毛利 1.62，毛利率 64.8%
  assert.ok(view.line2.indexOf('毛利') >= 0);
  assert.ok(view.line2.indexOf('1.62') >= 0);
  assert.ok(view.line2.indexOf('64.8%') >= 0);
  // 净利参考行：全成本 = 0.88 + 0.68 = 1.56 → 净利 0.94，净利率 37.6%
  assert.ok(view.line3.indexOf('净利') >= 0);
  assert.ok(view.line3.indexOf('0.94') >= 0);
  assert.ok(view.line3.indexOf('37.6%') >= 0);
  assert.ok(view.line3.indexOf('参考') >= 0);
});

check('removeProduct：删除生效', () => {
  store.clear();
  const id = store.get().products[0].id;
  domain.removeProduct(id);
  assert.strictEqual(store.get().products.length, 2);
});

check('removeProduct：不存在的产品抛 NOT_FOUND', () => {
  assert.throws(
    () => domain.removeProduct('nope'),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('getCvpChartView：整店本量利图按销量加权并给出保本点', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 'e1', name: '房租', amount: 7000 }];
    d.days = 30;
    d.estimatedDailyOutput = 400;
    d.products = [
      {
        id: 'a',
        name: '大包',
        materials: [{ name: '面粉', amount: 0.85 }],
        materialCost: 0.85,
        lossRate: 0,
        price: 2.5,
        sales: 200,
        pricingPlans: []
      },
      {
        id: 'b',
        name: '馒头',
        materials: [{ name: '面粉', amount: 0.35 }],
        materialCost: 0.35,
        lossRate: 0,
        price: 1.5,
        sales: 150,
        pricingPlans: []
      }
    ];
    return d;
  });
  const v = domain.getCvpChartView();
  assert.strictEqual(v.visible, true);
  // 加权单价 = (200×2.5 + 150×1.5) ÷ 350 = 2.07
  assert.strictEqual(v.unitPrice, 2.07);
  // 加权单位变动成本 = (200×0.85 + 150×0.35) ÷ 350 = 0.64
  assert.strictEqual(v.unitVariableCost, 0.64);
  // 每日固定成本 = 7000 ÷ 30 = 233.33；边际贡献 1.43 → 保本 ceil(233.33/1.43) = 164 件
  assert.strictEqual(v.dailyFixedCost, 233.33);
  assert.strictEqual(v.breakevenQty, 164);
  assert.strictEqual(v.breakevenRevenue, 339.48);
  assert.strictEqual(v.hasBreakeven, true);
  assert.strictEqual(v.currentQty, 350);
  assert.strictEqual(v.currentRevenue, 725);
  // 图例含总收入、总成本、当前销量
  assert.deepStrictEqual(
    v.legends.map((l) => l.label),
    ['总收入', '总成本', '当前销量']
  );
  // 指标含保本销量、保本营收、加权平均单价等
  const labels = v.metrics.map((m) => m.label);
  assert.ok(labels.includes('保本销量'));
  assert.ok(labels.includes('保本营收'));
  assert.ok(labels.includes('加权平均单价'));
  assert.ok(labels.includes('单位变动成本'));
  assert.ok(labels.includes('单位边际贡献'));
  assert.ok(labels.includes('当前销量'));
  assert.ok(labels.includes('当前净利'));
});

check('getCvpChartView：无销量时不可展示且提供引导入口', () => {
  store.clear();
  const v = domain.getCvpChartView();
  assert.strictEqual(v.visible, false);
  assert.ok(v.emptyText.length > 0);
  assert.strictEqual(v.emptyActionText, '去录入销量');
  assert.strictEqual(v.emptyActionUrl, APP_CONFIG.ui.salePath);
});

check('getProductCvpChartView：单品独自承担全部每日固定成本', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 'e1', name: '房租', amount: 3000 }];
    d.days = 30;
    d.estimatedDailyOutput = 400;
    d.products = [
      {
        id: 'a',
        name: '大包',
        materials: [{ name: '面粉', amount: 0.85 }],
        materialCost: 0.85,
        lossRate: 0,
        price: 2.5,
        sales: 200,
        pricingPlans: []
      }
    ];
    return d;
  });
  const v = domain.getProductCvpChartView('a');
  assert.strictEqual(v.visible, true);
  assert.strictEqual(v.sectionTitle, '大包');
  // 每日固定成本 = 3000 ÷ 30 = 100，单品全部承担
  assert.strictEqual(v.dailyFixedCost, 100);
  assert.strictEqual(v.unitPrice, 2.5);
  assert.strictEqual(v.unitVariableCost, 0.85);
  // 边际贡献 1.65 → 保本 ceil(100/1.65) = 61 件
  assert.strictEqual(v.breakevenQty, 61);
  assert.strictEqual(v.currentRevenue, 500);
  // 当前净利 = 500 − 200×0.85 − 100 = 230
  assert.strictEqual(v.currentProfit, 230);
});

check('getProductCvpChartView：产品不存在抛 NOT_FOUND', () => {
  store.clear();
  assert.throws(
    () => domain.getProductCvpChartView('nope'),
    (e) => e.code === errors.ErrorCode.NotFound
  );
});

check('getProfitView：本量利图视图契约齐备', () => {
  store.clear();
  const v = domain.getProfitView();
  assert.ok(v.cvp);
  assert.strictEqual(v.cvp.title, '本量利分析');
  assert.strictEqual(v.cvp.sectionTitle, '整体保本点');
  assert.strictEqual(v.cvp.visible, false);
  assert.strictEqual(v.cvp.hasBreakeven, false);
  assert.ok(v.cvp.note.length > 0);
  assert.ok(v.cvp.noBreakevenText.length > 0);
});

check('getProfitView：返回完整视图契约', () => {
  store.clear();
  const v = domain.getProfitView();
  assert.strictEqual('accordionOpen' in v, false);
  assert.strictEqual('accordionArrow' in v, false);
  assert.strictEqual('expenses' in v, false);
  assert.strictEqual('dailyFixedText' in v, false);
  assert.strictEqual('monthlyFixedText' in v, false);
  assert.strictEqual(v.historyEmpty, true);
  assert.strictEqual(v.analysis.visible, false);
  assert.strictEqual(v.analysis.title, '成本分布');
  assert.strictEqual(v.analysis.emptyText, '暂无销量，先去「盈利模拟」录入销量查看成本分布');
  assert.strictEqual(v.analysis.margins.grossLabel, '毛利率');
  assert.strictEqual(v.analysis.margins.grossText, '0.0%');
  assert.strictEqual(v.analysis.margins.netLabel, '净利率');
  assert.strictEqual(v.analysis.margins.netText, '0.0%');
  assert.strictEqual(v.analysis.netProfitLabel, '净利');
  assert.strictEqual(v.analysis.revenueLabel, '营收');
  assert.strictEqual(v.analysis.costTitle, '成本项明细');
  assert.strictEqual(v.analysis.centerLabel, '总成本');
  assert.strictEqual(v.margins.grossText, '0.0%');
  assert.strictEqual(v.margins.netText, '0.0%');
  assert.deepStrictEqual(v.analysis.costItems, []);
});

check('getExpenseView：固定成本视图契约', () => {
  store.clear();
  const v = domain.getExpenseView(true);
  assert.strictEqual(v.accordionOpen, true);
  assert.strictEqual(v.accordionArrow, '收起 ▲');
  assert.strictEqual(v.expenses.length, 5);
  assert.strictEqual(v.days, '30');
  assert.strictEqual(v.estimatedDailyOutput, '400');
  assert.strictEqual(v.dailyFixedText, '￥273.33');
  assert.strictEqual(v.monthlyFixedText, '￥8,200.00');
  assert.strictEqual('history' in v, false);
});

check('getProfitView：利润分布视图契约齐备', () => {
  store.clear();
  const v = domain.getProfitView();
  const d = v.distribution;
  assert.strictEqual(d.visible, false);
  assert.strictEqual(d.title, '利润分布');
  assert.strictEqual(d.sectionTitle, '各产品利润占比');
  assert.strictEqual(d.centerLabel, '总利润');
  assert.deepStrictEqual(d.slices, []);
  assert.strictEqual(d.lossEmpty, true);
  assert.strictEqual(d.lossEmptyText, '暂无亏损产品');
  assert.ok(d.emptyText.length > 0);
  assert.ok(d.emptyActionText.length > 0);
  assert.strictEqual(d.emptyActionUrl, APP_CONFIG.ui.salePath);
  assert.ok(d.note.length > 0);
});

check('getProfitDistributionView：按销量算出各产品净利并按占比排序', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [{ id: 1, name: '房租', amount: 300 }];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = [
      {
        id: 'a',
        name: '大包',
        materials: [{ name: '面粉', amount: 0.35 }],
        materialCost: 0.35,
        lossRate: 0,
        price: 3,
        sales: 10,
        pricingPlans: []
      },
      {
        id: 'b',
        name: '馒头',
        materials: [{ name: '面粉', amount: 0.35 }],
        materialCost: 0.35,
        lossRate: 0,
        price: 2,
        sales: 20,
        pricingPlans: []
      }
    ];
    return d;
  });
  const d = domain.getProfitDistributionView();
  assert.strictEqual(d.visible, true);
  assert.strictEqual(d.slices.length, 2);
  // 每日固定成本 = 300/30 = 10；分摊 = 10/100 = 0.1
  // 大包：营收 30，成本 3.5+1 = 4.5，净利 25.5
  // 馒头：营收 40，成本 7+2 = 9，净利 31
  assert.strictEqual(d.slices[0].name, '馒头');
  assert.strictEqual(d.slices[0].amountText, '￥31.00');
  assert.strictEqual(d.slices[0].key, 'b');
  assert.strictEqual(d.slices[1].name, '大包');
  assert.strictEqual(d.slices[1].amountText, '￥25.50');
  assert.strictEqual(d.slices[1].key, 'a');
  assert.strictEqual(d.totalProfitText, '￥56.50');
  assert.strictEqual(d.centerValue, '￥56.50');
  // 馒头占比 = 31 / 56.5 = 54.87%
  assert.strictEqual(d.slices[0].percentText, '54.9%');
  assert.strictEqual(d.lossEmpty, true);
});

check('getProfitDistributionView：亏损产品排除出饼图并单独列出', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = [
      {
        id: 'a',
        name: '赚钱的',
        materials: [],
        materialCost: 0.5,
        lossRate: 0,
        price: 3,
        sales: 10,
        pricingPlans: []
      },
      {
        id: 'b',
        name: '亏钱的',
        materials: [],
        materialCost: 5,
        lossRate: 0,
        price: 1,
        sales: 10,
        pricingPlans: []
      }
    ];
    return d;
  });
  const d = domain.getProfitDistributionView();
  assert.strictEqual(d.visible, true);
  assert.strictEqual(d.slices.length, 1);
  assert.strictEqual(d.slices[0].name, '赚钱的');
  assert.strictEqual(d.lossEmpty, false);
  assert.strictEqual(d.losses.length, 1);
  assert.strictEqual(d.losses[0].name, '亏钱的');
  assert.strictEqual(d.losses[0].profitText, '-￥40.00');
  assert.strictEqual(d.losses[0].qtyText, '10');
});

check('getProfitDistributionView：未超过上限的盈利产品全部单独展示', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = Array.from({ length: 10 }, (_, i) => ({
      id: `p${i + 1}`,
      name: `产品${i + 1}`,
      materials: [],
      materialCost: 1,
      lossRate: 0,
      price: 5 + i,
      sales: 10,
      pricingPlans: []
    }));
    return d;
  });
  const d = domain.getProfitDistributionView();
  assert.strictEqual(d.visible, true);
  assert.strictEqual(d.slices.length, 10);
  assert.strictEqual(
    d.slices.some((s) => s.name === '其他'),
    false,
    '不得出现「其他」合并项'
  );
  assert.strictEqual(new Set(d.slices.map((s) => s.key)).size, 10);
  // 净利降序：售价越高净利越高
  assert.strictEqual(d.slices[0].name, '产品10');
  assert.strictEqual(d.slices[9].name, '产品1');
});

check('getProfitDistributionView：超过 12 个盈利产品时保留前 11 个并合并其他', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = Array.from({ length: 13 }, (_, i) => ({
      id: `p${i + 1}`,
      name: `产品${i + 1}`,
      materials: [],
      materialCost: 1,
      lossRate: 0,
      price: 5 + i,
      sales: 10,
      pricingPlans: []
    }));
    return d;
  });
  const d = domain.getProfitDistributionView();
  assert.strictEqual(d.visible, true);
  assert.strictEqual(d.slices.length, APP_CONFIG.pie.maxSlices);
  assert.strictEqual(d.slices[0].name, '产品13');
  assert.strictEqual(d.slices[10].name, '产品3');
  assert.strictEqual(d.slices[11].name, APP_CONFIG.pie.otherLabel);
  // 其他 = 产品2(净利 50) + 产品1(净利 40) = 90
  assert.strictEqual(d.slices[11].amountText, '￥90.00');
  assert.strictEqual(d.slices[11].color, APP_CONFIG.pie.otherColor);
  assert.strictEqual(
    d.slices.some((s) => s.name === '产品2' || s.name === '产品1'),
    false,
    '超出上限的产品应并入「其他」'
  );
  assert.strictEqual(new Set(d.slices.map((s) => s.key)).size, APP_CONFIG.pie.maxSlices);
  // 12 个扇区（11 个产品 + 其他）颜色互不相同且可分辨
  const colors = d.slices.map((s) => s.color);
  assert.strictEqual(new Set(colors).size, APP_CONFIG.pie.maxSlices);
  for (let i = 0; i < colors.length; i += 1) {
    for (let j = i + 1; j < colors.length; j += 1) {
      assert.ok(
        colorTool.colorDistance(colors[i], colors[j]) >=
          APP_CONFIG.profitDistribution.chartMinColorDistance,
        `${colors[i]} 与 ${colors[j]} 色差不足`
      );
    }
  }
});

check('getProfitDistributionView：无销量时不可展示且提示去录入销量', () => {
  store.clear();
  const d = domain.getProfitDistributionView();
  assert.strictEqual(d.visible, false);
  assert.deepStrictEqual(d.slices, []);
  assert.strictEqual(d.lossEmpty, true);
  assert.ok(d.emptyText.includes('盈利模拟'));
});

check('getProfitDistributionView：全部亏损时提示无可展示分布', () => {
  store.clear();
  store.update((d) => {
    d.expenses = [];
    d.days = 30;
    d.estimatedDailyOutput = 100;
    d.products = [
      {
        id: 'a',
        name: '亏钱的',
        materials: [],
        materialCost: 5,
        lossRate: 0,
        price: 1,
        sales: 10,
        pricingPlans: []
      }
    ];
    return d;
  });
  const d = domain.getProfitDistributionView();
  assert.strictEqual(d.visible, false);
  assert.strictEqual(d.slices.length, 0);
  assert.strictEqual(d.lossEmpty, false);
  assert.strictEqual(d.losses.length, 1);
  assert.ok(d.emptyText.includes('全部亏损'));
});

check('addExpense：新增并联动汇总', () => {
  store.clear();
  const v = domain.addExpense('设备折旧', 500);
  assert.strictEqual(v.expenses.length, 6);
  assert.strictEqual(v.monthlyFixedText, '￥8,700.00');
  assert.strictEqual(v.dailyFixedText, '￥290.00');
});

check('addExpense：空名称抛 VALIDATION_FAILED', () => {
  assert.throws(
    () => domain.addExpense('  ', 100),
    (e) => e.code === errors.ErrorCode.ValidationFailed
  );
});

check('addExpense：金额非正抛 VALIDATION_FAILED', () => {
  assert.throws(
    () => domain.addExpense('x', 0),
    (e) => e.code === errors.ErrorCode.ValidationFailed
  );
});

/* ======================== 设备折旧契约 ======================== */
group('expense —— 设备折旧');

check('monthlyDepreciation：600 元 / 3 年 = 16.66 元/月', () => {
  assert.strictEqual(expense.monthlyDepreciation(600, 3), 16.66);
  assert.strictEqual(expense.monthlyDepreciation(1200, 1), 100);
});

check('monthlyDepreciation：非法输入返回 0', () => {
  assert.strictEqual(expense.monthlyDepreciation(0, 3), 0);
  assert.strictEqual(expense.monthlyDepreciation(600, 0), 0);
  assert.strictEqual(expense.monthlyDepreciation(-600, 3), 0);
  assert.strictEqual(expense.monthlyDepreciation('abc', 3), 0);
});

check('normalizeExpense：旧数据无 kind 按普通月开支处理', () => {
  const e = expense.normalizeExpense({ id: 1, name: '房租', amount: 3000 });
  assert.strictEqual(e.kind, 'monthly');
  assert.strictEqual(e.amount, 3000);
});

check('normalizeExpense：折旧项按原值/年限重算，忽略过期金额', () => {
  const e = expense.normalizeExpense({
    id: 1,
    name: '压面机',
    kind: 'depreciation',
    originalCost: 600,
    years: 3,
    amount: 999
  });
  assert.strictEqual(e.kind, 'depreciation');
  assert.strictEqual(e.originalCost, 600);
  assert.strictEqual(e.years, 3);
  assert.strictEqual(e.amount, 16.66);
});

check('getDepreciationPreview：返回月折旧文案与合法性', () => {
  const p = domain.getDepreciationPreview(600, 3);
  assert.strictEqual(p.monthlyText, '￥16.66');
  assert.strictEqual(p.valid, true);
  assert.strictEqual(domain.getDepreciationPreview('', '').valid, false);
});

check('addDepreciationExpense：新增折旧项并联动月/日固定成本', () => {
  store.clear();
  const before = store.get().expenses.reduce((sum, e) => sum + e.amount, 0);
  const v = domain.addDepreciationExpense('压面机', 600, 3);
  const row = v.expenses.find((e) => e.name === '压面机');
  assert.ok(row);
  assert.strictEqual(row.kind, 'depreciation');
  assert.strictEqual(row.isDepreciation, true);
  assert.strictEqual(row.originalCost, '600');
  assert.strictEqual(row.years, '3');
  assert.strictEqual(row.monthlyAmountText, '￥16.66');
  assert.strictEqual(v.monthlyFixedText, fmt.money(before + 16.66));
  assert.strictEqual(store.get().expenses.length, 6);
});

check('addDepreciationExpense：非法入参抛 VALIDATION_FAILED', () => {
  store.clear();
  const invalid = (name, cost, years) =>
    assert.throws(
      () => domain.addDepreciationExpense(name, cost, years),
      (e) => e.code === errors.ErrorCode.ValidationFailed
    );
  invalid(' ', 600, 3);
  invalid('压面机', 0, 3);
  invalid('压面机', 600, 0);
  invalid('压面机', 600, APP_CONFIG.depreciation.maxYears + 1);
});

check('updateDepreciationExpense：改年限自动重算月折旧', () => {
  store.clear();
  const v = domain.addDepreciationExpense('压面机', 600, 3);
  const id = v.expenses.find((e) => e.name === '压面机').id;
  const next = domain.updateDepreciationExpense(id, { years: 2 });
  const row = next.expenses.find((e) => String(e.id) === String(id));
  assert.strictEqual(row.years, '2');
  assert.strictEqual(row.monthlyAmountText, '￥25.00');
  const stored = store.get().expenses.find((e) => String(e.id) === String(id));
  assert.strictEqual(stored.amount, 25);
});

check('updateDepreciationExpense：普通开支项拒绝折旧更新', () => {
  store.clear();
  const id = store.get().expenses[0].id;
  assert.throws(
    () => domain.updateDepreciationExpense(id, { years: 2 }),
    (e) => e.code === errors.ErrorCode.ValidationFailed
  );
});

check('updateExpense：禁止直接改写折旧项的月金额', () => {
  store.clear();
  const v = domain.addDepreciationExpense('压面机', 600, 3);
  const id = v.expenses.find((e) => e.name === '压面机').id;
  assert.throws(
    () => domain.updateExpense(id, { amount: 999 }),
    (e) => e.code === errors.ErrorCode.ValidationFailed
  );
  assert.strictEqual(store.get().expenses.find((e) => String(e.id) === String(id)).amount, 16.66);
});

check('归档快照：折旧项保留原值、年限与月折旧', () => {
  store.clear();
  domain.addDepreciationExpense('压面机', 600, 3);
  const rec = domain.archiveDailyRecord('table', 0).record;
  const row = (rec.snapshot.expenses || []).find((e) => e.name === '压面机');
  assert.ok(row);
  assert.strictEqual(row.kind, 'depreciation');
  assert.strictEqual(row.originalCost, 600);
  assert.strictEqual(row.years, 3);
  assert.strictEqual(row.amount, 16.66);
});

check('updateExpense：改名生效', () => {
  store.clear();
  const id = store.get().expenses[0].id;
  domain.updateExpense(id, { name: '铺租' });
  assert.strictEqual(store.get().expenses[0].name, '铺租');
});

check('removeExpense：删除生效', () => {
  store.clear();
  const id = store.get().expenses[0].id;
  domain.removeExpense(id);
  assert.strictEqual(store.get().expenses.length, 4);
});

check('updateConfig：营业天数与预估产量生效', () => {
  store.clear();
  domain.updateConfig({ days: 20, estimatedDailyOutput: 200 });
  const data = store.get();
  assert.strictEqual(data.days, 20);
  assert.strictEqual(data.estimatedDailyOutput, 200);
});

check('updateConfig：非法值回落默认值', () => {
  store.clear();
  domain.updateConfig({ days: 0, estimatedDailyOutput: -1 });
  const data = store.get();
  assert.strictEqual(data.days, 30);
  assert.strictEqual(data.estimatedDailyOutput, 400);
});

/* ======================== logger 契约 ======================== */
group('logger —— 日志契约');

check('logger 具备分级方法与派生能力', () => {
  assert.strictEqual(typeof logger.debug, 'function');
  assert.strictEqual(typeof logger.info, 'function');
  assert.strictEqual(typeof logger.warn, 'function');
  assert.strictEqual(typeof logger.error, 'function');
  assert.strictEqual(typeof logger.errorFrom, 'function');
  assert.strictEqual(typeof logger.child('x').info, 'function');
});

check('logger.errorFrom 不会因异常上下文抛错', () => {
  const circular = {};
  circular.self = circular;
  logger.errorFrom(new Error('boom'), { circular });
});

/* ======================== page/sale 契约 ======================== */
group('page/sale —— 单品分析展开契约');

function loadSalePageConfig() {
  const salePath = path.join(ROOT, 'pages/sale/sale.js');
  let pageConfig = null;
  const prevPage = global.Page;
  global.Page = (config) => {
    pageConfig = config;
  };
  try {
    delete require.cache[require.resolve(salePath)];
    require(salePath);
  } finally {
    global.Page = prevPage;
  }
  assert.ok(pageConfig, 'Page 配置应被注册');
  return pageConfig;
}

function createSalePageContext(rows) {
  return {
    data: {
      rows
    },
    setData(patch, cb) {
      this.data = Object.assign({}, this.data, patch);
      if (cb) cb();
    },
    drawAllPies() {
      this.drawCount = (this.drawCount || 0) + 1;
    }
  };
}

check('toggleProductAnalysis：可同时展开多个，互不影响', () => {
  const pageConfig = loadSalePageConfig();
  const ctx = createSalePageContext([
    { id: 'a', analysisOpen: false },
    { id: 'b', analysisOpen: false }
  ]);
  pageConfig.toggleProductAnalysis.call(ctx, { currentTarget: { dataset: { id: 'a' } } });
  pageConfig.toggleProductAnalysis.call(ctx, { currentTarget: { dataset: { id: 'b' } } });
  assert.strictEqual(ctx.data.rows[0].analysisOpen, true);
  assert.strictEqual(ctx.data.rows[1].analysisOpen, true);
  pageConfig.toggleProductAnalysis.call(ctx, { currentTarget: { dataset: { id: 'a' } } });
  assert.strictEqual(ctx.data.rows[0].analysisOpen, false);
  assert.strictEqual(ctx.data.rows[1].analysisOpen, true);
  assert.ok(ctx.drawCount >= 3);
});

check('applyView：刷新后按产品 ID 保留多个展开状态', () => {
  const pageConfig = loadSalePageConfig();
  const ctx = createSalePageContext([
    { id: 'a', analysisOpen: true },
    { id: 'b', analysisOpen: true }
  ]);
  pageConfig.applyView.call(ctx, {
    rows: [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  });
  assert.strictEqual(ctx.data.rows[0].analysisOpen, true);
  assert.strictEqual(ctx.data.rows[1].analysisOpen, true);
  assert.strictEqual(ctx.data.rows[2].analysisOpen, false);
  assert.strictEqual(ctx.data.rows[0].analysisCanvasId, 'costPie-0');
  assert.strictEqual(ctx.data.rows[2].analysisCanvasId, 'costPie-2');
});

check('drawPie：画布未就绪时重试，节点就绪后绘制', () => {
  const pageConfig = loadSalePageConfig();
  const scheduled = [];
  const originalSetTimeout = global.setTimeout;
  const originalQuery = global.wx.createSelectorQuery;
  const originalWindowInfo = global.wx.getWindowInfo;
  let queryCount = 0;

  global.setTimeout = (fn, delay) => {
    scheduled.push({ fn, delay });
    return scheduled.length;
  };
  global.wx.getWindowInfo = () => ({ pixelRatio: 2 });
  global.wx.createSelectorQuery = () => {
    const query = {
      in() {
        return query;
      },
      select() {
        return query;
      },
      fields() {
        return query;
      },
      exec(cb) {
        queryCount += 1;
        if (queryCount === 1) {
          cb([{ node: null, width: 0, height: 0 }]);
          return;
        }
        const canvas = {
          width: 0,
          height: 0,
          getContext() {
            return { scale() {} };
          }
        };
        cb([{ node: canvas, width: 100, height: 100 }]);
      }
    };
    return query;
  };

  const originalPaint = donutChart.paintDonut;
  let painted = 0;
  donutChart.paintDonut = () => {
    painted += 1;
  };
  const ctx = { _pieGeneration: 1 };

  try {
    pageConfig.drawPie.call(
      ctx,
      'costPie-0',
      { visible: true, costItems: [{ percent: 100 }] },
      1
    );
    assert.strictEqual(queryCount, 1);
    assert.strictEqual(scheduled.length, 1);
    assert.ok(scheduled[0].delay > 0);
    scheduled[0].fn();
    assert.strictEqual(queryCount, 2);
    assert.strictEqual(painted, 1);
  } finally {
    donutChart.paintDonut = originalPaint;
    global.setTimeout = originalSetTimeout;
    global.wx.createSelectorQuery = originalQuery;
    global.wx.getWindowInfo = originalWindowInfo;
  }
});

/* ======================== page/profit 契约 ======================== */
group('page/profit —— 利润分布饼图契约');

function loadProfitPageConfig() {
  const profitPath = path.join(ROOT, 'pages/profit/profit.js');
  let pageConfig = null;
  const prevPage = global.Page;
  global.Page = (config) => {
    pageConfig = config;
  };
  try {
    delete require.cache[require.resolve(profitPath)];
    require(profitPath);
  } finally {
    global.Page = prevPage;
  }
  assert.ok(pageConfig, 'Page 配置应被注册');
  return pageConfig;
}

check('profit 页面：成本分布视图与画布默认就绪', () => {
  const pageConfig = loadProfitPageConfig();
  assert.strictEqual(pageConfig.data.analysisCanvasId, 'profitCost-main');
  assert.strictEqual(pageConfig.data.analysis.visible, false);
  assert.deepStrictEqual(pageConfig.data.analysis.costItems, []);
  assert.strictEqual(pageConfig.data.analysis.margins.netText, '');
  assert.strictEqual(pageConfig.data.margins.grossText, '');
});

check('drawCostPie：无可见成本项时不查询画布', () => {
  const pageConfig = loadProfitPageConfig();
  let queried = 0;
  const originalQuery = global.wx.createSelectorQuery;
  global.wx.createSelectorQuery = () => {
    queried += 1;
    throw new Error('不应查询画布');
  };
  try {
    pageConfig.drawCostPie.call({
      drawDonut: pageConfig.drawDonut,
      data: { analysis: { visible: false, costItems: [] }, analysisCanvasId: 'profitCost-main' }
    });
    assert.strictEqual(queried, 0);
  } finally {
    global.wx.createSelectorQuery = originalQuery;
  }
});

check('goRecordSales：跳转到盈利模拟录入销量', () => {
  const pageConfig = loadProfitPageConfig();
  const originalSwitchTab = global.wx.redirectTo;
  let switched = null;
  global.wx.redirectTo = (opts) => {
    switched = opts;
  };
  try {
    pageConfig.goRecordSales.call({
      data: { distribution: { emptyActionUrl: '/pages/sale/sale' } }
    });
    assert.deepStrictEqual(switched, { url: '/pages/sale/sale' });
  } finally {
    global.wx.redirectTo = originalSwitchTab;
  }
});

check('goRecordSales：优先使用事件携带的跳转路径', () => {
  const pageConfig = loadProfitPageConfig();
  const originalSwitchTab = global.wx.redirectTo;
  let switched = null;
  global.wx.redirectTo = (opts) => {
    switched = opts;
  };
  try {
    pageConfig.goRecordSales.call(
      {
        data: { distribution: { emptyActionUrl: '/pages/fallback/fallback' } }
      },
      { currentTarget: { dataset: { url: '/pages/sale/sale' } } }
    );
    assert.deepStrictEqual(switched, { url: '/pages/sale/sale' });
  } finally {
    global.wx.redirectTo = originalSwitchTab;
  }
});

check('drawDistributionPie：无可见切片时不查询画布', () => {
  const pageConfig = loadProfitPageConfig();
  let queried = 0;
  const originalQuery = global.wx.createSelectorQuery;
  global.wx.createSelectorQuery = () => {
    queried += 1;
    throw new Error('不应查询画布');
  };
  try {
    pageConfig.drawDistributionPie.call({
      drawDonut: pageConfig.drawDonut,
      data: { distribution: { visible: false, slices: [] }, distributionCanvasId: 'profitPie-main' }
    });
    assert.strictEqual(queried, 0);
  } finally {
    global.wx.createSelectorQuery = originalQuery;
  }
});

check('drawDistributionPie：画布未就绪时重试，就绪后绘制', () => {
  const pageConfig = loadProfitPageConfig();
  const scheduled = [];
  const originalSetTimeout = global.setTimeout;
  const originalQuery = global.wx.createSelectorQuery;
  const originalWindowInfo = global.wx.getWindowInfo;
  let queryCount = 0;

  global.setTimeout = (fn, delay) => {
    scheduled.push({ fn, delay });
    return scheduled.length;
  };
  global.wx.getWindowInfo = () => ({ pixelRatio: 2 });
  global.wx.createSelectorQuery = () => {
    const query = {
      in() {
        return query;
      },
      select() {
        return query;
      },
      fields() {
        return query;
      },
      exec(cb) {
        queryCount += 1;
        if (queryCount === 1) {
          cb([{ node: null, width: 0, height: 0 }]);
          return;
        }
        const canvas = {
          width: 0,
          height: 0,
          getContext() {
            return { scale() {} };
          }
        };
        cb([{ node: canvas, width: 100, height: 100 }]);
      }
    };
    return query;
  };

  const originalPaint = donutChart.paintDonut;
  let painted = 0;
  donutChart.paintDonut = () => {
    painted += 1;
  };
  const ctx = {
    _pieGeneration: 0,
    drawDonut: pageConfig.drawDonut,
    data: {
      distributionCanvasId: 'profitPie-main',
      distribution: {
        visible: true,
        slices: [{ percent: 100, color: '#0F766E' }]
      }
    }
  };

  try {
    pageConfig.drawDistributionPie.call(ctx);
    assert.strictEqual(queryCount, 1);
    assert.strictEqual(scheduled.length, 1);
    assert.ok(scheduled[0].delay > 0);
    scheduled[0].fn();
    assert.strictEqual(queryCount, 2);
    assert.strictEqual(painted, 1);
  } finally {
    donutChart.paintDonut = originalPaint;
    global.setTimeout = originalSetTimeout;
    global.wx.createSelectorQuery = originalQuery;
    global.wx.getWindowInfo = originalWindowInfo;
  }
});

check('drawCvpChart：无可见数据时不查询画布', () => {
  const pageConfig = loadProfitPageConfig();
  let queried = 0;
  const originalQuery = global.wx.createSelectorQuery;
  global.wx.createSelectorQuery = () => {
    queried += 1;
    throw new Error('不应查询画布');
  };
  try {
    pageConfig.drawCvpChart.call({
      _cvpGeneration: 0,
      data: { cvpCanvasId: 'profitCvp-main', cvp: { visible: false } }
    });
    assert.strictEqual(queried, 0);
  } finally {
    global.wx.createSelectorQuery = originalQuery;
  }
});

check('drawCvpChart：画布未就绪时重试，就绪后绘制', () => {
  const pageConfig = loadProfitPageConfig();
  const scheduled = [];
  const originalSetTimeout = global.setTimeout;
  const originalQuery = global.wx.createSelectorQuery;
  const originalWindowInfo = global.wx.getWindowInfo;
  let queryCount = 0;
  const painted = [];

  global.setTimeout = (fn, delay) => {
    scheduled.push({ fn, delay });
    return scheduled.length;
  };
  global.wx.getWindowInfo = () => ({ pixelRatio: 2 });
  global.wx.createSelectorQuery = () => {
    const query = {
      in() {
        return query;
      },
      select() {
        return query;
      },
      fields() {
        return query;
      },
      exec(cb) {
        queryCount += 1;
        if (queryCount === 1) {
          cb([{ node: null, width: 0, height: 0 }]);
          return;
        }
        const canvas = {
          width: 0,
          height: 0,
          getContext() {
            return {
              scale() {},
              save() {},
              restore() {},
              clearRect() {
                painted.push('clearRect');
              },
              beginPath() {},
              arc() {
                painted.push('arc');
              },
              stroke() {
                painted.push('stroke');
              },
              fill() {
                painted.push('fill');
              },
              fillText() {
                painted.push('fillText');
              },
              moveTo() {},
              lineTo() {},
              setLineDash() {},
              measureText() {
                return { width: 10 };
              }
            };
          }
        };
        cb([{ node: canvas, width: 300, height: 200 }]);
      }
    };
    return query;
  };

  const ctx = {
    _cvpGeneration: 0,
    data: {
      cvpCanvasId: 'profitCvp-main',
      cvp: {
        visible: true,
        unitPrice: 2.07,
        unitVariableCost: 0.64,
        contributionMargin: 1.43,
        dailyFixedCost: 233.33,
        currentQty: 350,
        currentRevenue: 725,
        currentProfit: 236.67,
        breakevenQty: 164,
        breakevenRevenue: 339.48,
        maxQty: 700,
        maxAmount: 1449
      }
    }
  };

  try {
    pageConfig.drawCvpChart.call(ctx);
    assert.strictEqual(queryCount, 1);
    assert.strictEqual(scheduled.length, 1);
    assert.ok(scheduled[0].delay > 0);
    scheduled[0].fn();
    assert.strictEqual(queryCount, 2);
    assert.ok(painted.includes('clearRect'), '应清空画布');
    assert.ok(painted.includes('arc'), '应绘制保本点圆点');
    assert.ok(painted.includes('stroke'), '应绘制收入线与成本线');
    assert.ok(painted.includes('fillText'), '应绘制坐标轴与保本标注');
  } finally {
    global.setTimeout = originalSetTimeout;
    global.wx.createSelectorQuery = originalQuery;
    global.wx.getWindowInfo = originalWindowInfo;
  }
});

/* ======================== page/profit 契约 ======================== */
group('page/profit —— 历史账本点击加载明细');

function createProfitPageContext() {
  return {
    data: {},
    setData(patch, cb) {
      this.data = Object.assign({}, this.data, patch);
      if (cb) cb();
    },
    /** 刷新视图：测试里只记录调用，避免依赖真实绘制 */
    refresh() {
      this.refreshed = true;
    }
  };
}

check('openHistoryDetail：点击条目后 setData 明细并打开弹窗', () => {
  store.clear();
  store.update((d) => {
    d.products = [
      {
        id: 'p1',
        name: '包子',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 3,
        pricingPlans: []
      }
    ];
    return d;
  });
  const rec = domain.archiveDailyRecord('table', 0).record;

  const pageConfig = loadProfitPageConfig();
  const ctx = createProfitPageContext();
  pageConfig.openHistoryDetail.call(ctx, { currentTarget: { dataset: { id: rec.id } } });

  assert.strictEqual(ctx.data.showHistoryDetail, true);
  assert.strictEqual(ctx.data.historyDetail.id, String(rec.id));
  assert.strictEqual(ctx.data.historyDetail.products.length, 1);
  assert.strictEqual(ctx.data.historyDetail.products[0].name, '包子');

  pageConfig.closeHistoryDetail.call(ctx);
  assert.strictEqual(ctx.data.showHistoryDetail, false);
});

check('openHistoryDetail：记录不存在时提示且不打开弹窗', () => {
  store.clear();
  const pageConfig = loadProfitPageConfig();
  const ctx = createProfitPageContext();
  const prevShowToast = global.wx.showToast;
  let toastTitle = '';
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.openHistoryDetail.call(ctx, { currentTarget: { dataset: { id: 'missing' } } });
  } finally {
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(ctx.data.showHistoryDetail, undefined);
  assert.strictEqual(toastTitle, APP_CONFIG.history.loadErrorToast);
});

check('loadHistorySimulation：成功恢复后提示并跳转盈利模拟', () => {
  store.clear();
  store.update((d) => {
    d.products = [
      {
        id: 'p1',
        name: '包子',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.5 }],
        lossRate: 0,
        materialCost: 0.5,
        price: 2,
        sales: 3,
        pricingPlans: []
      }
    ];
    return d;
  });
  const rec = domain.archiveDailyRecord('table', 0).record;

  const pageConfig = loadProfitPageConfig();
  const ctx = createProfitPageContext();
  const prevShowToast = global.wx.showToast;
  const prevSwitchTab = global.wx.redirectTo;
  let toast = null;
  let switched = null;
  global.wx.showToast = (opts) => {
    toast = opts;
  };
  global.wx.redirectTo = (opts) => {
    switched = opts;
  };
  try {
    pageConfig.loadHistorySimulation.call(ctx, {
      currentTarget: { dataset: { id: rec.id } }
    });
  } finally {
    global.wx.showToast = prevShowToast;
    global.wx.redirectTo = prevSwitchTab;
  }

  assert.ok(toast && toast.title.includes(rec.date));
  assert.deepStrictEqual(switched, { url: APP_CONFIG.ui.salePath });
  assert.strictEqual(store.get().products[0].sales, 3);
});

check('loadHistorySimulation：旧记录无快照时提示且不跳转', () => {
  store.clear();
  store.update((d) => {
    d.history = [
      {
        id: 'legacy',
        date: '2026-01-01',
        revenue: 10,
        netProfit: 2,
        dailyFixed: 1,
        variableCost: 7,
        breakeven: 5,
        mode: 'table',
        totalQty: 3
      }
    ];
    return d;
  });

  const pageConfig = loadProfitPageConfig();
  const ctx = createProfitPageContext();
  const prevShowToast = global.wx.showToast;
  const prevSwitchTab = global.wx.redirectTo;
  let toast = null;
  let switchCount = 0;
  global.wx.showToast = (opts) => {
    toast = opts;
  };
  global.wx.redirectTo = () => {
    switchCount += 1;
  };
  try {
    pageConfig.loadHistorySimulation.call(ctx, {
      currentTarget: { dataset: { id: 'legacy' } }
    });
  } finally {
    global.wx.showToast = prevShowToast;
    global.wx.redirectTo = prevSwitchTab;
  }

  assert.strictEqual(toast && toast.title, APP_CONFIG.history.loadNoSnapshotToast);
  assert.strictEqual(switchCount, 0);
});

/* ======================== page/profit 契约 ======================== */
group('page/profit —— 历史归档长按删除');

check('deleteHistoryRecord：长按确认后删除归档并刷新', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  const pageConfig = loadProfitPageConfig();
  const ctx = createProfitPageContext();
  ctx.data = { history: [{ id: rec.id, date: rec.date }] };

  const prevShowModal = global.wx.showModal;
  const prevShowToast = global.wx.showToast;
  let confirmed = false;
  let toastTitle = '';
  global.wx.showModal = (opts) => {
    assert.strictEqual(opts.title, APP_CONFIG.document.deleteTitle);
    assert.ok(opts.content.includes(rec.date));
    confirmed = true;
    opts.success({ confirm: true });
  };
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.deleteHistoryRecord.call(ctx, {
      currentTarget: { dataset: { id: rec.id } }
    });
  } finally {
    global.wx.showModal = prevShowModal;
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(confirmed, true);
  assert.strictEqual(toastTitle, APP_CONFIG.document.deletedToast);
  assert.strictEqual(store.get().history.length, 0);
});

check('deleteHistoryRecord：取消确认时不删除', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  const pageConfig = loadProfitPageConfig();
  const ctx = createProfitPageContext();
  ctx.data = { history: [{ id: rec.id, date: rec.date }] };

  const prevShowModal = global.wx.showModal;
  global.wx.showModal = (opts) => {
    opts.success({ confirm: false });
  };
  try {
    pageConfig.deleteHistoryRecord.call(ctx, {
      currentTarget: { dataset: { id: rec.id } }
    });
  } finally {
    global.wx.showModal = prevShowModal;
  }
  assert.strictEqual(store.get().history.length, 1);
});

/* ======================== page/documents 契约 ======================== */
group('page/documents —— 启动选择操作文档');

function loadDocumentsPageConfig() {
  const documentsPath = path.join(ROOT, 'pages/documents/documents.js');
  let pageConfig = null;
  const prevPage = global.Page;
  global.Page = (config) => {
    pageConfig = config;
  };
  try {
    delete require.cache[require.resolve(documentsPath)];
    require(documentsPath);
  } finally {
    global.Page = prevPage;
  }
  assert.ok(pageConfig, 'Page 配置应被注册');
  return pageConfig;
}

function createDocumentsPageContext() {
  return {
    data: {},
    setData(patch, cb) {
      this.data = Object.assign({}, this.data, patch);
      if (cb) cb();
    }
  };
}

check('documents 页面：读取文档列表并渲染空状态', () => {
  store.clear();
  const pageConfig = loadDocumentsPageConfig();
  const ctx = createDocumentsPageContext();
  pageConfig.refresh.call(ctx);
  assert.strictEqual(ctx.data.showEmpty, true);
  assert.strictEqual(ctx.data.picker.title, APP_CONFIG.document.pickerTitle);
  assert.strictEqual(ctx.data.picker.createText, APP_CONFIG.document.createText);
});

check('documents 页面：载入文档后跳转盈利模拟页', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  const pageConfig = loadDocumentsPageConfig();
  const ctx = createDocumentsPageContext();

  const prevShowToast = global.wx.showToast;
  const prevSwitchTab = global.wx.redirectTo;
  let toast = null;
  let switched = null;
  global.wx.showToast = (opts) => {
    toast = opts;
  };
  global.wx.redirectTo = (opts) => {
    switched = opts;
  };
  try {
    pageConfig.loadDocument.call(ctx, {
      currentTarget: { dataset: { id: rec.id } }
    });
  } finally {
    global.wx.showToast = prevShowToast;
    global.wx.redirectTo = prevSwitchTab;
  }

  assert.ok(toast && toast.title.includes(rec.date));
  assert.deepStrictEqual(switched, { url: APP_CONFIG.ui.salePath });
  assert.strictEqual(String(store.get().activeDocId), String(rec.id));
});

check('documents 页面：新建空白文档后跳转盈利模拟页', () => {
  store.clear();
  domain.archiveDailyRecord('table', 0);
  const pageConfig = loadDocumentsPageConfig();
  const ctx = createDocumentsPageContext();

  const prevShowToast = global.wx.showToast;
  const prevSwitchTab = global.wx.redirectTo;
  let switched = null;
  global.wx.showToast = () => {};
  global.wx.redirectTo = (opts) => {
    switched = opts;
  };
  try {
    pageConfig.createDocument.call(ctx);
  } finally {
    global.wx.showToast = prevShowToast;
    global.wx.redirectTo = prevSwitchTab;
  }

  assert.deepStrictEqual(switched, { url: APP_CONFIG.ui.salePath });
  assert.strictEqual(store.get().activeDocId, undefined);
});

/* ======================== page/sale 契约 ======================== */
group('page/sale —— 文档状态与新建文档');

check('sale 页面：新建文档后刷新为未归档状态', () => {
  store.clear();
  domain.archiveDailyRecord('table', 0);
  const pageConfig = loadSalePageConfig();
  const ctx = createDocumentsPageContext();
  ctx.applyView = function applyView(view) {
    this.data = Object.assign({}, this.data, view);
  };

  const prevShowToast = global.wx.showToast;
  global.wx.showToast = () => {};
  try {
    pageConfig.createNewDocument.call(ctx);
  } finally {
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(ctx.data.hasActiveDoc, false);
  assert.strictEqual(ctx.data.docStatusText, APP_CONFIG.document.draftText);
  assert.strictEqual(store.get().activeDocId, undefined);
});

check('sale 页面：保存归档覆盖当前文档时提示保存成功', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  const pageConfig = loadSalePageConfig();
  const ctx = createDocumentsPageContext();
  ctx.refresh = () => {};

  const prevShowToast = global.wx.showToast;
  let toastTitle = '';
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.saveDailyRecord.call(ctx);
  } finally {
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(toastTitle, APP_CONFIG.document.savedToast);
  assert.strictEqual(store.get().history.length, 1);
  assert.strictEqual(String(store.get().activeDocId), String(rec.id));
});

/* ======================== 文档名称与店名契约 ======================== */
group('document —— 文档名称生成与店名');

const docNameTool = require(path.join(ROOT, 'logic/document-name.js')).default;

check('buildDocName：无店名时按「日期营收」生成', () => {
  assert.strictEqual(docNameTool.buildDocName('2026-11-10', ''), '2026-11-10营收');
  assert.strictEqual(docNameTool.buildDocName('2026-11-10', '   '), '2026-11-10营收');
});

check('buildDocName：有店名时拼「店名+日期营收」', () => {
  assert.strictEqual(docNameTool.buildDocName('2026-11-10', '馒头店'), '馒头店2026-11-10营收');
  assert.strictEqual(docNameTool.buildDocName('2026-11-10', ' 馒头店 '), '馒头店2026-11-10营收');
});

check('normalizeDocName：去空白、折叠内部空白、限长、空名非法', () => {
  assert.strictEqual(docNameTool.normalizeDocName('  我的  文档 '), '我的 文档');
  assert.strictEqual(docNameTool.normalizeDocName(''), '');
  assert.strictEqual(docNameTool.normalizeDocName('   '), '');
  assert.strictEqual(docNameTool.normalizeDocName(null), '');
  const long = 'x'.repeat(200);
  assert.strictEqual(docNameTool.normalizeDocName(long).length, APP_CONFIG.document.maxNameLength);
});

check('resolveDocName：有 docName 优先用；旧记录按规则回算', () => {
  assert.strictEqual(
    docNameTool.resolveDocName({ date: '2026-01-01', docName: '自定义名' }, '馒头店'),
    '自定义名'
  );
  assert.strictEqual(
    docNameTool.resolveDocName({ date: '2026-01-01' }, '馒头店'),
    '馒头店2026-01-01营收'
  );
});

check('domain.setStoreName：保存店名并刷新未归档文档的预生成名称', () => {
  store.clear();
  domain.setStoreName('馒头店');
  assert.strictEqual(store.get().storeName, '馒头店');

  const view = domain.getSaleView('table', 0);
  assert.strictEqual(view.docName, `馒头店${view.docName.split('馒头店')[1]}`);
  assert.ok(view.docName.indexOf('馒头店') === 0);
});

check('domain.setStoreName：超长店名抛 VALIDATION_FAILED', () => {
  store.clear();
  assert.throws(
    () => domain.setStoreName('x'.repeat(APP_CONFIG.store.maxNameLength + 1)),
    (e) => e && e.code === errors.ErrorCode.ValidationFailed
  );
});

check('domain.renameDocument：空名称抛 VALIDATION_FAILED', () => {
  store.clear();
  assert.throws(
    () => domain.renameDocument('   '),
    (e) => e && e.code === errors.ErrorCode.ValidationFailed
  );
});

check('domain.renameDocument：未归档文档改名在保存归档后固化到记录', () => {
  store.clear();
  const view = domain.renameDocument('我的文档');
  assert.strictEqual(view.docName, '我的文档');
  assert.strictEqual(view.docNameCustomized, true);

  const rec = domain.archiveDailyRecord('table', 0).record;
  assert.strictEqual(rec.docName, '我的文档');
  assert.strictEqual(store.get().draftDocName, undefined);
});

check('domain.renameDocument：已归档文档改名覆盖原记录', () => {
  store.clear();
  const rec = domain.archiveDailyRecord('table', 0).record;
  domain.renameDocument('改过的名字');
  const after = store.get().history.find((h) => String(h.id) === String(rec.id));
  assert.strictEqual(after.docName, '改过的名字');
});

check('domain.saveDocumentAs：生成新记录且不覆盖当前文档', () => {
  store.clear();
  const first = domain.archiveDailyRecord('table', 0).record;
  const view = domain.saveDocumentAs();
  const data = store.get();
  assert.strictEqual(data.history.length, 2);
  assert.notStrictEqual(String(data.activeDocId), String(first.id));
  assert.ok(view.hasActiveDoc);
});

check('domain.saveDocumentAs：文档列表与历史明细保留当前经营数据', () => {
  store.clear();
  const product = store.get().products[0];
  domain.updateProductSales(product.id, { sales: 10 });

  const view = domain.saveDocumentAs('table', 0);
  const rec = store.get().history[0];
  assert.strictEqual(rec.totalQty, 10);
  assert.strictEqual(rec.revenue, 25);
  assert.ok(rec.variableCost > 0, '变动成本应大于 0');
  assert.strictEqual(rec.dailyFixed, 273.33);
  assert.ok(rec.netProfit < 0, '默认固定成本下净利应为负');
  assert.strictEqual(view.revenue, '￥25.00');

  const picker = domain.getDocumentPickerView();
  assert.strictEqual(picker.documents[0].revenue, '￥25.00');
  assert.strictEqual(picker.documents[0].profit, fmt.signedMoney(rec.netProfit));

  const detail = domain.getHistoryDetail(rec.id);
  const revenueMetric = detail.metrics.find((m) => m.key === 'revenue');
  assert.strictEqual(revenueMetric.value, '￥25.00');
  assert.strictEqual(detail.products.length, 3);
  assert.strictEqual(detail.products[0].qtyText, '销量 10 件');
});

check('旧版另存为记录：加载时自动修复空指标', () => {
  store.clear();
  const product = store.get().products[0];
  domain.updateProductSales(product.id, { sales: 10 });
  // 构造旧版 saveDocumentAs 写出的坏记录：指标全为 0，快照里有销量
  const data = store.get();
  const legacyRecord = {
    id: 'legacy-saveas',
    date: '2026-01-01',
    docName: '旧文档',
    revenue: 0,
    netProfit: 0,
    dailyFixed: 0,
    variableCost: 0,
    breakeven: 0,
    mode: 'table',
    totalQty: 0,
    snapshot: {
      products: data.products.map((p) => ({
        id: p.id,
        name: p.name,
        batch: p.batch,
        unitMaterials: p.unitMaterials,
        lossRate: p.lossRate,
        materialCost: p.materialCost,
        price: p.price,
        sales: p.id === product.id ? 10 : 0,
        pricingPlans: p.pricingPlans
      })),
      expenses: data.expenses,
      days: data.days,
      estimatedDailyOutput: data.estimatedDailyOutput,
      targetMargin: data.targetMargin,
      quickRevenue: 0
    }
  };
  wx.removeStorageSync(store.KEY);
  wx.setStorageSync('cost_counting_store_v1', {
    products: data.products,
    expenses: data.expenses,
    days: data.days,
    estimatedDailyOutput: data.estimatedDailyOutput,
    targetMargin: data.targetMargin,
    history: [legacyRecord]
  });

  const detail = domain.getHistoryDetail('legacy-saveas');
  const revenueMetric = detail.metrics.find((m) => m.key === 'revenue');
  const qtyMetric = detail.metrics.find((m) => m.key === 'totalQty');
  assert.strictEqual(revenueMetric.value, '￥25.00', '旧记录的营收指标应被修复');
  assert.strictEqual(qtyMetric.value, '10 件', '旧记录的销量指标应被修复');
  assert.strictEqual(detail.products[0].qtyText, '销量 10 件');

  const picker = domain.getDocumentPickerView();
  assert.strictEqual(picker.documents[0].revenue, '￥25.00', '文档列表也应显示修复后的营收');
});

check('archiveDailyRecord：归档记录写入按规则生成的文档名', () => {
  store.clear();
  domain.setStoreName('馒头店');
  const rec = domain.archiveDailyRecord('table', 0).record;
  assert.ok(rec.docName.indexOf('馒头店') === 0);
  assert.ok(rec.docName.indexOf('营收') > 0);
});

check('getDocumentPickerView：文档列表带 docName', () => {
  store.clear();
  domain.setStoreName('馒头店');
  domain.archiveDailyRecord('table', 0);
  const picker = domain.getDocumentPickerView();
  assert.strictEqual(picker.documents.length, 1);
  assert.ok(picker.documents[0].docName.indexOf('馒头店') === 0);
});

check('createNewDocument：清空未归档文档名称，按规则重新预生成', () => {
  store.clear();
  domain.renameDocument('临时名字');
  const view = domain.createNewDocument();
  assert.notStrictEqual(view.docName, '临时名字');
  assert.strictEqual(store.get().draftDocName, undefined);
});

/* ======================== page/sale 文档菜单契约 ======================== */
group('page/sale —— 右上角文档菜单');

function loadSalePageConfigForMenu() {
  const salePath = path.join(ROOT, 'pages/sale/sale.js');
  let pageConfig = null;
  const prevPage = global.Page;
  global.Page = (config) => {
    pageConfig = config;
  };
  try {
    delete require.cache[require.resolve(salePath)];
    require(salePath);
  } finally {
    global.Page = prevPage;
  }
  assert.ok(pageConfig, 'Page 配置应被注册');
  return pageConfig;
}

function createMenuPageContext() {
  return {
    data: {
      docMenu: { open: false },
      docName: '2026-11-10营收',
      mode: 'table',
      quickRevenue: ''
    },
    setData(patch, cb) {
      this.data = Object.assign({}, this.data, patch);
      if (typeof patch === 'object' && patch['docMenu.open'] !== undefined) {
        this.data.docMenu = Object.assign({}, this.data.docMenu, { open: patch['docMenu.open'] });
      }
      if (cb) cb();
    },
    applyView(view) {
      this.data = Object.assign({}, this.data, view);
    },
    closeDocMenu() {
      this.data.docMenu = Object.assign({}, this.data.docMenu, { open: false });
    }
  };
}

check('sale 页面：文档菜单可展开与收起', () => {
  const pageConfig = loadSalePageConfigForMenu();
  const ctx = createMenuPageContext();
  pageConfig.toggleDocMenu.call(ctx);
  assert.strictEqual(ctx.data.docMenu.open, true);
  pageConfig.toggleDocMenu.call(ctx);
  assert.strictEqual(ctx.data.docMenu.open, false);
});

check('sale 页面：另存为生成新文档并刷新视图', () => {
  store.clear();
  const product = store.get().products[0];
  domain.updateProductSales(product.id, { sales: 10 });
  const pageConfig = loadSalePageConfigForMenu();
  const ctx = createMenuPageContext();
  ctx.applyView = function applyView(view) {
    this.data = Object.assign({}, this.data, view);
  };

  const prevShowToast = global.wx.showToast;
  let toastTitle = '';
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.onDocMenuSaveAs.call(ctx);
  } finally {
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(toastTitle, APP_CONFIG.document.saveAsToast);
  assert.strictEqual(store.get().history.length, 1);
  assert.strictEqual(store.get().history[0].revenue, 25);
  assert.strictEqual(store.get().history[0].totalQty, 10);
  assert.strictEqual(ctx.data.docMenu.open, false);
});

check('sale 页面：重命名弹窗确认后写入新名称', () => {
  store.clear();
  const pageConfig = loadSalePageConfigForMenu();
  const ctx = createMenuPageContext();
  ctx.applyView = function applyView(view) {
    this.data = Object.assign({}, this.data, view);
  };

  const prevShowModal = global.wx.showModal;
  global.wx.showModal = (opts) => {
    opts.success({ confirm: true, content: '我的营收文档' });
  };
  const prevShowToast = global.wx.showToast;
  global.wx.showToast = () => {};
  try {
    pageConfig.onDocMenuRename.call(ctx);
  } finally {
    global.wx.showModal = prevShowModal;
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(ctx.data.docName, '我的营收文档');
  assert.strictEqual(store.get().draftDocName, '我的营收文档');
});

check('sale 页面：重命名弹窗取消时不改动文档', () => {
  store.clear();
  const pageConfig = loadSalePageConfigForMenu();
  const ctx = createMenuPageContext();
  ctx.applyView = function applyView(view) {
    this.data = Object.assign({}, this.data, view);
  };

  const prevShowModal = global.wx.showModal;
  global.wx.showModal = (opts) => {
    opts.success({ confirm: false, content: '不该生效' });
  };
  try {
    pageConfig.onDocMenuRename.call(ctx);
  } finally {
    global.wx.showModal = prevShowModal;
  }
  assert.strictEqual(ctx.data.docName, '2026-11-10营收');
  assert.strictEqual(store.get().draftDocName, undefined);
});

/* ======================== page/products 店名设置契约 ======================== */
group('page/products —— 店名设置');

function loadProductsPageConfig() {
  const productsPath = path.join(ROOT, 'pages/products/products.js');
  let pageConfig = null;
  const prevPage = global.Page;
  global.Page = (config) => {
    pageConfig = config;
  };
  try {
    delete require.cache[require.resolve(productsPath)];
    require(productsPath);
  } finally {
    global.Page = prevPage;
  }
  assert.ok(pageConfig, 'Page 配置应被注册');
  return pageConfig;
}

function createProductsPageContext() {
  return {
    data: JSON.parse(JSON.stringify(loadProductsPageConfig().data)),
    /** 支持 'expenses[0].monthlyAmountText' 这类 setData 路径 */
    setData(patch, cb) {
      Object.keys(patch).forEach((key) => {
        const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
        let node = this.data;
        for (let i = 0; i < parts.length - 1; i += 1) {
          node = node[parts[i]];
        }
        node[parts[parts.length - 1]] = patch[key];
      });
      if (cb) cb();
    },
    /** 刷新视图：测试里只记录调用，避免依赖真实渲染 */
    refresh() {
      this.refreshed = true;
    },
    /** 固定成本汇总刷新：测试里只记录调用 */
    refreshListAndSummary() {
      this.summaryRefreshed = true;
    }
  };
}

check('products 页面：店名输入只更新输入态，不立即落盘', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  pageConfig.onStoreNameInput.call(ctx, { detail: { value: '馒头店' } });
  assert.strictEqual(ctx.data.storeNameInput, '馒头店');
  assert.strictEqual(store.get().storeName, '');
});

check('products 页面：店名失焦时保存并刷新设置项', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  pageConfig.onStoreNameInput.call(ctx, { detail: { value: '馒头店' } });

  const prevShowToast = global.wx.showToast;
  global.wx.showToast = () => {};
  try {
    pageConfig.saveStoreName.call(ctx);
  } finally {
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(store.get().storeName, '馒头店');
  assert.strictEqual(ctx.data.storeNameView.storeName, '馒头店');
  assert.strictEqual(ctx.data.storeNameView.label, APP_CONFIG.store.nameLabel);
});

check('products 页面：长按确认后删除产品并刷新列表', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  const list = domain.getProductListView();
  const target = list[0];
  ctx.data.list = list;

  const prevShowModal = global.wx.showModal;
  const prevShowToast = global.wx.showToast;
  let confirmed = false;
  let toastTitle = '';
  global.wx.showModal = (opts) => {
    assert.strictEqual(opts.title, APP_CONFIG.productList.deleteTitle);
    assert.ok(opts.content.includes(target.name));
    confirmed = true;
    opts.success({ confirm: true });
  };
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.deleteProduct.call(ctx, {
      currentTarget: { dataset: { id: target.id } }
    });
  } finally {
    global.wx.showModal = prevShowModal;
    global.wx.showToast = prevShowToast;
  }
  assert.strictEqual(confirmed, true);
  assert.strictEqual(toastTitle, APP_CONFIG.productList.deletedToast);
  assert.strictEqual(ctx.refreshed, true);
  assert.strictEqual(store.get().products.length, list.length - 1);
  assert.strictEqual(
    store.get().products.some((p) => String(p.id) === String(target.id)),
    false
  );
});

check('products 页面：取消删除时不删除产品', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  const list = domain.getProductListView();
  const target = list[0];
  ctx.data.list = list;

  const prevShowModal = global.wx.showModal;
  global.wx.showModal = (opts) => {
    opts.success({ confirm: false });
  };
  try {
    pageConfig.deleteProduct.call(ctx, {
      currentTarget: { dataset: { id: target.id } }
    });
  } finally {
    global.wx.showModal = prevShowModal;
  }
  assert.strictEqual(store.get().products.length, list.length);
});

check('products 页面：新增设备折旧后清空表单并刷新汇总', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  ctx.data.newDepName = '压面机';
  ctx.data.newDepCost = '600';
  ctx.data.newDepYears = '3';

  const prevShowToast = global.wx.showToast;
  let toastTitle = '';
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.addDepreciationExpense.call(ctx);
  } finally {
    global.wx.showToast = prevShowToast;
  }

  assert.strictEqual(toastTitle, APP_CONFIG.depreciation.addedToast);
  assert.strictEqual(ctx.data.newDepName, '');
  assert.strictEqual(ctx.data.newDepCost, '');
  assert.strictEqual(ctx.data.newDepYears, '');
  assert.strictEqual(ctx.data.newDepPreview, '￥0.00');
  assert.strictEqual(ctx.summaryRefreshed, true);
  const row = ctx.data.expenses.find((e) => e.name === '压面机');
  assert.ok(row);
  assert.strictEqual(row.monthlyAmountText, '￥16.66');
  assert.strictEqual(
    store.get().expenses.some((e) => e.name === '压面机' && e.amount === 16.66),
    true
  );
});

check('products 页面：修改折旧年限实时刷新月折旧且不回写输入', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  const view = domain.addDepreciationExpense('压面机', 600, 3);
  ctx.data.expenses = view.expenses;
  ctx.syncExpenseMonthlyText = pageConfig.syncExpenseMonthlyText.bind(ctx);
  const id = view.expenses.find((e) => e.name === '压面机').id;

  pageConfig.onExpYearsInput.call(ctx, {
    currentTarget: { dataset: { id } },
    detail: { value: '2' }
  });

  const row = ctx.data.expenses.find((e) => String(e.id) === String(id));
  assert.strictEqual(row.monthlyAmountText, '￥25.00');
  // 输入态保持用户正在编辑的值，避免光标跳动
  assert.strictEqual(row.years, '3');
  assert.strictEqual(store.get().expenses.find((e) => String(e.id) === String(id)).amount, 25);
});

check('products 页面：折旧年限失焦超限时恢复合法值并提示', () => {
  store.clear();
  const pageConfig = loadProductsPageConfig();
  const ctx = createProductsPageContext();
  const view = domain.addDepreciationExpense('压面机', 600, 3);
  ctx.data.expenses = view.expenses;
  ctx.syncExpenseMonthlyText = pageConfig.syncExpenseMonthlyText.bind(ctx);
  ctx.restoreDepreciationRow = pageConfig.restoreDepreciationRow.bind(ctx);
  const id = view.expenses.find((e) => e.name === '压面机').id;

  const prevShowToast = global.wx.showToast;
  let toastTitle = '';
  global.wx.showToast = (opts) => {
    toastTitle = opts && opts.title;
  };
  try {
    pageConfig.onExpDepreciationBlur.call(ctx, {
      currentTarget: { dataset: { id, field: 'years' } },
      detail: { value: String(APP_CONFIG.depreciation.maxYears + 1) }
    });
  } finally {
    global.wx.showToast = prevShowToast;
  }

  assert.ok(toastTitle.includes('使用年限'));
  const row = ctx.data.expenses.find((e) => String(e.id) === String(id));
  assert.strictEqual(row.years, '3');
  assert.strictEqual(row.monthlyAmountText, '￥16.66');
  assert.strictEqual(store.get().expenses.find((e) => String(e.id) === String(id)).years, 3);
});

/* ======================== share 契约 ======================== */
group('share —— 分享内容与启动路由');

const share = require(path.join(ROOT, 'logic/share.js'));

check('share：转发给朋友的内容为固定标题 + 落地页路径，且不带任何 query', () => {
  const content = share.buildShareContent();
  assert.strictEqual(content.title, APP_CONFIG.share.title);
  assert.strictEqual(content.path, APP_CONFIG.ui.salePath);
  // 需求为「无参数传递」：path 不得携带 query
  assert.strictEqual(content.path.indexOf('?'), -1);
  assert.strictEqual(content.path.indexOf('='), -1);
});

check('share：转发内容不包含空的 imageUrl 键', () => {
  const content = share.buildShareContent();
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(content, 'imageUrl'),
    false,
    'imageUrl 为空时应整个省略，避免微信拿到空串'
  );
});

check('share：朋友圈内容只有标题，不含 path 键', () => {
  const content = share.buildTimelineContent();
  assert.strictEqual(content.title, APP_CONFIG.share.title);
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(content, 'path'),
    false,
    '朋友圈分享不支持自定义 path'
  );
});

check('share：配置了封面图时 imageUrl 出现在分享内容中', () => {
  const prev = APP_CONFIG.share.imageUrl;
  // APP_CONFIG 为只读常量，用 defineProperty 临时覆盖以验证分支
  Object.defineProperty(APP_CONFIG.share, 'imageUrl', {
    value: '/assets/share.png',
    configurable: true
  });
  try {
    assert.strictEqual(share.buildShareContent().imageUrl, '/assets/share.png');
    assert.strictEqual(share.buildTimelineContent().imageUrl, '/assets/share.png');
  } finally {
    Object.defineProperty(APP_CONFIG.share, 'imageUrl', {
      value: prev,
      configurable: true
    });
  }
});

check('share：场景值 1154 / 1155 判定为朋友圈单页模式', () => {
  assert.strictEqual(share.isSinglePageMode(1154), true);
  assert.strictEqual(share.isSinglePageMode(1155), true);
});

check('share：普通场景值不判定为单页模式', () => {
  assert.strictEqual(share.isSinglePageMode(1001), false);
  assert.strictEqual(share.isSinglePageMode(1007), false);
  assert.strictEqual(share.isSinglePageMode(1044), false);
});

check('share：场景值缺失时回落到 wx.getLaunchOptionsSync', () => {
  const prev = global.wx.getLaunchOptionsSync;
  global.wx.getLaunchOptionsSync = () => ({ path: '/pages/sale/sale', scene: 1154 });
  try {
    assert.strictEqual(share.isSinglePageMode(), true);
  } finally {
    global.wx.getLaunchOptionsSync = prev;
  }
});

check('share：读取启动选项失败时按非单页模式处理', () => {
  const prev = global.wx.getLaunchOptionsSync;
  global.wx.getLaunchOptionsSync = () => {
    throw new Error('基础库不支持');
  };
  try {
    assert.strictEqual(share.isSinglePageMode(), false);
  } finally {
    global.wx.getLaunchOptionsSync = prev;
  }
});

check('share：无 getLaunchOptionsSync 能力时按非单页模式处理', () => {
  const prev = global.wx.getLaunchOptionsSync;
  delete global.wx.getLaunchOptionsSync;
  try {
    assert.strictEqual(share.isSinglePageMode(), false);
  } finally {
    global.wx.getLaunchOptionsSync = prev;
  }
});

check('share：分享落地页启动时不跳转，直达默认文档', () => {
  const route = share.resolveLaunchRoute({ path: APP_CONFIG.ui.salePath, scene: 1007 });
  assert.strictEqual(route.shouldRedirect, false);
  assert.strictEqual(route.reason, 'share-entry');
  assert.strictEqual(route.redirectPath, '');
});

check('share：落地页路径大小写与前导斜杠差异不影响判定', () => {
  const route = share.resolveLaunchRoute({ path: APP_CONFIG.ui.salePath.toUpperCase(), scene: 1007 });
  assert.strictEqual(route.shouldRedirect, false);
  assert.strictEqual(route.reason, 'share-entry');
});

check('share：单页模式不跳转（微信禁止单页模式跳页）', () => {
  const route = share.resolveLaunchRoute({ path: '/pages/sale/sale', scene: 1154 });
  assert.strictEqual(route.shouldRedirect, false);
  assert.strictEqual(route.reason, 'single-page-mode');
});

check('share：普通启动跳转到选择操作文档页', () => {
  const route = share.resolveLaunchRoute({ path: '/pages/documents/documents', scene: 1001 });
  assert.strictEqual(route.shouldRedirect, true);
  assert.strictEqual(route.reason, 'default-entry');
  assert.strictEqual(route.redirectPath, APP_CONFIG.app.documentPickerPath);
});

check('share：启动选项缺失时回落到 wx.getLaunchOptionsSync', () => {
  const prev = global.wx.getLaunchOptionsSync;
  global.wx.getLaunchOptionsSync = () => ({ path: APP_CONFIG.ui.salePath, scene: 1007 });
  try {
    const route = share.resolveLaunchRoute();
    assert.strictEqual(route.shouldRedirect, false);
    assert.strictEqual(route.reason, 'share-entry');
  } finally {
    global.wx.getLaunchOptionsSync = prev;
  }
});

check('share：路由决策异常时降级为跳转文档选择页，不阻断启动', () => {
  const route = share.resolveLaunchRoute({
    get path() {
      throw new Error('options 异常');
    }
  });
  assert.strictEqual(route.shouldRedirect, true);
  assert.strictEqual(route.reason, 'default-entry');
  assert.strictEqual(route.redirectPath, APP_CONFIG.app.documentPickerPath);
});

/* ======================== page 分享钩子契约 ======================== */
group('page —— 分享钩子');

function loadPageConfigForShare(relPath) {
  const abs = path.join(ROOT, relPath);
  let pageConfig = null;
  const prevPage = global.Page;
  global.Page = (config) => {
    pageConfig = config;
  };
  try {
    delete require.cache[require.resolve(abs)];
    require(abs);
  } finally {
    global.Page = prevPage;
  }
  assert.ok(pageConfig, 'Page 配置应被注册');
  return pageConfig;
}

check('页面：四个页面均暴露 onShareAppMessage 与 onShareTimeline', () => {
  const pages = [
    'pages/sale/sale.js',
    'pages/products/products.js',
    'pages/profit/profit.js',
    'pages/documents/documents.js'
  ];
  pages.forEach((rel) => {
    const pageConfig = loadPageConfigForShare(rel);
    assert.strictEqual(typeof pageConfig.onShareAppMessage, 'function', `${rel} 缺少 onShareAppMessage`);
    assert.strictEqual(typeof pageConfig.onShareTimeline, 'function', `${rel} 缺少 onShareTimeline`);
  });
});

check('页面：onShareAppMessage 返回固定标题与无参数落地页', () => {
  const pages = [
    'pages/sale/sale.js',
    'pages/products/products.js',
    'pages/profit/profit.js',
    'pages/documents/documents.js'
  ];
  pages.forEach((rel) => {
    const pageConfig = loadPageConfigForShare(rel);
    const content = pageConfig.onShareAppMessage.call({});
    assert.strictEqual(content.title, APP_CONFIG.share.title, `${rel} 标题不符`);
    assert.strictEqual(content.path, APP_CONFIG.ui.salePath, `${rel} 落地页不符`);
    assert.strictEqual(content.path.indexOf('?'), -1, `${rel} 落地页不得携带 query`);
  });
});

check('页面：onShareTimeline 返回固定标题且无 path', () => {
  const pages = [
    'pages/sale/sale.js',
    'pages/products/products.js',
    'pages/profit/profit.js',
    'pages/documents/documents.js'
  ];
  pages.forEach((rel) => {
    const pageConfig = loadPageConfigForShare(rel);
    const content = pageConfig.onShareTimeline.call({});
    assert.strictEqual(content.title, APP_CONFIG.share.title, `${rel} 标题不符`);
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(content, 'path'),
      false,
      `${rel} 朋友圈内容不得包含 path`
    );
  });
});

/* ======================== 结果 ======================== */
console.log('\n================ 结果 ================');
if (failed === 0) {
  console.log(`全部通过 — ${passed} 项通过，0 失败项`);
  process.exit(0);
} else {
  console.log(`存在 ${failed} 项失败（共 ${passed + failed} 项）`);
  failures.forEach((f) => console.log(`  - ${f.name}: ${f.message}`));
  process.exit(1);
}
