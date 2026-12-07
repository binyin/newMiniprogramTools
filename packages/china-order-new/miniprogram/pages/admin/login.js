// pages/admin/login.js
const store = require('../../runtime/store.js')
const cloud = require('../../runtime/cloud.js')

Page({
  data: {
    username: '',
    password: '',
    loading: false,
    showPassword: false,
    isDeveloper: false,
    autoLoginAttempted: false
  },

  onLoad() {
    store.init()
    if (store.adminInfo) {
      this.goHome()
      return
    }
    this.tryAutoLogin()
  },

  tryAutoLogin() {
    if (this.data.autoLoginAttempted) return
    this.setData({ autoLoginAttempted: true })
    const ADMIN_OPENID = store.ADMIN_OPENID
    if (!ADMIN_OPENID) return

    const start = Date.now()
    const check = () => {
      const openid = store.openid
      if (openid) {
        if (openid === ADMIN_OPENID) {
          this.autoLogin()
        }
        return
      }
      if (Date.now() - start > 3000) {
        console.warn('[admin login] openid 等待超时')
        return
      }
      setTimeout(check, 100)
    }
    check()
  },

  autoLogin() {
    wx.showToast({ title: '识别为店长，自动登录', icon: 'none' })
    this.setData({ loading: true, isDeveloper: true })
    cloud.callFunction({
      name: 'adminLogin',
      data: { byOpenid: true }
    }).then(res => {
      this.setData({ loading: false })
      const result = res.result
      if (result.success) {
        store.setAdminInfo(result.data)
        wx.showToast({ title: `欢迎，${result.data.nickname}`, icon: 'success' })
        this.goHome()
      } else {
        this.setData({ isDeveloper: false })
        wx.showToast({ title: result.message || '自动登录失败，请手动登录', icon: 'none' })
      }
    }).catch(() => {
      this.setData({ loading: false, isDeveloper: false })
      wx.showToast({ title: '网络错误', icon: 'error' })
    })
  },

  onUsernameInput(e) {
    this.setData({ username: e.detail.value })
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value })
  },

  togglePassword() {
    this.setData({ showPassword: !this.data.showPassword })
  },

  doLogin() {
    if (this.data.isDeveloper) return
    const { username, password } = this.data
    if (!username || !password) {
      wx.showToast({ title: '请填写账号和密码', icon: 'none' })
      return
    }
    this.setData({ loading: true })
    cloud.callFunction({
      name: 'adminLogin',
      data: { username, password }
    }).then(res => {
      this.setData({ loading: false })
      const result = res.result
      if (result.success) {
        store.setAdminInfo(result.data)
        wx.showToast({ title: `欢迎，${result.data.nickname}`, icon: 'success' })
        this.goHome()
      } else {
        wx.showToast({ title: result.message || '登录失败', icon: 'error' })
      }
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '网络错误', icon: 'error' })
    })
  },

  goHome() {
    wx.redirectTo({ url: '/packages/china-order-new/miniprogram/pages/admin/orders' })
  }
})