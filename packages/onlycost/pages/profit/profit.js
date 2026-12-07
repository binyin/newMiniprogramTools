/**
 * 店面财务大盘页
 *
 * 职责
 *   渲染利润分布、整店成本分布、本量利图与历史账本，
 *   把用户交互转交 logic/domain 处理。本文件不含任何成本或利润计算。
 *
 * 输入
 *   domain.getProfitView 返回的利润页视图数据（利润分布 / 成本分布 / 本量利）
 *
 * 输出
 *   页面 data：利润分布、成本分布、本量利图、历史账本；
 *   历史条目支持一键加载为当前模拟数据
 *
 * 依赖
 *   logic/domain      : 领域服务层，取数与业务操作
 *   logic/donut-chart : 利润分布 / 成本分布环形图绘制
 *   logic/config      : 全局配置（图表重试参数 / 历史文案）
 *   logic/errors      : 错误码（区分旧记录无快照）
 *   logic/logger      : 错误日志
 *   logic/share       : 分享内容构造（转发给朋友 / 朋友圈）
 *
 * 文档模型
 *   历史账本条目即归档文档：点击「载入」把该文档设为当前操作文档；
 *   长按条目可删除该归档文档（删除当前文档时当前文档状态转为新建）。
 */

const domain = require('../../logic/domain.js');
const { APP_CONFIG } = require('../../logic/config.js');
const { ErrorCode } = require('../../logic/errors.js');
const { logger } = require('../../logic/logger.js');
const cvpChart = require('../../logic/cvp-chart.js');
const { donutChart } = require('../../logic/donut-chart.js');
const { buildShareContent, buildTimelineContent } = require('../../logic/share.js');

const log = logger.child('page:profit');
const CHART_RETRY_COUNT = APP_CONFIG.analysis.chartRetryCount;
const CHART_RETRY_DELAY = APP_CONFIG.analysis.chartRetryDelay;

/** 利润分布画布 ID */
const DISTRIBUTION_CANVAS_ID = 'profitPie-main';
/** 整店成本分布画布 ID */
const COST_CANVAS_ID = 'profitCost-main';
/** 整店本量利图画布 ID */
const CVP_CANVAS_ID = 'profitCvp-main';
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
    /** 历史账本 */
    history: [],
    /** 历史账本是否为空 */
    historyEmpty: true,
    /** 是否显示历史账本明细弹窗 */
    showHistoryDetail: false,
    /** 历史账本明细视图（点击某条历史后由 domain 生成） */
    historyDetail: null,
    /** 长按删除提示文案 */
    longPressHint: APP_CONFIG.document.longPressHint,
    /** 整店毛利率 / 净利率 */
    margins: {
      grossLabel: '',
      grossText: '',
      grossClass: 'positive',
      netLabel: '',
      netText: '',
      netClass: 'positive'
    },
    /** 利润分布画布 ID */
    distributionCanvasId: DISTRIBUTION_CANVAS_ID,
    /** 各产品利润分布 */
    distribution: {
      visible: false,
      title: '',
      sectionTitle: '',
      emptyText: '',
      emptyActionText: '',
      emptyActionUrl: '',
      slices: [],
      totalProfitText: '￥0.00',
      centerLabel: '',
      centerValue: '',
      centerLabelColor: '',
      centerValueColor: '',
      lossTitle: '',
      losses: [],
      lossEmpty: true,
      lossEmptyText: '',
      note: ''
    },
    /** 整店成本分布画布 ID */
    analysisCanvasId: COST_CANVAS_ID,
    /** 整店成本分布 */
    analysis: {
      visible: false,
      title: '',
      emptyText: '',
      margins: {
        grossLabel: '',
        grossText: '',
        grossClass: 'positive',
        netLabel: '',
        netText: '',
        netClass: 'positive'
      },
      netProfitLabel: '',
      netProfitText: '',
      revenueLabel: '',
      revenueText: '',
      costTitle: '',
      totalCostText: '',
      costItems: [],
      centerLabel: '',
      centerValue: '',
      centerLabelColor: '',
      centerValueColor: '',
      note: ''
    },
    /** 整店本量利图画布 ID */
    cvpCanvasId: CVP_CANVAS_ID,
    /** 整店本量利图 */
    cvp: {
      visible: false,
      title: '',
      sectionTitle: '',
      emptyText: '',
      emptyActionText: '',
      emptyActionUrl: '',
      legends: [],
      metrics: [],
      hasBreakeven: false,
      breakevenQtyText: '',
      breakevenRevenueText: '',
      breakevenPointText: '',
      noBreakevenText: '',
      currentQtyText: '',
      maxQty: 0,
      maxAmount: 0,
      unitPrice: 0,
      unitVariableCost: 0,
      dailyFixedCost: 0,
      currentQty: 0,
      currentRevenue: 0,
      currentProfit: 0,
      breakevenQty: 0,
      breakevenRevenue: 0,
      note: ''
    }
  };
}

