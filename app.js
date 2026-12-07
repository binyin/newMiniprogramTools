const log = require('./core/log')
const tools = require('./config/tools')

// 分包页面失效时的兜底：命中工具分包回到该工具入口，否则回首页
function resolveFallback(path) {
  const matched = tools.find(tool => path && path.indexOf(`/packages/${tool.id}/`) === 0)
  return matched ? matched.page : '/pages/index/index'
}

App({
  onLaunch() {
    log.info('app.launch')
  },

  onPageNotFound(res) {
    const path = res && res.path
    log.warn('app.pageNotFound', { path })
    wx.reLaunch({ url: resolveFallback(path) })
  },

  onError(error) {
    log.error('app.error', { error: String(error) })
  },

  onUnhandledRejection(res) {
    log.error('app.unhandledRejection', { reason: String(res && res.reason) })
  }
})
