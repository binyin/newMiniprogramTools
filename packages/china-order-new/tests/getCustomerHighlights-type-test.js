const assert = require('assert')
const path = require('path')

const Module = require('module')
const originalLoad = Module._load

let driver = null
Module._load = function (request, parent, ...rest) {
  if (request === 'wx-server-sdk') {
    return {
      init() {},
      DYNAMIC_CURRENT_ENV: 'mock-env',
      database() {
        return {
          command: {
            gte(v) { return { __gte: v, lte(other) { return { __gte: v, __lte: other } } } },
            lte(v) { return { __lte: v } },
            in(arr) { return { __in: arr } }
          },
          collection(name) {
            return {
              name,
              _driver: driver,
              where(cond) { this._cond = cond; return this },
              orderBy() { return this },
              limit() { return this },
              async get() {
                const recs = (driver && driver[name]) || []
                const cond = this._cond
                const filtered = recs.filter(rec => matchCond(cond, rec))
                return { data: filtered }
              }
            }
          }
        }
      }
    }
  }
  return originalLoad.call(this, request, parent, ...rest)
}

function matchCond(cond, rec) {
  if (!cond) return true
  if (cond.__gte !== undefined && (rec.create_time === undefined || rec.create_time < cond.__gte)) return false
  if (cond.__lte !== undefined && (rec.create_time === undefined || rec.create_time > cond.__lte)) return false
  if (cond.__in && !cond.__in.includes(rec._id)) return false
  if (typeof cond === 'string') return rec._id === cond
  return true
}

const handlerPath = path.resolve(__dirname, '../cloudfunctions/getCustomerHighlights/index.js')
delete require.cache[handlerPath]
const handler = require(handlerPath)

const NOW = Date.now()
const usersNew = [
  { _id: 'u1', nickname: '甲', create_time: NOW - 1 * 86400000 },
  { _id: 'u2', nickname: '乙', create_time: NOW - 5 * 86400000 },
  { _id: 'u3', nickname: '丙', create_time: NOW - 60 * 86400000 }
]
const orders30d = [
  { customer_id: 'u1', date: '2026-07-22', status: 'pending' },
  { customer_id: 'u2', date: '2026-07-21', status: 'completed' }
]
const usersById = [
  { _id: 'u1', nickname: '甲' },
  { _id: 'u2', nickname: '乙' }
]

;(async () => {
  // --- branch: type='new' ---
  driver = { users: usersNew, orders: orders30d }
  const r1 = await handler.main({ type: 'new' }, {})
  assert.strictEqual(r1.success, true, 'type=new 应成功')
  assert.strictEqual(r1.newCustomers.length, 2, 'type=new 应只查 users，u3 超出窗口')
  assert.strictEqual(r1.topCustomers.length, 0, 'type=new 不应返回 topCustomers')

  // --- branch: type='top' ---
  driver = { users: usersById, orders: orders30d }
  const r2 = await handler.main({ type: 'top' }, {})
  assert.strictEqual(r2.success, true, 'type=top 应成功')
  assert.strictEqual(r2.newCustomers.length, 0, 'type=top 不应返回 newCustomers')
  assert.strictEqual(r2.topCustomers.length, 2, 'type=top 应返回 topCustomers')

  // --- branch: type='all' (向后兼容) ---
  driver = { users: usersNew, orders: orders30d }
  const r3 = await handler.main({ type: 'all' }, {})
  assert.strictEqual(r3.success, true, 'type=all 应成功')
  assert.ok(r3.newCustomers.length >= 1, 'type=all 双查应返回 newCustomers')
  assert.ok(r3.topCustomers.length >= 1, 'type=all 双查应返回 topCustomers')

  // --- branch: 缺省 type (向后兼容) ---
  const r4 = await handler.main({}, {})
  assert.strictEqual(r4.success, true, '缺省 type 应成功')
  assert.ok(r4.newCustomers.length >= 1, '缺省 type 双查应返回 newCustomers')
  assert.ok(r4.topCustomers.length >= 1, '缺省 type 双查应返回 topCustomers')

  // --- branch: 非法 type 视为 all ---
  const r5 = await handler.main({ type: 'bogus' }, {})
  assert.strictEqual(r5.success, true, '非法 type 应视为 all')
  assert.ok(r5.newCustomers.length >= 1, '非法 type 应返回 newCustomers')

  console.log('[TEST_SUCCESS] 新客户大客户 type 分支校验通过')
  Module._load = originalLoad
  process.exit(0)
})().catch(err => {
  console.error(err)
  process.exit(1)
})