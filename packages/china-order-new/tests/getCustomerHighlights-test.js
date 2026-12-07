const assert = require('assert')
const {
  aggregateNewCustomers,
  aggregateTopCustomers,
  formatMD
} = require('../cloudfunctions/getCustomerHighlights/lib/aggregate.js')

const NOW = Date.UTC(2026, 6, 23, 4, 0, 0) // 2026-07-23 12:00:00 北京时间（UTC+8 = 04:00 UTC）

// --- formatMD ---
assert.strictEqual(formatMD(NOW), '7-23', 'formatMD 应返回 M-D 形式')

// --- aggregateNewCustomers ---
const u1 = { _id: 'u1', nickname: '甲', avatarUrl: 'a1', create_time: NOW - 5 * 86400000 }   // 7-18
const u2 = { _id: 'u2', nickname: '乙', avatarUrl: 'a2', create_time: NOW - 1 * 86400000 }   // 7-22
const u3 = { _id: 'u3', nickname: '丙', avatarUrl: 'a3', create_time: NOW - 60 * 86400000 }  // 5-24 超出窗口
const u4 = { _id: 'u4', nickname: '', avatarUrl: '', create_time: NOW - 10 * 86400000 }    // 7-13 缺昵称头像
const newCust = aggregateNewCustomers([u1, u3, u2, u4], NOW, 30)
assert.strictEqual(newCust.length, 3, '30 天内仅 u1/u2/u4，u3 超出')
assert.strictEqual(newCust[0]._id, 'u2', 'DESC：u2 最新在最前')
assert.strictEqual(newCust[0].registeredDate, '7-22', 'u2 注册日')
assert.strictEqual(newCust[2].nickname, '', '缺昵称应兜底为空字符串而非异常')
assert.strictEqual(newCust[2].avatarUrl, '', '缺头像应兜底为空字符串')

// 30 天窗口边界：cutoff = NOW - 30*86400000
const boundary = NOW - 30 * 86400000
const newCust0 = aggregateNewCustomers(
  [
    { _id: 'a', create_time: NOW },             // 恰好 now（边界内）
    { _id: 'b', create_time: boundary },        // 恰好 cutoff（边界内）
    { _id: 'c', create_time: boundary - 1 }     // 超出 1ms（边界外）
  ],
  NOW,
  30
)
assert.ok(newCust0.find(x => x._id === 'a'), '边界：now 应纳入')
assert.ok(newCust0.find(x => x._id === 'b'), '边界：恰好 cutoff 应纳入')
assert.ok(!newCust0.find(x => x._id === 'c'), '边界：cutoff-1 应排除')

// 不足 10 个返回实际数量
const lessThan10 = aggregateNewCustomers([{ _id: 'x', create_time: NOW }], NOW, 30)
assert.strictEqual(lessThan10.length, 1, '不足 10 应返回实际数量')

// --- aggregateTopCustomers ---
const o1 = { customer_id: 'c1', date: '2026-07-22', status: 'pending' }
const o2 = { customer_id: 'c1', date: '2026-07-20', status: 'completed' }
const o3 = { customer_id: 'c2', date: '2026-07-21', status: 'pending' }
const o4 = { customer_id: 'c2', date: '2026-07-21', status: 'cancelled' } // 取消
const o5 = { customer_id: 'c2', date: '2026-07-19', status: 'hidden' }    // 隐藏
const o6 = { customer_id: 'c3', date: '2026-06-15', status: 'completed' }  // 历史首单
const o7 = { customer_id: 'c3', date: '2026-07-21', status: 'completed' }
const usersById = {
  c1: { _id: 'c1', nickname: '客户一', avatarUrl: 'av1' },
  c2: { _id: 'c2', nickname: '客户二', avatarUrl: 'av2' },
  c3: { _id: 'c3', nickname: '客户三', avatarUrl: 'av3' }
}

const topCust = aggregateTopCustomers([o1, o2, o3, o4, o5, o6, o7], usersById)
assert.strictEqual(topCust.length, 3, 'c4 全部取消/隐藏不影响聚合（此处已剔除），应剩 c1/c2/c3')
// c1: 2 单, firstOrderDate=2026-07-20
// c2: 仅 o3 = 1 单（o4/o5 过滤），firstOrderDate=2026-07-21
// c3: 2 单, firstOrderDate=2026-06-15（历史首单更早）
assert.strictEqual(topCust[0].orderCount + topCust[1].orderCount + topCust[2].orderCount, 5, '聚合总数 2+1+2')
// 排序：orderCount DESC，并列时 firstOrderDate ASC → c3(2,2026-06-15), c1(2,2026-07-20), c2(1,2026-07-21)
assert.strictEqual(topCust[0]._id, 'c3', '并列 2 单时 firstOrderDate 更早的 c3 排前')
assert.strictEqual(topCust[1]._id, 'c1', '并列 2 单时 firstOrderDate 较晚的 c1 排后')
assert.strictEqual(topCust[2]._id, 'c2', '单数 1 的 c2 殿后')
assert.strictEqual(topCust[2].orderCount, 1, 'c2 仅 1 单')

// 全部订单被取消/隐藏 → 空数组
const allCancelled = aggregateTopCustomers(
  [{ customer_id: 'x', date: '2026-07-21', status: 'cancelled' }],
  { x: { _id: 'x', nickname: 'x', avatarUrl: '' } }
)
assert.strictEqual(allCancelled.length, 0, '全部过滤后应为空数组')

// 未知 customer_id（usersById 缺）：仍返回但 nickname=空
const orphan = aggregateTopCustomers(
  [{ customer_id: 'unknown', date: '2026-07-21', status: 'completed' }],
  {}
)
assert.strictEqual(orphan.length, 1, '孤立 customer_id 仍聚合')
assert.strictEqual(orphan[0].nickname, '', '未知用户 nickname 兜底为空字符串')

// limit 限制
const manyUsers = []
const manyUsersById = {}
for (let i = 0; i < 15; i++) {
  const id = `u${i}`
  manyUsers.push({ customer_id: id, date: '2026-07-21', status: 'completed' })
  manyUsersById[id] = { _id: id, nickname: `name${i}`, avatarUrl: '' }
}
const top10 = aggregateTopCustomers(manyUsers, manyUsersById, 10)
assert.strictEqual(top10.length, 10, 'limit 生效')

console.log('[TEST_SUCCESS] 新客大户聚合校验通过')