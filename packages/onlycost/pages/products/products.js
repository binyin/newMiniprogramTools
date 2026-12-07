/**
 * 产品目录与成本录入页
 *
 * 职责
 *   渲染产品列表、固定成本面板与编辑弹窗，把用户交互转交 logic/domain 处理。
 *   本文件不含任何成本或利润计算；成本口径全部由 domain 给出。
 *
 * 输入
 *   产品列表 domain.getProductListView()、固定成本 domain.getExpenseView()
 *
 * 输出
 *   页面 data：产品列表、固定开支明细、营业天数、每日预估产量、固定成本汇总
 *
 * 依赖
 *   logic/domain : 领域服务层，取数与业务操作
 *   logic/logger : 错误日志
 *   logic/calc   : 仅使用 num() 做输入文本转数值
 *   logic/format : 仅用于输入态金额展示
 *   logic/share  : 分享内容构造（转发给朋友 / 朋友圈）
 */

const domain = require('../../logic/domain.js');
const { APP_CONFIG } = require('../../logic/config.js');
const { logger } = require('../../logic/logger.js');
const { num } = require('../../logic/calc.js');
const { ErrorCode } = require('../../logic/errors.js');
const fmt = require('../../logic/format.js');
const { buildShareContent, buildTimelineContent } = require('../../logic/share.js');

const log = logger.child('page:products');

/** 未填写原值/年限时的月折旧预览文案 */
const EMPTY_DEPRECIATION_PREVIEW = domain.getDepreciationPreview('', '').monthlyText;

/** 弹窗初始数据 */
function initialModalData() {
  return {
    /** 是否显示弹窗 */
    showModal: false,
    /** 弹窗标题 */
    modalTitle: '新建产品与成本核算',
    /** 编辑目标 ID，空字符串表示新建 */
    editId: '',
    /** 产品名称输入 */
    editName: '',
    /** 售价输入 */
    editPrice: '',
    /** 损耗率百分数输入（如 3 表示 3%） */
    editLoss: '',
    /** 这批产量输入 */
    batchOutput: '',
    /** 批次材料明细（amount 为整批总金额输入文本） */
    batchMaterials: [],
    /** 单件另加成本明细（amount 为每件金额输入文本） */
    unitMaterials: [],
    /** 单件区是否展开 */
    unitOpen: false,
    /** 批次区至少保留行数 */
    minBatchRows: 1,
    /** 弹窗静态文案 */
    texts: {},
    /** 批次材料合计 */
    batchTotalText: '￥0.00',
    /** 批次每件摊分 */
    batchPerUnitText: '￥0.00',
    /** 单件另加合计 */
    unitTotalText: '￥0.00',
    /** 单件区折叠摘要 */
    unitSummaryText: '',
    /** 直接材料成本 */
    materialCostText: '￥0.00',
    /** 不含损耗的直接成本 */
    baseCostText: '￥0.00',
    /** 损耗金额 */
    lossAmountText: '￥0.00',
    /** 损耗率展示 */
    lossRateText: '3%',
    /** 单件毛利预览 */
    previewGrossProfit: '￥0.00',
    /** 毛利率预览 */
    previewGrossMargin: '0.0%',
    /** 毛利率配色 */
    previewGrossMarginClass: 'highlight',
    /** 建议售价（按目标毛利率倒推并向上取整） */
    previewSuggest: '￥0.00'
  };
}

/**
 * 把领域草稿映射为弹窗数据
 * @param draft domain.getProductDraft() 返回值
 * @param patch 额外覆盖字段
 * @returns 可直接 setData 的对象
 */
function draftToModalData(draft, patch) {
  return Object.assign(initialModalData(), {
    editId: draft.editId,
    editName: draft.name,
    editPrice: draft.price,
    editLoss: draft.lossRate,
    batchOutput: draft.batchOutput,
    batchMaterials: draft.batchMaterials,
    unitMaterials: draft.unitMaterials,
    unitOpen: draft.unitOpen,
    minBatchRows: draft.minBatchRows,
    texts: draft.texts,
    materialCostText: draft.materialCostText,
    batchTotalText: draft.batchTotalText,
    batchPerUnitText: draft.batchPerUnitText,
    unitTotalText: draft.unitTotalText
  }, patch || {});
}

