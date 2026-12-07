const log = require('./core/log')

App({
  onLaunch() {
    log.info('app.launch')
  },

  onError(error) {
    log.error('app.error', { error: String(error) })
  },

  onUnhandledRejection(res) {
    log.error('app.unhandledRejection', { reason: String(res && res.reason) })
  }
})
