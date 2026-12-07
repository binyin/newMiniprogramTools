/**
 * 文档选择页（启动时打开）
 *
 * 核心职责
 *   展示全部归档文档，供用户选择「载入某个文档继续编辑」或「新建空白文档」。
 *   本文件不含任何成本或利润计算，所有数据由 logic/domain 提供。
 *
 * 输入
 *   domain.getDocumentPickerView() 返回的文档列表视图
 *   页面事件：载入某条文档（loadDocument）、新建空白文档（createDocument）
 *
 * 输出
 *   页面 data：picker（标题/副标题/文档列表/空状态文案/按钮文案）
 *   用户选择后通过 wx.redirectTo 跳转到盈利模拟页
 *
 * 依赖
 *   logic/domain : 文档列表视图与文档操作
 *   logic/config : 全局配置（文案、目标页面路径）
 *   logic/errors : 错误码
 *   logic/logger : 错误日志
 *   logic/share  : 分享内容构造（转发给朋友 / 朋友圈）
 */

const domain = require('../../logic/domain.js');
const { APP_CONFIG } = require('../../logic/config.js');
const { ErrorCode } = require('../../logic/errors.js');
const { logger } = require('../../logic/logger.js');
const { buildShareContent, buildTimelineContent } = require('../../logic/share.js');

const log = logger.child('page:documents');

/** 页面初始数据 */
function initialData() {
  return {
    /** 文档选择视图 */
    picker: {
      title: '',
      subtitle: '',
      documents: [],
      emptyText: '',
      createText: '',
      loadText: ''
    },
    /** 文档列表是否为空 */
    showEmpty: true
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

  /** 转发给朋友：固定文案、无参数，落地页直达默认文档 */
  onShareAppMessage() {
    return buildShareContent();
  },

  /** 分享到朋友圈：微信不支持自定义 path，只固定标题 */
  onShareTimeline() {
    return buildTimelineContent();
  },

  /** 读取最新文档列表 */
  refresh() {
    try {
      const picker = domain.getDocumentPickerView();
      this.setData({
        picker,
        showEmpty: !picker.documents || picker.documents.length === 0
      });
    } catch (e) {
      log.errorFrom(e, { module: 'documents.refresh' });
      wx.showToast({ title: '文档列表读取失败，请重试', icon: 'none' });
    }
  },

  /**
   * 载入某个归档文档作为当前操作文档，并跳转到盈利模拟页。
   * @param {object} e 点击事件，data-id 为归档记录 ID
   */
  loadDocument(e) {
    const dataset = e && e.currentTarget ? e.currentTarget.dataset : null;
    const id = dataset ? dataset.id : '';
    if (id === undefined || id === null || id === '') {
      log.warn('文档条目缺少记录 ID', { module: 'documents.loadDocument' });
      return;
    }
    try {
      const result = domain.loadHistorySimulation(id);
      const title = APP_CONFIG.document.loadedTemplate.replace('{date}', result.date || '');
      wx.showToast({ title, icon: 'success' });
      wx.redirectTo({ url: APP_CONFIG.ui.salePath });
    } catch (err) {
      log.errorFrom(err, { module: 'documents.loadDocument', id });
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
   * 新建空白文档：只清零当日销量，保留产品目录与固定成本，并跳转到盈利模拟页。
   */
  createDocument() {
    try {
      domain.createNewDocument();
      wx.showToast({ title: APP_CONFIG.document.createdToast, icon: 'success' });
      wx.redirectTo({ url: APP_CONFIG.ui.salePath });
    } catch (err) {
      log.errorFrom(err, { module: 'documents.createDocument' });
      wx.showToast({ title: '新建文档失败，请重试', icon: 'none' });
    }
  }
});
