# 用户列表图片点击统一为跳转商品详情 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户首页菜单项的图片点击行为与正文一致——跳转商品详情页，去除列表上的微信图片预览。

**Architecture:** 移除 `<image>` 上的 `catchtap="previewImage"`（阻止冒泡导致不跳转），让点击事件冒泡到父级 `.menu-item` 的 `bindtap="goDetail"`。删除由此变成死代码的 `previewImage(e)` 方法。

**Tech Stack:** 微信小程序原生 WXML/JS

## Global Constraints

- 北京时间处理（与本任务无关，沿用）
- 所有改动必须 Git 提交
- 用户端与店长端页面分离（本任务仅改 `pages/user/`）

---

### Task 1: 修改 WXML 移除图片 catchtap

**Files:**
- Modify: `miniprogram/pages/user/index.wxml:45`

- [ ] **Step 1: 编辑 index.wxml，去掉图片的 catchtap 和 data-url**

将：
```xml
<image wx:if="{{item.image_url}}" class="item-img" src="{{item.image_url}}" mode="aspectFill" catchtap="previewImage" data-url="{{item.image_url}}" binderror="onImageError" data-index="{{index}}" />
```

改为：
```xml
<image wx:if="{{item.image_url}}" class="item-img" src="{{item.image_url}}" mode="aspectFill" binderror="onImageError" data-index="{{index}}" />
```

- [ ] **Step 2: 视觉验证 diff**

Run: `git diff miniprogram/pages/user/index.wxml`
Expected: 仅 `catchtap="previewImage" data-url="{{item.image_url}}"` 被移除，`binderror` 保留。

- [ ] **Step 3: 提交**

```bash
git add miniprogram/pages/user/index.wxml
git commit -m "fix(user): 图片点击行为与正文一致,跳转商品详情"
```

---

### Task 2: 删除死代码 previewImage 方法

**Files:**
- Modify: `miniprogram/pages/user/index.js:215-224`

- [ ] **Step 1: 删除 previewImage 方法**

删除以下整段：
```js
  previewImage(e) {
    const url = e.currentTarget.dataset.url
    logger.info(TAG + ':previewImage', { url, exist: !!url })
    if (!url) return
    wx.previewImage({
      urls: [url],
      success: () => logger.info(TAG + ':previewImage', { action: 'open' }),
      fail: (err) => logger.error(TAG + ':previewImage', { error: err.message })
    })
  },
```

- [ ] **Step 2: 全局搜索确认无残留引用**

Run: `grep -rn "previewImage" miniprogram/`
Expected: 无输出（已无引用）。

- [ ] **Step 3: 提交**

```bash
git add miniprogram/pages/user/index.js
git commit -m "refactor(user): 删除已移除的图片预览方法"
```

---

### Task 3: 真机/模拟器验证

- [ ] **Step 1: 启动 IDE 自动化窗口（如未运行）**

```bash
cli auto --auto-port 9420
```

- [ ] **Step 2: 编写并运行测试脚本**

按 AGENTS.md 的"自动化测试"规则，使用 `miniprogram-automator` connect 模式连接 9420 端口，验证：
1. 进入用户首页（`pages/user/index`）
2. 读取 `page.data.menuList[0]._id`
3. 点击 `page.selectComponent('.menu-item').element`（图片）
4. 读取 `page.route`，断言等于 `'pages/user/product-detail'`

测试脚本必须设置 30s 硬超时。捕获 `[TEST_SUCCESS]` 日志作为通过凭证。

- [ ] **Step 3: 验证不影响其他点击**

1. 点击 `+` 按钮 → `page.data.menuList[0].qty` 增加，`page.route` 仍为 `pages/user/index`
2. 浏览模式下点击"联系我" → 弹出 `showContactModal: true`，`page.route` 不变

---

### Task 4: 合并提交（如有需要）

如果 Task 1/2/3 产生额外调试提交，本任务做 squash 或整理 log；否则跳过。