// runtime/cloud.js - 分包云实例（独立实例，避免与其它分包争抢全局 wx.cloud）
// 云函数本次不改造不部署；初始化失败只记录日志并降级，不阻断页面加载
const config = require('../config.js')

let instance = null
let readyPromise = null

async function createInstance() {
  try {
    const cloud = new wx.cloud.Cloud({
      resourceAppid: config.CLOUD_RESOURCE_APPID,
      resourceEnv: config.CLOUD_ENV,
      traceUser: true
    })
    await cloud.init()
    instance = cloud
    return cloud
  } catch (e) {
    console.warn('[china-order] 云实例初始化失败，云功能不可用:', e)
    instance = null
    return null
  }
}

function init() {
  if (!readyPromise) readyPromise = createInstance()
  return readyPromise
}

function ready() {
  return init()
}

async function getDb() {
  const cloud = await init()
  if (!cloud) throw new Error('云服务未授权或不可用')
  return cloud.database()
}

async function callFunction(options) {
  const cloud = await init()
  if (!cloud) throw new Error('云服务未授权或不可用')
  return cloud.callFunction(options)
}

async function uploadFile(options) {
  const cloud = await init()
  if (!cloud) throw new Error('云服务未授权或不可用')
  return cloud.uploadFile(options)
}

module.exports = { init, ready, getDb, callFunction, uploadFile }
