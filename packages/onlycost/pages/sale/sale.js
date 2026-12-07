/**
 * 盈利模拟页
 *
 * 核心职责
 *   把产品的销量转交给 logic/domain，实时展示总销量、保本线、营业额、利润
 *   以及每个单品的利润分析。拖动中只在内存里预览，松手才落盘；本文件不写任何
 *   成本或利润公式，只负责渲染与图表几何绘制。
 *
 * 输入
 *   销量滑轨 bindchanging / bindchange 事件：
 *     data-id、data-field、detail.value
 *   领域视图 domain.getSaleView 返回值
 *   文档模型：当前操作文档状态（docStatusText / hasActiveDoc）
 *
 * 输出
 *   页面 data：顶部四项指标、产品卡片行（销量 / 总利润 / 毛利率 /
 *   单品利润分析）、滑块配置、当前文档状态
 *
 * 依赖
 *   logic/domain      : 视图与销量落盘
 *   logic/donut-chart : 单品成本构成环形图绘制
 *   logic/logger      : 错误日志
 *   logic/share       : 分享内容构造（转发给朋友 / 朋友圈）
 *   types/enums       : 记账模式枚举（当前固定按单品模拟）
 */

const domain = require('../../logic/domain.js');
const { APP_CONFIG } = require('../../logic/config.js');
const { logger } = require('../../logic/logger.js');
const { num } = require('../../logic/calc.js');
const { SaleMode } = require('../../types/enums.js');
const cvpChart = require('../../logic/cvp-chart.js');
const { donutChart } = require('../../logic/donut-chart.js');
const { buildShareContent, buildTimelineContent } = require('../../logic/share.js');

const log = logger.child('page:sale');
const CHART_RETRY_COUNT = APP_CONFIG.analysis.chartRetryCount;
const CHART_RETRY_DELAY = APP_CONFIG.analysis.chartRetryDelay;

/** 本量利图样式配置（自全局配置派生，避免页面层硬编码） */
const CVP_STYLE = {
  revenueLineColor: APP_CONFIG.cvp.revenueLineColor,
  costLineColor: APP_CONFIG.cvp.costLineColor,
  axisColor: APP_CONFIG.cvp.axisColor,
  gridColor: APP_CONFIG.cvp.gridColor,
  currentLineColor: APP_CONFIG.cvp.currentLineColor,
  breakevenPointColor: APP_CONFIG.cvp.breakevenPointColor,
  subTextColor: APP_CONFIG.cvp.subTextColor,
  lineWidth: APP_CONFIG.cvp.lineWidth,
  axisLineWidth: APP_CONFIG.cvp.axisLineWidth,
  dashPattern: APP_CONFIG.cvp.dashPattern,
  padding: APP_CONFIG.cvp.padding,
  tickCount: APP_CONFIG.cvp.tickCount,
  pointRadius: APP_CONFIG.cvp.pointRadius,
  revenueAxisLabel: APP_CONFIG.cvp.revenueAxisLabel
};

/** 页面初始数据 */
function initialData() {
  return {
    /** 固定按单品模拟 */
    mode: SaleMode.Table,
    /** 保本线文案 */
    breakeven: '￥0.00',
    /** 每日固定成本文案 */
    dailyFixedText: '￥0.00',
    /** 营业额文案 */
    revenue: '￥0.00',
    /** 利润文案 */
    netProfit: '￥0.00',
    /** 利润配色 */
    netProfitClass: 'positive',
    /** 产品卡片行 */
    rows: [],
    /** 保留字段，兼容领域视图 */
    quickRevenue: '',
    /** 是否空数据 */
    showEmpty: true,
    /** 空状态文案 */
    emptyText: '',
    /** 总销量 */
    totalQty: 0,
    /** 总销量文案 */
    totalQtyText: '0',
    /** 销量滑块下限 */
    sliderMin: 0,
    /** 销量滑块上限 */
    sliderMax: 500,
    /** 销量滑块步长 */
    sliderStep: 5,
    /** 当前操作文档状态文案 */
    docStatusText: '',
    /** 是否已有已归档的当前文档 */
    hasActiveDoc: false,
    /** 当前文档名称 */
    docName: '',
    /** 文档菜单状态 */
    docMenu: {
      /** 是否展开 */
      open: false,
      /** 菜单图标 */
      icon: APP_CONFIG.document.menuIcon,
      /** 菜单标题 */
      title: APP_CONFIG.document.menuTitle,
      /** 新建 */
      newText: APP_CONFIG.document.menuNewText,
      /** 保存 */
      saveText: APP_CONFIG.document.menuSaveText,
      /** 另存为 */
      saveAsText: APP_CONFIG.document.menuSaveAsText,
      /** 重命名 */
      renameText: APP_CONFIG.document.menuRenameText
    }
  };
}