Page({
  data: {
    /** 产品列表视图 */
    list: [],
    /** 是否空数据 */
    showEmpty: true,
    /** 固定成本折叠面板是否展开 */
    accordionOpen: false,
    /** 固定成本折叠箭头文案 */
    accordionArrow: APP_CONFIG.ui.fixedCostClosed,
    /** 固定开支列表 */
    expenses: [],
    /** 新增开支名称输入 */
    newExpName: '',
    /** 新增开支金额输入 */
    newExpAmount: '',
    /** 设备折旧新增表单文案 */
    depreciationUi: APP_CONFIG.depreciation,
    /** 新增设备名称输入 */
    newDepName: '',
    /** 新增设备原值输入 */
    newDepCost: '',
    /** 新增设备使用年限输入 */
    newDepYears: '',
    /** 新增设备月折旧预览文案 */
    newDepPreview: EMPTY_DEPRECIATION_PREVIEW,
    /** 每月营业天数输入 */
    days: '30',
    /** 每日预估产量输入 */
    estimatedDailyOutput: '400',
    /** 每日固定总开支文案 */
    dailyFixedText: '￥0.00',
    /** 每月固定总开支文案 */
    monthlyFixedText: '￥0.00',
    /** 店名设置项视图 */
    storeNameView: {
      /** 店名输入文本 */
      storeName: '',
      /** 设置项标题 */
      label: '',
      /** 输入框占位文案 */
      placeholder: '',
      /** 设置项说明 */
      hint: ''
    },
    /** 店名输入中的临时文本（避免刷新时被存储值覆盖） */
    storeNameInput: ''
  },

  onLoad() {
    this.setData(initialModalData());
  },

  onShow() {
    this.refresh();
  },

  /** 转发给朋友：固定文案、无参数，落地页直达默认文档 */
  onShareAppMessage() {
    return buildShareContent();
  },

  /** 分享到朋友圈：微信不支持自定义 path，只固定标题 */
  onShareTimeline() {
    return buildTimelineContent();
  },

  /** 读取最新产品列表与固定成本视图 */
  refresh() {
    try {
      const list = domain.getProductListView();
      const view = domain.getExpenseView(this.data.accordionOpen);
      const storeNameView = domain.getStoreNameView();
      this.setData(
        Object.assign({}, view, {
          list,
          showEmpty: list.length === 0,
          storeNameView: Object.assign({}, storeNameView, {
            // 用户正在输入时保留输入框内容，不被存储值覆盖
            storeName: this.data.storeNameInput || storeNameView.storeName
          }),
          // 保留用户正在输入的新增开支字段，不被存储数据覆盖
          newExpName: this.data.newExpName,
          newExpAmount: this.data.newExpAmount,
          newDepName: this.data.newDepName,
          newDepCost: this.data.newDepCost,
          newDepYears: this.data.newDepYears,
          newDepPreview: this.data.newDepPreview
        })
      );
    } catch (e) {
      log.errorFrom(e, { module: 'products.refresh' });
      wx.showToast({ title: '数据读取失败，请重试', icon: 'none' });
    }
  },

  // ---------- 店名设置 ----------

  /** 店名输入（仅更新输入态，失焦时才落盘） */
  onStoreNameInput(e) {
    this.setData({ storeNameInput: e.detail.value });
  },

  /** 店名失焦：保存到本地 */
  saveStoreName() {
    const value = this.data.storeNameInput;
    try {
      const view = domain.setStoreName(value);
      this.setData({
        storeNameView: view,
        storeNameInput: view.storeName
      });
      wx.showToast({ title: APP_CONFIG.store.nameSavedToast, icon: 'none', duration: 1200 });
    } catch (e) {
      log.errorFrom(e, { module: 'products.saveStoreName', length: String(value || '').length });
      wx.showToast({ title: '店名保存失败，请重试', icon: 'none' });
    }
  },

  /**
   * 刷新产品列表与固定成本汇总，但不动开支/天数/产量输入框，避免输入失焦。
   * 固定开支或分摊参数变化会影响每件产品的分摊固定成本与净利。
   */
  refreshListAndSummary() {
    try {
      const list = domain.getProductListView();
      const view = domain.getExpenseView(this.data.accordionOpen);
      this.setData({
        list,
        showEmpty: list.length === 0,
        dailyFixedText: view.dailyFixedText,
        monthlyFixedText: view.monthlyFixedText
      });
    } catch (e) {
      log.errorFrom(e, { module: 'products.refreshListAndSummary' });
    }
  },

  // ---------- 固定成本 ----------

  /** 切换固定成本折叠面板 */
  toggleExpenseAccordion() {
    const view = domain.getExpenseView(!this.data.accordionOpen);
    this.setData(
      Object.assign({}, view, {
        newExpName: this.data.newExpName,
        newExpAmount: this.data.newExpAmount,
        newDepName: this.data.newDepName,
        newDepCost: this.data.newDepCost,
        newDepYears: this.data.newDepYears,
        newDepPreview: this.data.newDepPreview
      })
    );
  },

  /** 修改固定开支项目名称 */
  onExpNameInput(e) {
    const id = e.currentTarget.dataset.id;
    try {
      domain.updateExpense(id, { name: e.detail.value });
    } catch (err) {
      log.errorFrom(err, { module: 'products.onExpNameInput', id });
    }
  },

  /** 修改固定开支金额，并同步刷新产品分摊与净利 */
  onExpAmountInput(e) {
    const id = e.currentTarget.dataset.id;
    try {
      domain.updateExpense(id, { amount: e.detail.value });
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.onExpAmountInput', id });
    }
  },

  /**
   * 同步折旧行的月折旧文案
   *
   * 只更新派生字段，避免覆盖用户正在输入的原值/年限。
   * @param id   开支 ID
   * @param view domain.updateDepreciationExpense 返回的视图
   */
  syncExpenseMonthlyText(id, view) {
    const row = (view.expenses || []).find((item) => String(item.id) === String(id));
    const index = (this.data.expenses || []).findIndex(
      (item) => String(item.id) === String(id)
    );
    if (!row || index < 0) return;
    this.setData({ [`expenses[${index}].monthlyAmountText`]: row.monthlyAmountText });
  },

  /** 修改折旧项的原值，并实时刷新月折旧 */
  onExpOriginalCostInput(e) {
    const id = e.currentTarget.dataset.id;
    const value = e.detail.value;
    // 输入过程中允许暂时为空或不完整，只有合法值才落盘
    if (!(num(value) > 0)) return;
    try {
      const view = domain.updateDepreciationExpense(id, { originalCost: value });
      this.syncExpenseMonthlyText(id, view);
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.onExpOriginalCostInput', id, value });
    }
  },

  /** 修改折旧项的使用年限，并实时刷新月折旧 */
  onExpYearsInput(e) {
    const id = e.currentTarget.dataset.id;
    const value = e.detail.value;
    if (!(num(value) > 0)) return;
    try {
      const view = domain.updateDepreciationExpense(id, { years: value });
      this.syncExpenseMonthlyText(id, view);
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.onExpYearsInput', id, value });
    }
  },

  /**
   * 折旧输入失焦：校验并落盘；非法值恢复为存储中的合法值
   *
   * 输入过程中不打断用户（允许暂时为空），失焦时再给出明确反馈。
   */
  onExpDepreciationBlur(e) {
    const id = e.currentTarget.dataset.id;
    const field = e.currentTarget.dataset.field;
    if (field !== 'originalCost' && field !== 'years') return;
    const value = e.detail.value;

    try {
      const view = domain.updateDepreciationExpense(id, { [field]: value || 0 });
      this.syncExpenseMonthlyText(id, view);
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.onExpDepreciationBlur', id, field, value });
      this.restoreDepreciationRow(id);
      wx.showToast({ title: err.message, icon: 'none' });
    }
  },

  /**
   * 把折旧行恢复为存储中的合法值
   * @param id 开支 ID
   */
  restoreDepreciationRow(id) {
    try {
      const view = domain.getExpenseView(this.data.accordionOpen);
      const row = (view.expenses || []).find((item) => String(item.id) === String(id));
      const index = (this.data.expenses || []).findIndex(
        (item) => String(item.id) === String(id)
      );
      if (!row || index < 0) return;
      this.setData({
        [`expenses[${index}].originalCost`]: row.originalCost,
        [`expenses[${index}].years`]: row.years,
        [`expenses[${index}].monthlyAmountText`]: row.monthlyAmountText
      });
    } catch (e) {
      log.errorFrom(e, { module: 'products.restoreDepreciationRow', id });
    }
  },

  /** 删除固定开支项 */
  deleteExpense(e) {
    const id = e.currentTarget.dataset.id;
    try {
      const view = domain.removeExpense(id);
      this.setData(Object.assign({}, view, { accordionOpen: this.data.accordionOpen }));
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.deleteExpense', id });
      wx.showToast({ title: '删除失败，项目不存在', icon: 'none' });
    }
  },

  /** 新增固定开支名称输入 */
  onNewExpNameInput(e) {
    this.setData({ newExpName: e.detail.value });
  },

  /** 新增固定开支金额输入 */
  onNewExpAmountInput(e) {
    this.setData({ newExpAmount: e.detail.value });
  },

  /** 新增固定开支项 */
  addExpense() {
    try {
      const view = domain.addExpense(this.data.newExpName, this.data.newExpAmount);
      this.setData(
        Object.assign({}, view, {
          accordionOpen: this.data.accordionOpen,
          newExpName: '',
          newExpAmount: ''
        })
      );
      this.refreshListAndSummary();
      wx.showToast({ title: '已添加', icon: 'success', duration: 1200 });
    } catch (e) {
      log.errorFrom(e, { module: 'products.addExpense' });
      wx.showToast({ title: '请填写项目与金额', icon: 'none' });
    }
  },

  /** 新增设备名称输入 */
  onNewDepNameInput(e) {
    this.setData({ newDepName: e.detail.value });
  },

  /** 新增设备原值输入 */
  onNewDepCostInput(e) {
    this.setData({ newDepCost: e.detail.value });
    this.refreshDepreciationPreview();
  },

  /** 新增设备使用年限输入 */
  onNewDepYearsInput(e) {
    this.setData({ newDepYears: e.detail.value });
    this.refreshDepreciationPreview();
  },

  /** 刷新新增设备的月折旧预览 */
  refreshDepreciationPreview() {
    try {
      const preview = domain.getDepreciationPreview(
        this.data.newDepCost,
        this.data.newDepYears
      );
      this.setData({ newDepPreview: preview.monthlyText });
    } catch (e) {
      log.errorFrom(e, { module: 'products.refreshDepreciationPreview' });
    }
  },

  /** 新增设备折旧项（原值 ÷ 年限 ÷ 12 计入每月固定成本） */
  addDepreciationExpense() {
    try {
      const view = domain.addDepreciationExpense(
        this.data.newDepName,
        this.data.newDepCost,
        this.data.newDepYears
      );
      this.setData(
        Object.assign({}, view, {
          accordionOpen: this.data.accordionOpen,
          // 保留普通开支输入态，避免被视图刷新清空
          newExpName: this.data.newExpName,
          newExpAmount: this.data.newExpAmount,
          newDepName: '',
          newDepCost: '',
          newDepYears: '',
          newDepPreview: EMPTY_DEPRECIATION_PREVIEW
        })
      );
      this.refreshListAndSummary();
      wx.showToast({
        title: APP_CONFIG.depreciation.addedToast,
        icon: 'success',
        duration: 1200
      });
    } catch (e) {
      log.errorFrom(e, {
        module: 'products.addDepreciationExpense',
        name: this.data.newDepName,
        originalCost: this.data.newDepCost,
        years: this.data.newDepYears
      });
      const title =
        e && e.code === ErrorCode.ValidationFailed
          ? e.message
          : APP_CONFIG.depreciation.invalidToast;
      wx.showToast({ title, icon: 'none' });
    }
  },

  /** 修改每月营业天数 */
  onDaysInput(e) {
    try {
      domain.updateConfig({ days: e.detail.value });
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.onDaysInput' });
    }
  },

  /** 修改全店每日预估总产量（固定成本分摊基数） */
  onOutputInput(e) {
    try {
      domain.updateConfig({ estimatedDailyOutput: e.detail.value });
      this.refreshListAndSummary();
    } catch (err) {
      log.errorFrom(err, { module: 'products.onOutputInput' });
    }
  },

  // ---------- 弹窗 ----------

  /** 新建产品 */
  openAddProduct() {
    try {
      const draft = domain.getProductDraft();
      this.setData(
        draftToModalData(draft, {
          showModal: true,
          modalTitle: '新建产品与成本核算'
        })
      );
      this.calcPreview();
    } catch (e) {
      log.errorFrom(e, { module: 'products.openAddProduct' });
      wx.showToast({ title: '打开失败，请重试', icon: 'none' });
    }
  },

  /** 编辑产品 */
  openEditProduct(e) {
    const id = e.currentTarget.dataset.id;
    try {
      const draft = domain.getProductDraft(id);
      this.setData(
        draftToModalData(draft, {
          showModal: true,
          modalTitle: `编辑产品: ${draft.name}`
        })
      );
      this.calcPreview();
    } catch (err) {
      log.errorFrom(err, { module: 'products.openEditProduct', id });
      wx.showToast({ title: '产品不存在', icon: 'none' });
    }
  },

  /**
   * 长按产品卡片：二次确认后删除该产品。
   * 删除只影响当前产品目录，不回溯修改已归档账本的历史快照。
   * @param {object} e 长按事件，data-id 为产品 ID
   */
  deleteProduct(e) {
    const dataset = e && e.currentTarget ? e.currentTarget.dataset : null;
    const id = dataset ? dataset.id : '';
    if (id === undefined || id === null || id === '') {
      log.warn('产品条目缺少 ID', { module: 'products.deleteProduct' });
      return;
    }
    const cfg = APP_CONFIG.productList;
    const product = (this.data.list || []).find((item) => String(item.id) === String(id));
    if (!product) {
      log.warn('产品不存在，忽略长按删除', { module: 'products.deleteProduct', id });
      wx.showToast({ title: cfg.notFoundToast, icon: 'none' });
      return;
    }
    wx.showModal({
      title: cfg.deleteTitle,
      content: cfg.deleteContentTemplate.replace('{name}', product.name),
      confirmText: cfg.deleteConfirmText,
      cancelText: cfg.deleteCancelText,
      confirmColor: cfg.deleteConfirmColor,
      success: (res) => {
        if (!res || !res.confirm) return;
        try {
          domain.removeProduct(id);
          this.refresh();
          wx.showToast({ title: cfg.deletedToast, icon: 'success' });
        } catch (err) {
          log.errorFrom(err, { module: 'products.deleteProduct', id });
          wx.showToast({ title: cfg.deleteFailedToast, icon: 'none' });
        }
      },
      fail: (err) => {
        log.errorFrom(err, { module: 'products.deleteProduct.modal', id });
      }
    });
  },

  /** 关闭弹窗 */
  closeModal() {
    this.setData(initialModalData());
  },

  /** 遮罩点击占位（阻止冒泡穿透） */
  noop() {},

  // ---------- 表单 ----------

  /** 产品名称输入 */
  onNameInput(e) {
    this.setData({ editName: e.detail.value });
  },

  /** 售价输入 */
  onPriceInput(e) {
    this.setData({ editPrice: e.detail.value });
    this.calcPreview();
  },

  /** 损耗率输入（百分数） */
  onLossInput(e) {
    this.setData({ editLoss: e.detail.value });
    this.calcPreview();
  },

  /** 批次产量输入 */
  onBatchOutput(e) {
    this.setData({ batchOutput: e.detail.value });
    this.calcPreview();
  },

  /**
   * 成本行输入（批次 / 单件共用）
   * data-list: 'batchMaterials' | 'unitMaterials'
   * data-idx : 行号
   * data-field: 'name' | 'amount'
   */
  onCostRowInput(e) {
    const list = e.currentTarget.dataset.list;
    const idx = Number(e.currentTarget.dataset.idx);
    const field = e.currentTarget.dataset.field;
    const rows = (this.data[list] || []).slice();
    if (!rows[idx] || (field !== 'name' && field !== 'amount')) {
      log.warn('成本行输入越界', { list, idx, field, length: rows.length });
      return;
    }
    const next = Object.assign({}, rows[idx]);
    next[field] = e.detail.value;
    rows[idx] = next;
    this.setData({ [list]: rows });
    this.calcPreview();
  },

  /**
   * 新增成本行（批次 / 单件共用）
   * data-list: 'batchMaterials' | 'unitMaterials'
   */
  addCostRow(e) {
    const list = e.currentTarget.dataset.list;
    if (list !== 'batchMaterials' && list !== 'unitMaterials') {
      log.warn('未知的成本行列表', { list });
      return;
    }
    this.setData({ [list]: (this.data[list] || []).concat([{ name: '', amount: '' }]) });
    this.calcPreview();
  },

  /**
   * 删除成本行（批次至少保留 minBatchRows 行）
   * data-list: 'batchMaterials' | 'unitMaterials'
   */
  removeCostRow(e) {
    const list = e.currentTarget.dataset.list;
    const idx = Number(e.currentTarget.dataset.idx);
    const rows = (this.data[list] || []).slice();
    if (!rows[idx]) {
      log.warn('删除成本行越界', { list, idx, length: rows.length });
      return;
    }
    if (list === 'batchMaterials' && rows.length <= num(this.data.minBatchRows)) {
      log.warn('批次材料至少保留一行', { length: rows.length, min: this.data.minBatchRows });
      wx.showToast({ title: '至少保留一行材料', icon: 'none' });
      return;
    }
    rows.splice(idx, 1);
    this.setData({ [list]: rows });
    this.calcPreview();
  },

  /** 展开/收起单件成本区 */
  toggleUnitSection() {
    this.setData({ unitOpen: !this.data.unitOpen });
  },

  /** 刷新直接材料成本与定价演算 */
  calcPreview() {
    try {
      const cost = domain.getDirectCostPreview({
        batchOutput: this.data.batchOutput,
        batchMaterials: this.data.batchMaterials,
        unitMaterials: this.data.unitMaterials,
        lossRate: this.data.editLoss
      });
      const preview = domain.getPricingPreview(cost.materialCost, num(this.data.editPrice));
      this.setData({
        batchTotalText: cost.batchTotalText,
        batchPerUnitText: cost.batchPerUnitText,
        unitTotalText: cost.unitTotalText,
        unitSummaryText: cost.unitSummaryText,
        materialCostText: cost.materialCostText,
        baseCostText: cost.baseCostText,
        lossAmountText: cost.lossAmountText,
        lossRateText: cost.lossRateText,
        previewGrossProfit: preview.grossProfit,
        previewGrossMargin: preview.grossMargin,
        previewGrossMarginClass: preview.grossMarginClass,
        previewSuggest: preview.suggest
      });
    } catch (e) {
      log.errorFrom(e, { module: 'products.calcPreview', editId: this.data.editId });
    }
  },

  // ---------- 保存 ----------

  /** 保存产品 */
  saveProduct() {
    try {
      domain.saveProduct({
        editId: this.data.editId,
        name: (this.data.editName || '').trim(),
        price: num(this.data.editPrice),
        batch: {
          output: this.data.batchOutput,
          materials: this.data.batchMaterials
        },
        unitMaterials: this.data.unitMaterials,
        lossRate: this.data.editLoss
      });
      this.closeModal();
      this.refresh();
      wx.showToast({ title: '已保存', icon: 'success', duration: 1200 });
    } catch (e) {
      log.errorFrom(e, {
        module: 'products.saveProduct',
        editId: this.data.editId,
        batchRows: (this.data.batchMaterials || []).length,
        unitRows: (this.data.unitMaterials || []).length
      });
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  }
});
