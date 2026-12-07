// runtime/store.js - 分包运行时状态（替代独立小程序的 App 全局状态）
const config = require('../config.js')
const { callFunction } = require('./cloud.js')

const state = {
  adminInfo: null,
  openid: null,
  ADMIN_OPENID: config.ADMIN_OPENID
}

let readyPromise = null

function setAdminInfo(info) {
  state.adminInfo = info
}

function fetchOpenId() {
  return Promise.resolve()
    .then(() => callFunction({ name: 'getOpenId' }))
    .then(res => {
      state.openid = res.result.openid
      return state.openid
    })
    .catch(err => {
      console.warn('[china-order] getOpenId 失败:', err)
      return null
    })
}

function init() {
  if (!readyPromise) readyPromise = fetchOpenId()
  return readyPromise
}

function ready() {
  return init()
}

module.exports = {
  init,
  ready,
  setAdminInfo,
  get adminInfo() {
    return state.adminInfo
  },
  get openid() {
    return state.openid
  },
  ADMIN_OPENID: state.ADMIN_OPENID
}
