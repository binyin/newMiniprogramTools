const store = require('../../runtime/store.js')
const cloud = require('../../runtime/cloud.js')
const CACHE_TTL = 5 * 60 * 1000
const CACHE_KEY = (id) => `productDetail:${id}`

Page({
  data: {
    product: null,
    loading: true,
    error: ''
  },

  onLoad(options) {
    store.init()
    const id = options && options.id
    if (!id) {
      this.setData({ loading: false, error: '参数错误' })
      return
    }
    this._id = id
    this._loadProduct(id)
  },

  _loadProduct(id) {
    const cached = this._readCache(id)
    if (cached) {
      this.setData({ product: cached, loading: false, hasAnyDesc: this._hasAnyDesc(cached.description) })
      return
    }
    this.setData({ loading: true, error: '' })
    cloud.callFunction({
      name: 'getProductDetail',
      data: { productId: id }
    }).then(res => {
      if (res.result && res.result.success) {
        const data = res.result.data
        this._writeCache(id, data)
        this.setData({ product: data, loading: false, hasAnyDesc: this._hasAnyDesc(data.description) })
      } else {
        this.setData({ loading: false, error: (res.result && res.result.message) || '商品不存在' })
      }
    }).catch(err => {
      this.setData({ loading: false, error: err.message || '网络错误' })
    })
  },

  _readCache(id) {
    try {
      const raw = wx.getStorageSync(CACHE_KEY(id))
      if (!raw || !raw.data || !raw.ts) return null
      if (Date.now() - raw.ts > CACHE_TTL) return null
      return raw.data
    } catch (e) {
      return null
    }
  },

  _writeCache(id, data) {
    try {
      wx.setStorageSync(CACHE_KEY(id), { data, ts: Date.now() })
    } catch (e) {}
  },

  _hasAnyDesc(d) {
    if (!d) return false
    return !!(d.intro || d.taste || d.ingredients || d.calorie || d.method || d.shelfLife)
  },

  onImageError(e) {
  },

  goBack() {
    wx.navigateBack({ delta: 1 })
  }
})
