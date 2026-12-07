const assert = require('assert')

function saveDraft(drafts, date, items) {
  drafts[date] = { items: items.slice(), dirty: true }
}

function getDraft(drafts, date) {
  return drafts[date]?.items ? drafts[date].items.slice() : null
}

function resolveMenuForDate(drafts, date, dbItems) {
  return getDraft(drafts, date) || dbItems.slice()
}

const drafts = {}
saveDraft(drafts, '2026-07-24', [{ _id: 'draft-1' }])
saveDraft(drafts, '2026-07-25', [{ _id: 'draft-2' }])
assert.deepStrictEqual(getDraft(drafts, '2026-07-24'), [{ _id: 'draft-1' }])
assert.deepStrictEqual(getDraft(drafts, '2026-07-25'), [{ _id: 'draft-2' }])
assert.deepStrictEqual(resolveMenuForDate(drafts, '2026-07-24', []), [{ _id: 'draft-1' }])
assert.deepStrictEqual(resolveMenuForDate(drafts, '2026-07-26', []), [])
assert.deepStrictEqual(resolveMenuForDate(drafts, '2026-07-26', [{ _id: 'published' }]), [{ _id: 'published' }])

function markPublished(drafts, date, items) {
  drafts[date] = { items: items.slice(), dirty: false }
}

const publishedDrafts = {}
markPublished(publishedDrafts, '2026-07-24', [{ _id: 'published' }])
assert.strictEqual(publishedDrafts['2026-07-24'].dirty, false)
assert.deepStrictEqual(publishedDrafts['2026-07-24'].items, [{ _id: 'published' }])

console.log('[TEST_SUCCESS] 发布后日期草稿状态已同步')
