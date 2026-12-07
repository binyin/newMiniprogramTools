# 菜单管理按日期缓存 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让店长菜单管理页面按日期保存页面内未发布草稿，切换日期时恢复对应草稿且不串数据。

**Architecture:** 在 `pages/admin/menu.js` 增加 `menuDrafts` 日期索引缓存；当前 `todayMenu` 仅表示当前日期。切换日期先保存当前草稿，再加载目标日期数据库菜单，目标日期有草稿时优先展示草稿。请求返回前校验日期，避免快速切换导致旧请求覆盖当前页面。

**Tech Stack:** 原生微信小程序 JavaScript、CloudBase、Node.js 测试脚本。

## Global Constraints

- 所有日期处理使用项目统一的北京时间函数；本计划不引入新的日期实现。
- 页面内缓存不使用 `wx.setStorage`，页面销毁后清除。
- 不修改 `active_menu` 数据结构和云函数接口。
- 不修改用户端菜单读取逻辑。
- 不删除现有文件。
- 保留工作区中与本功能无关的未提交修改，不纳入提交。

---

### Task 1: 添加日期草稿状态测试

**Files:**
- Create: `tests/menu-draft-state-test.js`

**Interfaces:**
- Produces test expectations for date-scoped draft behavior used by the page implementation.

- [ ] **Step 1: Write the failing test**

Start the test with the following intentionally incomplete implementation:

```javascript
const assert = require('assert')

function saveDraft(drafts, date, items) {
  throw new Error('not implemented')
}

function getDraft(drafts, date) {
  throw new Error('not implemented')
}

function resolveMenuForDate(drafts, date, dbItems) {
  throw new Error('not implemented')
}

const drafts = {}
saveDraft(drafts, '2026-07-24', [{ _id: 'draft-1' }])
saveDraft(drafts, '2026-07-25', [{ _id: 'draft-2' }])
assert.deepStrictEqual(getDraft(drafts, '2026-07-24'), [{ _id: 'draft-1' }])
assert.deepStrictEqual(getDraft(drafts, '2026-07-25'), [{ _id: 'draft-2' }])
assert.deepStrictEqual(resolveMenuForDate(drafts, '2026-07-24', []), [{ _id: 'draft-1' }])
assert.deepStrictEqual(resolveMenuForDate(drafts, '2026-07-26', []), [])
assert.deepStrictEqual(resolveMenuForDate(drafts, '2026-07-26', [{ _id: 'published' }]), [{ _id: 'published' }])

console.log('[TEST_SUCCESS] 日期草稿相互隔离并优先恢复')
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/menu-draft-state-test.js`

Expected: FAIL with `not implemented`.

- [ ] **Step 3: Write the minimal helper implementation**

Replace the three throwing functions with:

```javascript
function saveDraft(drafts, date, items) {
  drafts[date] = { items: items.slice(), dirty: true }
}

function getDraft(drafts, date) {
  return drafts[date]?.items ? drafts[date].items.slice() : null
}

function resolveMenuForDate(drafts, date, dbItems) {
  return getDraft(drafts, date) || dbItems.slice()
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/menu-draft-state-test.js`

Expected: output contains `[TEST_SUCCESS] 日期草稿相互隔离并优先恢复`.

- [ ] **Step 5: Commit**

```bash
git add tests/menu-draft-state-test.js
git commit -m "test(menu): define date-scoped draft behavior"
```

### Task 2: 实现页面内按日期草稿缓存

**Files:**
- Modify: `miniprogram/pages/admin/menu.js:5-118`

**Interfaces:**
- Consumes existing `getMenuByDate` and `getAllProducts`.
- Produces page methods `saveCurrentDraft`, `getDraftForDate`, `markCurrentDateDirty`, and `loadPublishData` for later edit handlers.

- [ ] **Step 1: Add `menuDrafts` to page state**

Add this field under `todayMenu`:

```javascript
menuDrafts: {},
```

- [ ] **Step 2: Add draft helper methods**

Add these methods before `loadPublishData`:

