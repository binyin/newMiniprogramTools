const { APP_CONFIG } = require('../../logic/config.js')
const { logger } = require('../../logic/logger.js')

const log = logger.child('tool-tabs')
const ROUTES = {
  sale: APP_CONFIG.ui.salePath,
  products: APP_CONFIG.ui.productsPath,
  profit: APP_CONFIG.ui.profitPath
}

Component({
  properties: {
    current: { type: String, value: 'sale' }
  },

  data: {
    tabs: [
      { key: 'sale', label: '盈利模拟' },
      { key: 'products', label: '产品目录' },
      { key: 'profit', label: '店面利润' }
    ]
  },

  methods: {
    onSwitch(e) {
      const key = e.currentTarget.dataset.key
      if (!key || key === this.data.current) return
      const url = ROUTES[key]
      if (!url) {
        log.warn('工具页路径未配置', { key })
        return
      }
      wx.redirectTo({
        url,
        fail: (err) => log.errorFrom(err, { module: 'tool-tabs.onSwitch', key, url })
      })
      log.info('切换工具页', { from: this.data.current, to: key })
    }
  }
})
