const { createStore } = require('../../core/storage')
const { createToolSession } = require('../../core/tool-session')
const log = require('../../core/log')

const HOST = 'http://100.73.65.92:4096'
const LEGACY_KEY = 'opencode_auth'
const store = createStore('tool:opencode')

function getStoredAuth() {
  const auth = store.get('auth', null)
  if (auth) return auth
  try {
    const legacy = wx.getStorageSync(LEGACY_KEY)
    if (legacy && legacy.username && legacy.password) {
      store.set('auth', legacy)
      wx.removeStorageSync(LEGACY_KEY)
      log.info('opencode.auth.migrate')
      return legacy
    }
  } catch (err) {
    log.warn('opencode.auth.migrate.fail', { error: String(err) })
  }
  return null
}

function storeAuth(username, password) {
  store.set('auth', { username, password })
}

function removeAuth() {
  store.remove('auth')
}

function buildWebUrl(username, password) {
  const encodedUsername = encodeURIComponent(username)
  const encodedPassword = encodeURIComponent(password)
  return HOST.replace('://', `://${encodedUsername}:${encodedPassword}@`)
}

Page({
  data: {
    showWeb: false,
    webUrl: '',
    host: HOST,
    username: '',
    password: ''
  },

  onLoad() {
    this.session = createToolSession('opencode')
    this.loadStoredAuth()
  },

  onUnload() {
    if (this.session) this.session.dispose()
  },

  loadStoredAuth() {
    const auth = getStoredAuth()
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
    storeAuth(username, password)
    this.launchWeb(username, password)
  },

  launchWeb(username, password) {
    const webUrl = buildWebUrl(username, password)
    this.setData({ showWeb: true, webUrl })
  },

  onLogout() {
    removeAuth()
    this.setData({ showWeb: false, username: '', password: '' })
  }
})