Page({
  data: initialData(),

  onLoad() {
    this.refresh();
  },

  onShow() {
    this.refresh();
  },

  onReady() {
    this.drawAllPies();
  },

  /** 转发给朋友：固定文案、无参数，落地页直达默认文档 */
  onShareAppMessage() {
    return buildShareContent();
  },

  /** 分享到朋友圈：微信不支持自定义 path，只固定标题 */
  onShareTimeline() {
    return buildTimelineContent();
  },

  onUnload() {
    // 使尚未执行的重试失效，避免页面销毁后继续查询画布
    this._pieGeneration = (this._pieGeneration || 0) + 1;
  },

  /** 读取最新模拟视图 */
  refresh() {
    try {
      const view = domain.getSaleView(SaleMode.Table, 0);
      this.applyView(view);
    } catch (e) {
      log.errorFrom(e, { module: 'sale.refresh' });
      wx.showToast({ title: '数据读取失败，请重试', icon: 'none' });
    }
  },

  /**
   * 把领域视图写入页面，并在渲染完成后重绘饼图。
   * 单品分析展开状态由页面维护，刷新时按产品 ID 保留。
   * @param {object} view domain.getSaleView 返回值
   */
  applyView(view) {
    const openIds = new Set(
      (this.data.rows || []).filter((row) => row.analysisOpen).map((row) => String(row.id))
    );
    const rows = (view.rows || []).map((row, index) =>
      Object.assign({}, row, {
        analysisOpen: openIds.has(String(row.id)),
        analysisCanvasId: `costPie-${index}`,
        cvpCanvasId: `cvp-${index}`
      })
    );

    this.setData(Object.assign({}, view, { rows }), () => {
      if (typeof wx.nextTick === 'function') {
        wx.nextTick(() => this.drawAllPies());
        return;
      }
      this.drawAllPies();
    });
  },

  /**
   * 展开 / 收起某个单品的利润分析，可同时展开多个
   * @param {object} e 点击事件，data-id 为产品 ID
   */
  toggleProductAnalysis(e) {
    const id = e.currentTarget.dataset.id;
    const rows = (this.data.rows || []).map((row) =>
      String(row.id) === String(id) ? Object.assign({}, row, { analysisOpen: !row.analysisOpen }) : row
    );
    this.setData({ rows }, () => {
      if (typeof wx.nextTick === 'function') {
        wx.nextTick(() => this.drawAllPies());
        return;
      }
      this.drawAllPies();
    });
  },

  /** 阻止卡片点击穿透（滑块 / 分析面板） */
  noop() {},

  /** 拖动中：只预览，不落盘 */
  onSalesChanging(e) {
    this.previewSales(e, true);
  },

  /** 松手：落盘并刷新 */
  onSalesChange(e) {
    this.previewSales(e, false);
  },

  /**
   * 处理销量滑块
   * @param {object} e         slider 事件
   * @param {boolean} isPreview 是否仅预览
   */
  previewSales(e, isPreview) {
    const { id, field } = e.currentTarget.dataset;
    const value = Number(e.detail.value);
    try {
      if (isPreview) {
        const view = domain.getSaleView(SaleMode.Table, 0, { id, field, value });
        this.applyView(view);
        return;
      }
      const patch = {};
      patch[field] = value;
      const view = domain.updateProductSales(id, patch, SaleMode.Table, 0);
      this.applyView(view);
    } catch (err) {
      log.errorFrom(err, { module: 'sale.previewSales', id, field, value, isPreview });
      wx.showToast({ title: '调整销量失败', icon: 'none' });
    }
  },

  /**
   * 绘制所有已展开单品的成本构成环形图与单品本量利图
   * 数据（名称 / 金额 / 百分比 / 颜色）全部来自 domain，本方法只做几何绘制。
   */
  drawAllPies() {
    // 每次全量重绘递增代次，使旧画布未完成的查询/重试自动失效
    const generation = (this._pieGeneration || 0) + 1;
    this._pieGeneration = generation;

    (this.data.rows || []).forEach((row, index) => {
      if (row.analysisOpen) {
        this.drawPie(row.analysisCanvasId || `costPie-${index}`, row.analysis, generation);
        this.drawCvpChart(row.cvpCanvasId || `cvp-${index}`, row.cvp, generation);
      }
    });
  },

  /**
   * 绘制指定的单品本量利图。
   * @param {string} canvasId   画布选择器 ID（不含 #）
   * @param {object} chart      本量利图视图
   * @param {number} generation 本次全量重绘的代次
   */
  drawCvpChart(canvasId, chart, generation) {
    if (!chart || !chart.visible) {
      return;
    }

    const drawAttempt = (attempt) => {
      if (generation !== undefined && this._pieGeneration !== generation) {
        return;
      }

      try {
        const query = wx.createSelectorQuery().in(this);
        query
          .select(`#${canvasId}`)
          .fields({ node: true, size: true })
          .exec((res) => {
            if (generation !== undefined && this._pieGeneration !== generation) {
              return;
            }

            try {
              const info = res && res[0];
              if (!info || !info.node || !info.width || !info.height) {
                if (attempt < CHART_RETRY_COUNT) {
                  setTimeout(() => drawAttempt(attempt + 1), CHART_RETRY_DELAY);
                  return;
                }
                log.warn('本量利图画布未就绪', {
                  module: 'sale.drawCvpChart',
                  canvasId,
                  attempt
                });
                return;
              }

              const canvas = info.node;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                log.warn('本量利图画布上下文不可用', { module: 'sale.drawCvpChart', canvasId });
                return;
              }

              const windowInfo =
                typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
              const dpr = (windowInfo && windowInfo.pixelRatio) || 1;
              canvas.width = info.width * dpr;
              canvas.height = info.height * dpr;
              ctx.scale(dpr, dpr);

              cvpChart.paintCvpChart(ctx, info.width, info.height, chart, CVP_STYLE);
            } catch (err) {
              log.errorFrom(err, { module: 'sale.drawCvpChart.exec', canvasId });
            }
          });
      } catch (e) {
        log.errorFrom(e, { module: 'sale.drawCvpChart', canvasId, attempt });
      }
    };

    drawAttempt(0);
  },

  /**
   * 绘制指定画布的成本构成环形图。
   * 画布刚由 wx:if 创建时节点可能尚未就绪，按配置重试，避免图表空白。
   * @param {string} canvasId   画布选择器 ID（不含 #）
   * @param {object} analysis   利润分析视图
   * @param {number} generation 本次全量重绘的代次
   */
  drawPie(canvasId, analysis, generation) {
    if (!analysis || !analysis.visible || !analysis.costItems || !analysis.costItems.length) {
      return;
    }

    const drawAttempt = (attempt) => {
      if (generation !== undefined && this._pieGeneration !== generation) {
        return;
      }

      try {
        const query = wx.createSelectorQuery().in(this);
        query
          .select(`#${canvasId}`)
          .fields({ node: true, size: true })
          .exec((res) => {
            if (generation !== undefined && this._pieGeneration !== generation) {
              return;
            }

            try {
              const info = res && res[0];
              if (!info || !info.node || !info.width || !info.height) {
                if (attempt < CHART_RETRY_COUNT) {
                  setTimeout(() => drawAttempt(attempt + 1), CHART_RETRY_DELAY);
                  return;
                }
                log.warn('成本饼图画布未就绪', {
                  module: 'sale.drawPie',
                  canvasId,
                  attempt,
                  visible: analysis.visible,
                  itemCount: analysis.costItems.length
                });
                return;
              }

              const canvas = info.node;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                log.warn('成本饼图画布上下文不可用', { module: 'sale.drawPie', canvasId });
                return;
              }

              const windowInfo =
                typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
              const dpr = (windowInfo && windowInfo.pixelRatio) || 1;
              canvas.width = info.width * dpr;
              canvas.height = info.height * dpr;
              ctx.scale(dpr, dpr);

              donutChart.paintDonut(ctx, info.width, info.height, {
                segments: analysis.costItems,
                centerLabel: analysis.centerLabel,
                centerValue: analysis.centerValue,
                centerLabelColor: analysis.centerLabelColor,
                centerValueColor: analysis.centerValueColor
              });
            } catch (err) {
              log.errorFrom(err, {
                module: 'sale.drawPie.exec',
                canvasId,
                itemCount: analysis.costItems.length
              });
            }
          });
      } catch (e) {
        log.errorFrom(e, { module: 'sale.drawPie', canvasId, attempt });
      }
    };

    drawAttempt(0);
  },

  /** 保存并归档今日模拟结果 */
  saveDailyRecord() {
    try {
      const result = domain.archiveDailyRecord(SaleMode.Table, 0);
      this.refresh();
      const docCfg = APP_CONFIG.document;
      wx.showToast({
        title: result.overwritten ? docCfg.savedToast : docCfg.archivedToast,
        icon: 'none',
        duration: 1800
      });
    } catch (e) {
      log.errorFrom(e, { module: 'sale.saveDailyRecord' });
      wx.showToast({ title: '归档失败，请重试', icon: 'none' });
    }
  },

  /**
   * 新建空白文档：清零当日销量，保留产品目录、配方、售价与固定成本。
   * 新文档尚未归档，保存归档时会按日期生成一条新记录。
   */
  createNewDocument() {
    try {
      const view = domain.createNewDocument();
      this.applyView(view);
      wx.showToast({ title: APP_CONFIG.document.createdToast, icon: 'none' });
    } catch (e) {
      log.errorFrom(e, { module: 'sale.createNewDocument' });
      wx.showToast({ title: '新建文档失败，请重试', icon: 'none' });
    }
  },

  // ---------- 文档菜单（右上角文档图标） ----------

  /** 展开 / 收起文档菜单 */
  toggleDocMenu() {
    this.setData({ 'docMenu.open': !this.data.docMenu.open });
  },

  /** 关闭文档菜单 */
  closeDocMenu() {
    if (!this.data.docMenu.open) return;
    this.setData({ 'docMenu.open': false });
  },

  /**
   * 文档菜单：新建
   * 新建会丢弃当前未保存的文档指针，行为与原「新建文档」按钮一致。
   */
  onDocMenuNew() {
    this.closeDocMenu();
    this.createNewDocument();
  },

  /**
   * 文档菜单：保存
   * 有当前归档文档时覆盖它，否则按日期新建一条归档。
   */
  onDocMenuSave() {
    this.closeDocMenu();
    this.saveDailyRecord();
  },

  /**
   * 文档菜单：另存为
   * 生成一条新的归档记录（不覆盖当前文档），并切换为当前操作文档。
   */
  onDocMenuSaveAs() {
    this.closeDocMenu();
    try {
      const view = domain.saveDocumentAs(this.data.mode, num(this.data.quickRevenue));
      this.applyView(view);
      wx.showToast({ title: APP_CONFIG.document.saveAsToast, icon: 'none' });
    } catch (e) {
      log.errorFrom(e, { module: 'sale.onDocMenuSaveAs' });
      wx.showToast({ title: '另存为失败，请重试', icon: 'none' });
    }
  },

  /**
   * 文档菜单：重命名
   * 弹窗输入新名称；已归档文档改名，未归档文档改名在保存归档时生效。
   */
  onDocMenuRename() {
    this.closeDocMenu();
    const current = this.data.docName || '';
    wx.showModal({
      title: APP_CONFIG.document.renameTitle,
      editable: true,
      placeholderText: APP_CONFIG.document.renamePlaceholder,
      content: current,
      confirmText: APP_CONFIG.document.renameConfirmText,
      cancelText: APP_CONFIG.document.renameCancelText,
      success: (res) => {
        if (!res.confirm) return;
        const input = res.content === undefined ? current : res.content;
        try {
          const view = domain.renameDocument(input);
          this.applyView(view);
          wx.showToast({ title: APP_CONFIG.document.renamedToast, icon: 'none' });
        } catch (e) {
          log.errorFrom(e, { module: 'sale.onDocMenuRename', input });
          wx.showToast({ title: APP_CONFIG.document.emptyNameToast, icon: 'none' });
        }
      },
      fail: (err) => {
        log.errorFrom(err, { module: 'sale.onDocMenuRename.modal' });
      }
    });
  },

  /** 跳转到产品目录 */
  goProducts() {
    wx.redirectTo({ url: APP_CONFIG.ui.productsPath });
  }
});
