// utils/db.js - 数据库操作封装
// 数据库实例由 runtime/cloud.js 懒初始化，避免模块加载即访问云环境
const { getDb, callFunction } = require('../runtime/cloud.js')

function getTodayBJDateStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getDateStr(date) {
  const d = date ? new Date(date) : new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getBJDateStr(date) {
  const d = date ? new Date(date) : new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function getMenuByDate(date) {
  const targetDate = date || getTodayBJDateStr()
  const db = await getDb()
  const res = await db.collection('active_menu')
    .where({ date: targetDate })
    .orderBy('publish_time', 'desc')
    .limit(1)
    .get()
  if (res.data.length === 0) {
    return { data: [] }
  }
  return buildMenuList(res.data[0], db)
}

async function buildMenuList(menu, db) {
  const productIds = menu.items || []
  const productMap = {}
  if (productIds.length > 0) {
    const batchTimes = Math.ceil(productIds.length / 20)
    const tasks = []
    for (let i = 0; i < batchTimes; i++) {
      const ids = productIds.slice(i * 20, (i + 1) * 20)
      tasks.push(db.collection('products').where({ _id: db.command.in(ids) }).get())
    }
    const results = await Promise.all(tasks)
    results.forEach(r => {
      r.data.forEach(p => {
        productMap[p._id] = { name: p.name, price: p.price, unit: p.unit, image_url: p.image_url }
      })
    })
  }
  const list = (menu.items || []).map(pid => ({
    _id: pid,
    product_id: pid,
    stock: 50,
    ...productMap[pid],
    qty: 0
  }))
  return { data: list, menuInfo: { date: menu.date, publish_time: menu.publish_time } }
}

async function getAllProducts() {
  const db = await getDb()
  const countRes = await db.collection('products').count()
  const total = countRes.total
  if (total === 0) return { data: [] }
  const batchTimes = Math.ceil(total / 20)
  const tasks = []
  for (let i = 0; i < batchTimes; i++) {
    tasks.push(db.collection('products').orderBy('name', 'asc').skip(i * 20).limit(20).get())
  }
  const results = await Promise.all(tasks)
  return { data: results.reduce((acc, res) => acc.concat(res.data), []) }
}

async function addProduct(data) {
  const db = await getDb()
  return db.collection('products').add({ data })
}

async function updateProduct(id, data) {
  const db = await getDb()
  return db.collection('products').doc(id).update({ data })
}

async function deleteProduct(id) {
  const db = await getDb()
  return db.collection('products').doc(id).remove()
}

function getUserTodayOrder(date) {
  const targetDate = date || getTodayBJDateStr()
  return callFunction({
    name: 'getUserTodayOrder',
    data: { date: targetDate }
  }).then(res => {
    if (res.result && res.result.success) {
      return { data: res.result.data || [] }
    }
    return { data: [] }
  })
}

function getUserOrderHistory(days = 90) {
  return callFunction({
    name: 'getUserOrderHistory',
    data: { days: days }
  }).then(res => {
    if (res.result && res.result.success) {
      return { data: res.result.data || [] }
    }
    return { data: [] }
  })
}

function getAdminTodayOrders(date) {
  const targetDate = date || getTodayBJDateStr()
  return callFunction({
    name: 'getAdminTodayOrders',
    data: { date: targetDate }
  }).then(res => {
    if (res.result && res.result.success) {
      return { data: res.result.data || [] }
    }
    return { data: [] }
  })
}

function getAdminOrderHistory(days = 30, startDate, endDate, customerId) {
  return callFunction({
    name: 'getAdminOrderHistory',
    data: { days: days, startDate: startDate, endDate: endDate, customerId: customerId }
  }).then(res => {
    if (res.result && res.result.success) {
      return { data: res.result.data || [] }
    }
    return { data: [] }
  })
}

async function updateOrderStatus(id, status) {
  const db = await getDb()
  return db.collection('orders').doc(id).update({ data: { status } })
}

async function cancelOrder(id) {
  const db = await getDb()
  return db.collection('orders').doc(id).update({ data: { status: 'cancelled' } })
}

async function deleteOrder(orderId) {
  const db = await getDb()
  return db.collection('orders').doc(orderId).remove()
}

function getOrdersByDate(date) {
  return callFunction({
    name: 'getAdminTodayOrders',
    data: { date: date }
  }).then(res => {
    if (res.result && res.result.success) {
      return { data: res.result.data || [] }
    }
    return { data: [] }
  }).catch(() => ({ data: [] }))
}

function getCustomerHighlights(opts = {}) {
  const type = opts && opts.type
  const data = (type && type !== 'all') ? { type } : {}
  return callFunction({
    name: 'getCustomerHighlights',
    data
  }).then(res => {
    if (res.result && res.result.success) {
      return {
        newCustomers: res.result.newCustomers || [],
        topCustomers: res.result.topCustomers || []
      }
    }
    return { newCustomers: [], topCustomers: [] }
  }).catch(() => ({ newCustomers: [], topCustomers: [] }))
}

function getUserAllOrders(customerId) {
  return getUserOrderHistory(90).then(res => {
    const filtered = (res.data || []).filter(o => o.customer_id === customerId)
    return { data: filtered }
  })
}

module.exports = {
  getMenuByDate,
  getAllProducts,
  addProduct,
  updateProduct,
  deleteProduct,
  getUserTodayOrder,
  getUserOrderHistory,
  getUserAllOrders,
  getAdminTodayOrders,
  getAdminOrderHistory,
  getOrdersByDate,
  getCustomerHighlights,
  updateOrderStatus,
  cancelOrder,
  deleteOrder,
  getDateStr,
  getBJDateStr,
  getTodayBJDateStr
}