```javascript
saveCurrentDraft() {
  const date = this.data.selectedDate
  if (!date) return
  const menuDrafts = { ...this.data.menuDrafts }
  const existing = menuDrafts[date]
  menuDrafts[date] = {
    items: this.data.todayMenu.map(item => ({ ...item })),
    dirty: existing ? existing.dirty : true
  }
  this.setData({ menuDrafts })
},

getDraftForDate(date) {
  const draft = this.data.menuDrafts[date]
  return draft?.items ? draft.items.map(item => ({ ...item })) : null
},

markCurrentDateDirty() {
  const date = this.data.selectedDate
  if (!date) return
  const menuDrafts = { ...this.data.menuDrafts }
  menuDrafts[date] = {
    items: this.data.todayMenu.map(item => ({ ...item })),
    dirty: true
  }
  this.setData({ menuDrafts })
},
```

- [ ] **Step 3: Make loading resolve only the selected date**

Replace `loadPublishData` with:

```javascript
async loadPublishData() {
  const requestedDate = this.data.selectedDate
  if (!requestedDate) return
  this.setData({ loading: true })
  try {
    const [menuRes, prodRes] = await Promise.all([
      getMenuByDate(requestedDate),
      getAllProducts()
    ])
    if (this.data.selectedDate !== requestedDate) return

    const dbMenu = menuRes.data || []
    const draft = this.getDraftForDate(requestedDate)
    const todayMenu = draft || dbMenu
    const todayIds = new Set(todayMenu.map(m => m.product_id || m._id))
    const unlistedProducts = (prodRes.data || [])
      .filter(p => !todayIds.has(p._id))
      .map(p => ({ ...p, product_id: p._id, isSelected: false }))

    this.setData({ todayMenu, unlistedProducts, loading: false })
  } catch (err) {
    if (this.data.selectedDate !== requestedDate) return
    console.error('[Admin:Menu] 加载失败:', err)
    this.setData({ loading: false })
    wx.showToast({ title: '加载失败', icon: 'error' })
  }
},
```

- [ ] **Step 4: Run the state test and inspect syntax**

Run: `node tests/menu-draft-state-test.js`

Expected: `[TEST_SUCCESS] 日期草稿相互隔离并优先恢复`.

Run: `node --check miniprogram/pages/admin/menu.js`

Expected: exit code 0.

- [ ] **Step 5: Commit**

```bash
git add miniprogram/pages/admin/menu.js
git commit -m "feat(menu): cache drafts by selected date"
```

### Task 3: 保存所有编辑操作并正确切换日期

**Files:**
- Modify: `miniprogram/pages/admin/menu.js:54-79,120-164,210-215`

**Interfaces:**
- Uses `saveCurrentDraft` and `markCurrentDateDirty` from Task 2.
- Ensures each date's edits remain isolated until page destruction or successful publish.

- [ ] **Step 1: Add draft save before date changes**

In both `onDateChange` and `onDateSwipe`, call `this.saveCurrentDraft()` immediately before changing `selectedDate`.

The relevant shape is:

```javascript
this.saveCurrentDraft()
this.setData({
  selectedDate: date,
  dateIndex: index
})
this.loadPublishData()
```

- [ ] **Step 2: Mark add and remove operations dirty**

After each `setData` in `addToMenu` and `removeFromMenu`, call `this.markCurrentDateDirty()`.

- [ ] **Step 3: Mark stock and quantity edits dirty**

After `this.setData({ todayMenu: menu })` in both `updateStock` and `updateQty`, call `this.markCurrentDateDirty()`.

- [ ] **Step 4: Keep clear operation date-scoped**

Replace `clearMenu` with:

```javascript
clearMenu() {
  this.setData({
    todayMenu: [],
    unlistedProducts: [...this.data.todayMenu, ...this.data.unlistedProducts]
  })
  this.markCurrentDateDirty()
},
```

- [ ] **Step 5: Run syntax and state tests**

Run: `node --check miniprogram/pages/admin/menu.js && node tests/menu-draft-state-test.js`

Expected: exit code 0 and `[TEST_SUCCESS] 日期草稿相互隔离并优先恢复`.