Page({
  data: initialData(),

  onLoad() {
    this.setData(initialData());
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

  onReady() {
    this.drawDistributionPie();
    this.drawCostPie();
    this.drawCvpChart();
  },

  onUnload() {
    // 使尚未执行的重试失效，避免页面销毁后继续查询画布
    this._pieGeneration = (this._pieGeneration || 0) + 1;
    this._costGeneration = (this._costGeneration || 0) + 1;
    this._cvpGeneration = (this._cvpGeneration || 0) + 1;
  },

  /** 读取最新视图数据 */
  refresh() {
    try {
      const view = domain.getProfitView();
      this.setData(view, () => this.redrawAfterRender());
    } catch (e) {
      log.errorFrom(e, { module: 'profit.refresh' });
      wx.showToast({ title: '数据读取失败，请重试', icon: 'none' });
    }
  },

  /**
   * 渲染完成后重绘利润分布、成本分布与本量利图。
   * 画布刚由 wx:if 创建时节点可能尚未就绪，交由各自的绘制方法内部重试。
   */
  redrawAfterRender() {
    const redraw = () => {
      this.drawDistributionPie();
      this.drawCostPie();
      this.drawCvpChart();
    };
    if (typeof wx.nextTick === 'function') {
      wx.nextTick(redraw);
      return;
    }
    redraw();
  },

  // ---------- 历史账本 ----------

  /**
   * 把某条历史快照加载为当前模拟数据，并跳转到盈利模拟页。
   * 快照会完整恢复产品售价/配方、固定开支与营业参数；旧记录没有快照时提示无法加载。
   */
  loadHistorySimulation(e) {
    const dataset = e && e.currentTarget ? e.currentTarget.dataset : null;
    const id = dataset ? dataset.id : '';
    if (id === undefined || id === null || id === '') {
      log.warn('历史账本条目缺少记录 ID', { module: 'profit.loadHistorySimulation' });
      return;
    }
    try {
      const result = domain.loadHistorySimulation(id);
      const title = APP_CONFIG.history.loadSuccessTemplate.replace('{date}', result.date || '');
      wx.showToast({ title, icon: 'success' });
      wx.redirectTo({ url: APP_CONFIG.ui.salePath });
    } catch (err) {
      log.errorFrom(err, { module: 'profit.loadHistorySimulation', id });
      const noSnapshot = err && err.code === ErrorCode.ValidationFailed;
      wx.showToast({
        title: noSnapshot
          ? APP_CONFIG.history.loadNoSnapshotToast
          : APP_CONFIG.history.simulationLoadErrorToast,
        icon: 'none'
      });
    }
  },

  /**
   * 打开某条历史账本的明细弹窗。
   * 明细由 domain 按归档快照还原；旧记录没有快照时降级为仅汇总。
   */
  openHistoryDetail(e) {
    const dataset = e && e.currentTarget ? e.currentTarget.dataset : null;
    const id = dataset ? dataset.id : '';
    if (id === undefined || id === null || id === '') {
      log.warn('历史账本条目缺少记录 ID', { module: 'profit.openHistoryDetail' });
      return;
    }
    try {
      const detail = domain.getHistoryDetail(id);
      this.setData({ showHistoryDetail: true, historyDetail: detail });
    } catch (err) {
      log.errorFrom(err, { module: 'profit.openHistoryDetail', id });
      wx.showToast({ title: APP_CONFIG.history.loadErrorToast, icon: 'none' });
    }
  },

  /** 关闭历史账本明细弹窗 */
  closeHistoryDetail() {
    this.setData({ showHistoryDetail: false });
  },

  /**
   * 长按历史账本条目：确认后删除该归档文档。
   * 删除的是当前操作文档时，文档状态转为「新建（未归档）」。
   * @param {object} e 长按事件，data-id 为归档记录 ID
   */
  deleteHistoryRecord(e) {
    const dataset = e && e.currentTarget ? e.currentTarget.dataset : null;
    const id = dataset ? dataset.id : '';
    if (id === undefined || id === null || id === '') {
      log.warn('历史账本条目缺少记录 ID', { module: 'profit.deleteHistoryRecord' });
      return;
    }
    const docCfg = APP_CONFIG.document;
    const record = (this.data.history || []).find((item) => String(item.id) === String(id));
    const date = record ? record.date : '';
    wx.showModal({
      title: docCfg.deleteTitle,
      content: docCfg.deleteContentTemplate.replace('{date}', date),
      confirmText: docCfg.deleteTitle,
      confirmColor: '#DC2626',
      success: (res) => {
        if (!res || !res.confirm) return;
        try {
          domain.removeHistoryRecord(id);
          this.refresh();
          wx.showToast({ title: docCfg.deletedToast, icon: 'success' });
        } catch (err) {
          log.errorFrom(err, { module: 'profit.deleteHistoryRecord', id });
          wx.showToast({ title: docCfg.deleteFailedToast, icon: 'none' });
        }
      }
    });
  },

  /** 阻止弹窗内容区点击冒泡到遮罩 */
  noop() {},

  // ---------- 利润分布饼图 ----------

  /**
   * 跳转到「盈利模拟」录入销量。
   * 利润分布与本量利图都按各产品当前销量计算，没有销量时无法出图。
   * 跳转路径优先取事件携带的配置，其次回退到利润分布的配置。
   * @param {object} e 事件对象，dataset.url 为目标页面路径
   */
  goRecordSales(e) {
    const datasetUrl = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.url : '';
    const distribution = this.data.distribution;
    const url = datasetUrl || (distribution && distribution.emptyActionUrl) || '';
    if (!url) {
      log.warn('利润分布未配置跳转路径', { module: 'profit.goRecordSales' });
      return;
    }
    try {
      wx.redirectTo({ url });
    } catch (err) {
      log.errorFrom(err, { module: 'profit.goRecordSales', url });
      wx.showToast({ title: '跳转失败，请手动切换到盈利模拟', icon: 'none' });
    }
  },

  /**
   * 绘制各产品利润分布环形图。
   * 数据（名称 / 金额 / 百分比 / 颜色）全部来自 domain，本方法只做几何绘制。
   */
  drawDistributionPie() {
    const distribution = this.data.distribution;
    this.drawDonut(
      this.data.distributionCanvasId || DISTRIBUTION_CANVAS_ID,
      distribution && distribution.visible,
      distribution && distribution.slices,
      distribution,
      '_pieGeneration',
      'profit.drawDistributionPie'
    );
  },

  /**
   * 绘制整店成本分布环形图。
   * 数据（成本项 / 金额 / 百分比 / 颜色）全部来自 domain，本方法只做几何绘制。
   */
  drawCostPie() {
    const analysis = this.data.analysis;
    this.drawDonut(
      this.data.analysisCanvasId || COST_CANVAS_ID,
      analysis && analysis.visible,
      analysis && analysis.costItems,
      analysis,
      '_costGeneration',
      'profit.drawCostPie'
    );
  },

  /**
   * 通用环形图绘制：查询画布、按 dpr 缩放，再交给 logic/donut-chart 绘制。
   * 画布刚由 wx:if 创建时节点可能尚未就绪，按配置重试。
   * @param {string}  canvasId      画布选择器 ID（不含 #）
   * @param {boolean} visible       视图是否可见
   * @param {Array}   segments      扇区列表
   * @param {object}  data          中心文案与颜色
   * @param {string}  generationKey 重绘代次字段名
   * @param {string}  moduleName    日志模块名
   */
  drawDonut(canvasId, visible, segments, data, generationKey, moduleName) {
    const generation = (this[generationKey] || 0) + 1;
    this[generationKey] = generation;

    if (!visible || !data || !segments || !segments.length) {
      return;
    }
    const segmentCount = segments.length;

    const drawAttempt = (attempt) => {
      if (this[generationKey] !== generation) {
        return;
      }

      try {
        const query = wx.createSelectorQuery().in(this);
        query
          .select(`#${canvasId}`)
          .fields({ node: true, size: true })
          .exec((res) => {
            if (this[generationKey] !== generation) {
              return;
            }

            try {
              const info = res && res[0];
              if (!info || !info.node || !info.width || !info.height) {
                if (attempt < CHART_RETRY_COUNT) {
                  setTimeout(() => drawAttempt(attempt + 1), CHART_RETRY_DELAY);
                  return;
                }
                log.warn('环形图画布未就绪', { module: moduleName, canvasId, attempt, segmentCount });
                return;
              }

              const canvas = info.node;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                log.warn('环形图画布上下文不可用', { module: moduleName, canvasId });
                return;
              }

              const windowInfo =
                typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
              const dpr = (windowInfo && windowInfo.pixelRatio) || 1;
              canvas.width = info.width * dpr;
              canvas.height = info.height * dpr;
              ctx.scale(dpr, dpr);

              donutChart.paintDonut(ctx, info.width, info.height, {
                segments,
                centerLabel: data.centerLabel,
                centerValue: data.centerValue,
                centerLabelColor: data.centerLabelColor,
                centerValueColor: data.centerValueColor
              });
            } catch (err) {
              log.errorFrom(err, { module: `${moduleName}.exec`, canvasId, segmentCount });
            }
          });
      } catch (e) {
        log.errorFrom(e, { module: moduleName, canvasId, attempt });
      }
    };

    drawAttempt(0);
  },

  // ---------- 本量利图 ----------

  /**
   * 绘制整店本量利图。
   * 所有数值来自 domain 层视图，本方法只做画布查询与几何绘制。
   */
  drawCvpChart() {
    const generation = (this._cvpGeneration || 0) + 1;
    this._cvpGeneration = generation;

    const chart = this.data.cvp;
    if (!chart || !chart.visible) {
      return;
    }

    const canvasId = this.data.cvpCanvasId || CVP_CANVAS_ID;

    const drawAttempt = (attempt) => {
      if (this._cvpGeneration !== generation) {
        return;
      }

      try {
        const query = wx.createSelectorQuery().in(this);
        query
          .select(`#${canvasId}`)
          .fields({ node: true, size: true })
          .exec((res) => {
            if (this._cvpGeneration !== generation) {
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
                  module: 'profit.drawCvpChart',
                  canvasId,
                  attempt
                });
                return;
              }

              const canvas = info.node;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                log.warn('本量利图画布上下文不可用', { module: 'profit.drawCvpChart', canvasId });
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
              log.errorFrom(err, { module: 'profit.drawCvpChart.exec', canvasId });
            }
          });
      } catch (e) {
        log.errorFrom(e, { module: 'profit.drawCvpChart', canvasId, attempt });
      }
    };

    drawAttempt(0);
  }
});
