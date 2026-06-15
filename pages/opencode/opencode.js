const HOST = 'http://100.73.65.92:4096'
const STORAGE_KEY = 'opencode_auth'

Page({
  data: {
    showWeb: false,
    webUrl: '',
    host: HOST,
    username: '',
    password: ''
  },

  onLoad() {
    const auth = wx.getStorageSync(STORAGE_KEY)
    if (auth && auth.username && auth.password) {
      this.launchWeb(auth.username, auth.password)
    }
  },

  onUsernameInput(e) {
    this.setData({ username: e.detail.value })
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value })
  },

  onLogin() {
    const { username, password } = this.data
    if (!username || !password) {
      wx.showToast({ title: '请输入用户名和密码', icon: 'none' })
      return
    }
    wx.setStorageSync(STORAGE_KEY, { username, password })
    this.launchWeb(username, password)
  },

  launchWeb(username, password) {
    this.setData({
      showWeb: true,
      webUrl: `${HOST}?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`
    })
  },

  onLogout() {
    wx.removeStorageSync(STORAGE_KEY)
    this.setData({ showWeb: false, username: '', password: '' })
  }
})
