const tools = require('../../config/tools')
const recent = require('../../core/recent')
const log = require('../../core/log')

function twoDigits(value) {
  return value < 10 ? `0${value}` : String(value)
}

function withNumber(list) {
  return list.map((tool, index) => Object.assign({}, tool, {
    no: twoDigits(index + 1)
  }))
}

Page({
  data: {
    tools: withNumber(tools),
    recentTools: [],
    hasRecent: false,
    nodeCount: twoDigits(tools.length)
  },

  onLoad() {
    log.info('home.load', { toolCount: tools.length })
  },

  onShow() {
    this.refreshRecent()
  },

  refreshRecent() {
    const list = recent.list()
    this.setData({ recentTools: list, hasRecent: list.length > 0 })
  },

  onToolTap(e) {
    const { id } = e.currentTarget.dataset
    const tool = tools.find((item) => item.id === id)
    if (!tool) {
      log.warn('home.tap.unknown', { id })
      return
    }
    this.openTool(tool)
  },

  openTool(tool) {
    const startedAt = Date.now()
    wx.navigateTo({
      url: tool.page,
      success: () => {
        recent.touch(tool.id)
        log.info('home.open', { id: tool.id, cost: Date.now() - startedAt })
      },
      fail: (err) => {
        log.error('home.open.fail', {
          id: tool.id,
          page: tool.page,
          error: err && err.errMsg
        })
        wx.showToast({ title: '工具加载失败', icon: 'none' })
      }
    })
  }
})