- [ ] **Step 6: Commit**

```bash
git add miniprogram/pages/admin/menu.js
git commit -m "feat(menu): preserve edits across date switches"
```

### Task 4: 发布成功后同步并清除当前日期草稿

**Files:**
- Modify: `miniprogram/pages/admin/menu.js:166-208`
- Test: `tests/menu-draft-state-test.js`

**Interfaces:**
- Consumes current `selectedDate` and `todayMenu`.
- Produces clean current-date draft state after successful `publishMenu` response; keeps draft on failure.

- [ ] **Step 1: Add a failing publish-state assertion**

Add to the state test:

```javascript
function markPublished(drafts, date, items) {
  drafts[date] = { items: items.slice(), dirty: false }
}

const publishedDrafts = {}
markPublished(publishedDrafts, '2026-07-24', [{ _id: 'published' }])
assert.strictEqual(publishedDrafts['2026-07-24'].dirty, false)
assert.deepStrictEqual(publishedDrafts['2026-07-24'].items, [{ _id: 'published' }])
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/menu-draft-state-test.js`

Expected: FAIL with `markPublished is not defined`.

- [ ] **Step 3: Implement the minimal state helper in the test**

Add the `markPublished` function shown above, then rerun the test.

Expected: `[TEST_SUCCESS] 日期草稿相互隔离并优先恢复`.

- [ ] **Step 4: Update production publish success handling**

Inside the `r && r.success` branch, before `this.loadPublishData()`, set the current date cache from `postItems` with `dirty: false`:

```javascript
const menuDrafts = { ...this.data.menuDrafts }
menuDrafts[this.data.selectedDate] = {
  items: postItems.map(item => ({ ...item })),
  dirty: false
}
this.setData({ menuDrafts })
this.loadPublishData()
```

Keep the cache unchanged in failure and catch branches.

- [ ] **Step 5: Run verification**

Run: `node --check miniprogram/pages/admin/menu.js && node tests/menu-draft-state-test.js`

Expected: exit code 0 and `[TEST_SUCCESS] 日期草稿相互隔离并优先恢复`.

- [ ] **Step 6: Commit**

```bash
git add miniprogram/pages/admin/menu.js tests/menu-draft-state-test.js
git commit -m "feat(menu): reconcile drafts after publish"
```

### Task 5: 最终验证与开发者工具验收

**Files:**
- Modify: `miniprogram/pages/admin/menu.js` only if verification exposes a defect.

- [ ] **Step 1: Run all available local checks**

Run:

```bash
node --check miniprogram/pages/admin/menu.js
node tests/menu-date-state-test.js
node tests/menu-draft-state-test.js
```

Expected: all commands exit 0 and both tests print `[TEST_SUCCESS]`.

- [ ] **Step 2: Check project scripts and run lint/typecheck if present**

Inspect `package.json` for `lint` and `typecheck` scripts. If either exists, run it. This repository currently has no package manifest at the root, so do not invent a lint command.

- [ ] **Step 3: Manual acceptance in WeChat Developer Tools**

Use the existing connected automation workflow if available; do not start a new IDE process. Verify:

1. 23 日已有菜单，24 日无菜单，进入 24 日显示空。
2. 24 日添加产品但不发布，切回 23 日显示 23 日菜单。
3. 再切回 24 日，恢复 24 日草稿。
4. 在 25 日编辑另一组产品，确认 24 日草稿不变。
5. 发布 24 日，确认成功后重新加载仍显示 24 日数据库菜单。
6. 模拟发布失败，确认当前草稿仍保留。
7. 快速切换日期，确认最终选中日期的数据没有被旧请求覆盖。

- [ ] **Step 4: Inspect Git state**

Run: `git status --short` and `git log --oneline -5`.

Expected: only intended feature commits are new; unrelated pre-existing modifications remain unstaged.

- [ ] **Step 5: Commit any final intended correction**

```bash
git add miniprogram/pages/admin/menu.js tests/menu-draft-state-test.js
git commit -m "fix(menu): finalize date-scoped draft handling"
```

Only create this commit if Task 5 found and fixed a real defect.
