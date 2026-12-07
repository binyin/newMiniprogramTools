# 商品详情页 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为每个产品提供结构化详情页（最多 6 张图横滑 + 6 段固定文字），首页点菜品按需加载，店长端可编辑。

**Architecture:**
- `products` 集合新增 `images: string[]` 和 `description: string`(JSON) 字段
- 新增云函数 `getProductDetail` 单条查询，首页菜单不感知
- 用户端新增 `pages/user/product-detail` 页，onLoad 调云函数 + 5 分钟本地缓存
- 店长端 `pages/admin/products` 表单扩展（多图上传 + 6 段 textarea + 100 字限制）

**Tech Stack:** 微信原生小程序 + 腾讯云开发 (CloudBase) + JSON 字符串存储

## Global Constraints

- 北京时间 (UTC+8) — 所有日期处理
- Git 提交 — 任务粒度细，每个任务一次 commit
- 不引入新依赖
- 不动 `users` 集合
- 老产品兼容：`images ?? []`、`description ?? '{}'` 兜底，不写迁移
- 500 字内描述 → 实际：每段 ≤ 100 字（前端硬限），6 段总计 ≤ 1000 字（云端松判）
- 用户历史页 `pages/user/history` 不动

---

## 文件结构

### 新增

- `cloudfunctions/getProductDetail/index.js` — 单条详情云函数
- `miniprogram/pages/user/product-detail.js`
- `miniprogram/pages/user/product-detail.wxml`
- `miniprogram/pages/user/product-detail.wxss`
- `miniprogram/pages/user/product-detail.json` — 空配置

### 修改

- `miniprogram/pages/admin/products.js` — 多图上传 / 6 段表单 / 字数限制 / JSON 序列化
- `miniprogram/pages/admin/products.wxml` — 表单 UI 扩展
- `miniprogram/pages/admin/products.wxss` — 新增样式
- `miniprogram/pages/user/index.wxml` — 菜单项根加 `bindtap="goDetail" data-id`
- `miniprogram/pages/user/index.js` — 新增 `goDetail(e)` 跳转函数
- `miniprogram/app.json` — 注册新页面

### 不动

- `getMenuByDate`（实现在 `utils/db.js:20`，前端 SDK 直查）— 不读 `images` / `description`
- `createOrder` — 订单流程不参与详情字段
- `initDb` — 不动 schema
- `pages/user/history.wxml` — 用户明确不动

---

## Task 1: 新建 getProductDetail 云函数

**Files:**
- Create: `cloudfunctions/getProductDetail/index.js`
- Create: `cloudfunctions/getProductDetail/package.json` (如不存在)

**Interfaces:**
- Consumes: 云开发 SDK、products 集合
- Produces: `module.exports.main = async (event) => { success, data | message }`

- [ ] **Step 1: 创建云函数入口**

新建 `cloudfunctions/getProductDetail/index.js`：

```js
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event) => {
  const { productId } = event || {}
  if (!productId) {
    return { success: false, message: 'productId is required' }
  }
  try {
    const res = await db.collection('products').doc(productId).get()
    const p = res.data
    if (!p) {
      return { success: false, message: 'product not found' }
    }
    let description = {}
    if (typeof p.description === 'string' && p.description.trim()) {
      try {
        description = JSON.parse(p.description)
      } catch (e) {
        description = {}
      }
    }
    return {
      success: true,
      data: {
        _id: p._id,
        name: p.name || '',
        price: p.price || 0,
        unit: p.unit || '个',
        image_url: p.image_url || '',
        images: Array.isArray(p.images) ? p.images : [],
        description
      }
    }
  } catch (err) {
    return { success: false, message: err.message || 'query failed' }
  }
}
```

- [ ] **Step 2: 确认 package.json**

```bash
ls cloudfunctions/getProductDetail/
```

若 `package.json` 不存在，新建：
```json
{ "name": "getProductDetail", "version": "1.0.0", "main": "index.js" }
```

- [ ] **Step 3: 语法检查**

Run: `node --check cloudfunctions/getProductDetail/index.js`
Expected: 无输出（通过）

- [ ] **Step 4: Commit**

```bash
git add cloudfunctions/getProductDetail/
git commit -m "feat(cloud): 新增 getProductDetail 云函数"
```

---

## Task 2: 用户端 product-detail 页面骨架

**Files:**
- Create: `miniprogram/pages/user/product-detail.js`
- Create: `miniprogram/pages/user/product-detail.wxml`
- Create: `miniprogram/pages/user/product-detail.wxss`
- Create: `miniprogram/pages/user/product-detail.json`

**Interfaces:**
- Consumes: 路由参数 `options.id`、`wx.cloud.callFunction`、本地存储 `productDetail:${id}`
- Produces: page.data `{ product, loading, error }`

- [ ] **Step 1: 创建 JSON 配置**

新建 `miniprogram/pages/user/product-detail.json`：

```json
{
  "navigationBarTitleText": "商品详情",
  "navigationBarBackgroundColor": "#fff",
  "navigationBarTextStyle": "black"
}
```

- [ ] **Step 2: 创建 JS 逻辑**

新建 `miniprogram/pages/user/product-detail.js`：

```js
const CACHE_TTL = 5 * 60 * 1000
const CACHE_KEY = (id) => `productDetail:${id}`

Page({
  data: {
    product: null,
    loading: true,
    error: ''
  },

  onLoad(options) {
    const id = options && options.id
    if (!id) {
      this.setData({ loading: false, error: '参数错误' })
      return
    }
    this._id = id
    this._loadProduct(id)
  },

  _loadProduct(id) {
    const cached = this._readCache(id)
    if (cached) {
      this.setData({ product: cached, loading: false })
      return
    }
    this.setData({ loading: true, error: '' })
    wx.cloud.callFunction({
      name: 'getProductDetail',
      data: { productId: id }
    }).then(res => {
      if (res.result && res.result.success) {
        const data = res.result.data
        this._writeCache(id, data)
        this.setData({ product: data, loading: false })
      } else {
        this.setData({ loading: false, error: (res.result && res.result.message) || '商品不存在' })
      }
    }).catch(err => {
      this.setData({ loading: false, error: err.message || '网络错误' })
    })
  },

  _readCache(id) {
    try {
      const raw = wx.getStorageSync(CACHE_KEY(id))
      if (!raw || !raw.data || !raw.ts) return null
      if (Date.now() - raw.ts > CACHE_TTL) return null
      return raw.data
    } catch (e) {
      return null
    }
  },

  _writeCache(id, data) {
    try {
      wx.setStorageSync(CACHE_KEY(id), { data, ts: Date.now() })
    } catch (e) {}
  },

  onImageError(e) {
    // 静默忽略图片加载失败
  },

  goBack() {
    wx.navigateBack({ delta: 1 })
  }
})
```

- [ ] **Step 3: 创建 WXML 骨架（占位样式）**

新建 `miniprogram/pages/user/product-detail.wxml`：

```xml
<view class="container">
  <view wx:if="{{loading}}" class="state">加载中...</view>

  <view wx:elif="{{error}}" class="state">
    <text>{{error}}</text>
    <view class="state-btn" bindtap="goBack">返回</view>
  </view>

  <scroll-view wx:elif="{{product}}" scroll-y class="content">
    <!-- 占位区，后续 task 替换 -->
    <view class="placeholder">产品名: {{product.name}}</view>
  </scroll-view>
</view>
```

- [ ] **Step 4: 创建 WXSS 骨架**

新建 `miniprogram/pages/user/product-detail.wxss`：

```css
.container {
  min-height: 100vh;
  background-color: #F5F5F7;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  color: #86868b;
  font-size: 28rpx;
  gap: 24rpx;
}

.state-btn {
  padding: 16rpx 32rpx;
  background-color: #000;
  color: #fff;
  border-radius: 16rpx;
  font-size: 26rpx;
}

.content {
  height: 100vh;
  padding-bottom: 60rpx;
}

.placeholder {
  padding: 40rpx;
  text-align: center;
  color: #1d1d1f;
  font-size: 32rpx;
}
```

- [ ] **Step 5: 语法检查**

Run: `node --check miniprogram/pages/user/product-detail.js`
Expected: 无输出（通过）

- [ ] **Step 6: Commit**

```bash
git add miniprogram/pages/user/product-detail.js miniprogram/pages/user/product-detail.wxml miniprogram/pages/user/product-detail.wxss miniprogram/pages/user/product-detail.json
git commit -m "feat(user): 新增 product-detail 页面骨架 + 缓存逻辑"
```

---

## Task 3: 注册新页面到 app.json

**Files:**
- Modify: `miniprogram/app.json`

- [ ] **Step 1: 注册新页面**

`miniprogram/app.json` 当前 pages 数组 (line 2-11) 在 `pages/user/history` 之后加入新页面：

```json
{
  "pages": [
    "pages/user/index",
    "pages/user/setting",
    "pages/user/history",
    "pages/user/product-detail",
    "pages/admin/login",
    "pages/admin/products",
    "pages/admin/menu",
    "pages/admin/orders",
    "pages/admin/history"
  ],
```

- [ ] **Step 2: 验证 JSON 合法**

Run: `node -e "JSON.parse(require('fs').readFileSync('miniprogram/app.json'))"`
Expected: 无输出（通过）

- [ ] **Step 3: Commit**

```bash
git add miniprogram/app.json
git commit -m "feat(app): 注册 product-detail 页面"
```

---

## Task 4: 首页菜单项加 goDetail 跳转

**Files:**
- Modify: `miniprogram/pages/user/index.wxml:44-62`
- Modify: `miniprogram/pages/user/index.js` (新增 goDetail 函数)

**Interfaces:**
- Consumes: 菜单项 `_id` (product_id)
- Produces: `goDetail(e)` 跳转 `/pages/user/product-detail?id=...`

- [ ] **Step 1: 修改 wxml 菜单项加 bindtap**

`miniprogram/pages/user/index.wxml:44`：

原：
```xml
    <view class="menu-item" wx:for="{{menuList}}" wx:key="_id">
```

改为：
```xml
    <view class="menu-item" wx:for="{{menuList}}" wx:key="_id" bindtap="goDetail" data-id="{{item._id}}">
```

- [ ] **Step 2: 在 index.js 末尾追加 goDetail 函数**

定位：当前文件末尾。追加：

```js
  goDetail(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({
      url: `/pages/user/product-detail?id=${id}`,
      fail: (err) => {
        console.error('[user:index:goDetail] navigateTo fail', err)
      }
    })
  },
```

> 注意：需在最后一个方法之后、Page({...}) 闭合之前追加。

- [ ] **Step 3: 语法检查**

Run: `node --check miniprogram/pages/user/index.js`
Expected: 无输出（通过）

- [ ] **Step 4: Commit**

```bash
git add miniprogram/pages/user/index.wxml miniprogram/pages/user/index.js
git commit -m "feat(user/index): 菜单项点击进入商品详情"
```

---

## Task 5: product-detail WXML 完整 UI（图片横滑 + 6 段文字）

**Files:**
- Modify: `miniprogram/pages/user/product-detail.wxml`
- Modify: `miniprogram/pages/user/product-detail.wxss`

**Interfaces:**
- Consumes: page.data.product = { name, price, unit, image_url, images[], description{} }
- Produces: 完整详情页 UI

- [ ] **Step 1: 替换 WXML 为完整结构**

覆盖 `miniprogram/pages/user/product-detail.wxml`：

```xml
<view class="container">
  <view wx:if="{{loading}}" class="state">加载中...</view>

  <view wx:elif="{{error}}" class="state">
    <text>{{error}}</text>
    <view class="state-btn" bindtap="goBack">返回</view>
  </view>

  <scroll-view wx:elif="{{product}}" scroll-y class="content">
    <!-- 图片横滑 -->
    <swiper wx:if="{{product.images.length > 0}}"
            class="hero-swiper"
            indicator-dots="{{product.images.length > 1}}"
            indicator-color="rgba(255,255,255,0.5)"
            indicator-active-color="#ffffff"
            autoplay="{{false}}"
            circular="{{false}}">
      <swiper-item wx:for="{{product.images}}" wx:key="*this">
        <image src="{{item}}" mode="aspectFill" class="hero-img" binderror="onImageError" />
      </swiper-item>
    </swiper>
    <view wx:else class="hero-placeholder">暂无图片</view>

    <!-- 基础信息 -->
    <view class="basic-info">
      <text class="prod-name">{{product.name}}</text>
      <text class="prod-price">¥{{product.price}} / {{product.unit}}</text>
    </view>

    <!-- 6 段文字 -->
    <view class="desc-section">
      <view wx:if="{{product.description.intro}}" class="desc-row">
        <text class="desc-label">简介</text>
        <text class="desc-value">{{product.description.intro}}</text>
      </view>
      <view wx:if="{{product.description.taste}}" class="desc-row">
        <text class="desc-label">口味</text>
        <text class="desc-value">{{product.description.taste}}</text>
      </view>
      <view wx:if="{{product.description.ingredients}}" class="desc-row">
        <text class="desc-label">原材料</text>
        <text class="desc-value">{{product.description.ingredients}}</text>
      </view>
      <view wx:if="{{product.description.calorie}}" class="desc-row">
        <text class="desc-label">热量估算</text>
        <text class="desc-value">{{product.description.calorie}}</text>
      </view>
      <view wx:if="{{product.description.method}}" class="desc-row">
        <text class="desc-label">制作方法</text>
        <text class="desc-value">{{product.description.method}}</text>
      </view>
      <view wx:if="{{product.description.shelfLife}}" class="desc-row">
        <text class="desc-label">保质期</text>
        <text class="desc-value">{{product.description.shelfLife}}</text>
      </view>
    </view>

    <view wx:if="{{product.images.length === 0 && !hasAnyDesc}}" class="empty-desc">暂无详情</view>

    <view style="height: 80rpx;"></view>
  </scroll-view>
</view>
```

- [ ] **Step 2: 追加 WXSS 详情样式**

追加到 `miniprogram/pages/user/product-detail.wxss` 末尾（`.placeholder` 块后）：

```css
.hero-swiper {
  width: 100%;
  height: 560rpx;
  background-color: #f0f0f0;
}

.hero-img {
  width: 100%;
  height: 560rpx;
}

.hero-placeholder {
  width: 100%;
  height: 280rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #f0f0f0;
  color: #999;
  font-size: 26rpx;
}

.basic-info {
  background-color: #fff;
  padding: 32rpx 28rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  border-bottom: 1rpx solid rgba(0,0,0,0.04);
}

.prod-name {
  font-size: 38rpx;
  font-weight: 700;
  color: #1d1d1f;
}

.prod-price {
  font-size: 30rpx;
  color: #FF3B30;
  font-weight: 600;
}

.desc-section {
  background-color: #fff;
  margin-top: 16rpx;
  padding: 8rpx 28rpx 24rpx;
}

.desc-row {
  display: flex;
  flex-direction: row;
  padding: 20rpx 0;
  border-bottom: 1rpx solid rgba(0,0,0,0.04);
}

.desc-row:last-child {
  border-bottom: none;
}

.desc-label {
  width: 160rpx;
  flex-shrink: 0;
  font-size: 28rpx;
  font-weight: 600;
  color: #86868b;
}

.desc-value {
  flex: 1;
  font-size: 28rpx;
  color: #1d1d1f;
  line-height: 1.7;
  word-break: break-all;
}

.empty-desc {
  text-align: center;
  color: #999;
  font-size: 26rpx;
  padding: 80rpx 0;
}
```

- [ ] **Step 3: 在 JS 中补 hasAnyDesc 计算属性**

修改 `miniprogram/pages/user/product-detail.js` 的 `_loadProduct` 中 `setData({ product: data, loading: false })` 之后追加一行：

找到 setData 那一行（onLoad 之后 _loadProduct 内）后改为：

```js
    this.setData({ product: data, loading: false, hasAnyDesc: this._hasAnyDesc(data.description) })
```

在文件末尾（goBack 之前）追加辅助方法：

```js
  _hasAnyDesc(d) {
    if (!d) return false
    return !!(d.intro || d.taste || d.ingredients || d.calorie || d.method || d.shelfLife)
  },
```

- [ ] **Step 4: 语法检查**

Run: `node --check miniprogram/pages/user/product-detail.js`
Expected: 无输出（通过）

- [ ] **Step 5: Commit**

```bash
git add miniprogram/pages/user/product-detail.wxml miniprogram/pages/user/product-detail.wxss miniprogram/pages/user/product-detail.js
git commit -m "feat(user/product-detail): 完整 UI (图片横滑 + 6 段文字)"
```

---

## Task 6: 店长端 products.js 表单状态扩展

**Files:**
- Modify: `miniprogram/pages/admin/products.js`

**Interfaces:**
- Consumes: 原 form { name, price, unit, image_url }
- Produces: form 扩展含 { images: [], desc_intro, desc_taste, desc_ingredients, desc_calorie, desc_method, desc_shelf_life, desc_len_{6字段} }
- Produces: 新方法 `onDescInput`, `chooseDetailImages`, `removeDetailImage`, `uploadDetailImages`

- [ ] **Step 1: 修改 form 默认值 (line 10)**

原：
```js
    form: { name: '', price: '', unit: '个', image_url: '' },
```

改为：
```js
    form: { name: '', price: '', unit: '个', image_url: '', images: [], desc_intro: '', desc_taste: '', desc_ingredients: '', desc_calorie: '', desc_method: '', desc_shelf_life: '' },
```

- [ ] **Step 2: 修改 showAddModal (line 33-38)**

原：
```js
  showAddModal() {
    this.setData({
      showModal: true,
      editId: null,
      form: { name: '', price: '', unit: '个', image_url: '' }
    })
  },
```

改为：
```js
  showAddModal() {
    this.setData({
      showModal: true,
      editId: null,
      form: { name: '', price: '', unit: '个', image_url: '', images: [], desc_intro: '', desc_taste: '', desc_ingredients: '', desc_calorie: '', desc_method: '', desc_shelf_life: '' }
    })
  },
```

- [ ] **Step 3: 修改 showEditModal 回填 (line 41-49)**

原：
```js
  showEditModal(e) {
    const index = e.currentTarget.dataset.index
    const item = this.data.products[index]
    this.setData({
      showModal: true,
      editId: item._id,
      form: { name: item.name, price: String(item.price), unit: item.unit || '个', image_url: item.image_url || '' }
    })
  },
```

改为：
```js
  showEditModal(e) {
    const index = e.currentTarget.dataset.index
    const item = this.data.products[index]
    let desc = { intro: '', taste: '', ingredients: '', calorie: '', method: '', shelfLife: '' }
    if (typeof item.description === 'string' && item.description.trim()) {
      try { desc = Object.assign(desc, JSON.parse(item.description)) } catch (e) {}
    }
    this.setData({
      showModal: true,
      editId: item._id,
      form: {
        name: item.name,
        price: String(item.price),
        unit: item.unit || '个',
        image_url: item.image_url || '',
        images: Array.isArray(item.images) ? item.images : [],
        desc_intro: desc.intro || '',
        desc_taste: desc.taste || '',
        desc_ingredients: desc.ingredients || '',
        desc_calorie: desc.calorie || '',
        desc_method: desc.method || '',
        desc_shelf_life: desc.shelfLife || ''
      }
    })
  },
```

- [ ] **Step 4: 追加 onDescInput 方法**

在 `onFormInput` 之后追加：

```js
  onDescInput(e) {
    const field = e.currentTarget.dataset.field
    const value = e.detail.value || ''
    if (value.length > 100) {
      wx.showToast({ title: '每段不超过 100 字', icon: 'none' })
      return
    }
    this.setData({ [`form.${field}`]: value })
  },
```

- [ ] **Step 5: 追加 chooseDetailImages / removeDetailImage / uploadDetailImages**

在 `uploadImage` 之后追加：

```js
  chooseDetailImages() {
    const current = (this.data.form.images || []).length
    const remain = 6 - current
    if (remain <= 0) {
      wx.showToast({ title: '最多 6 张', icon: 'none' })
      return
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const files = res.tempFiles.map(f => f.tempFilePath)
        this.setData({ uploading: true })
        this._uploadDetailBatch(files, 0, [])
      },
      fail: () => {
        this.setData({ uploading: false })
      }
    })
  },

  _uploadDetailBatch(files, idx, uploaded) {
    if (idx >= files.length) {
      const all = (this.data.form.images || []).concat(uploaded)
      this.setData({ 'form.images': all, uploading: false })
      wx.showToast({ title: `已上传 ${uploaded.length} 张`, icon: 'success' })
      return
    }
    const cloudPath = `products/${Date.now()}-${Math.random().toString(36).substr(2)}-${idx}.jpg`
    wx.compressImage({
      src: files[idx],
      quality: 80,
      success: (c) => wx.cloud.uploadFile({ cloudPath, filePath: c.tempFilePath, success: r => { uploaded.push(r.fileID); this._uploadDetailBatch(files, idx + 1, uploaded) }, fail: () => this._uploadDetailBatch(files, idx + 1, uploaded) }),
      fail: () => wx.cloud.uploadFile({ cloudPath, filePath: files[idx], success: r => { uploaded.push(r.fileID); this._uploadDetailBatch(files, idx + 1, uploaded) }, fail: () => this._uploadDetailBatch(files, idx + 1, uploaded) })
    })
  },

  removeDetailImage(e) {
    const idx = e.currentTarget.dataset.index
    const list = (this.data.form.images || []).slice()
    list.splice(idx, 1)
    this.setData({ 'form.images': list })
  },
```

- [ ] **Step 6: 修改 saveProduct 写入新字段 (line 106-131)**

原：
```js
  saveProduct() {
    const { name, price, unit, image_url } = this.data.form
    if (!name.trim()) {
      wx.showToast({ title: '请输入产品名称', icon: 'none' }); return
    }
    const priceNum = parseFloat(price)
    if (isNaN(priceNum) || priceNum <= 0) {
      wx.showToast({ title: '请输入有效价格', icon: 'none' }); return
    }

    this.setData({ saving: true })
    const data = { name: name.trim(), price: priceNum, unit: unit.trim() || '个', image_url: image_url || '' }

    const op = this.data.editId
      ? updateProduct(this.data.editId, data)
      : addProduct(data)

    op.then(() => {
      this.setData({ saving: false, showModal: false })
      wx.showToast({ title: '保存成功', icon: 'success' })
      this.loadProducts()
    }).catch(() => {
      this.setData({ saving: false })
      wx.showToast({ title: '保存失败', icon: 'error' })
    })
  },
```

改为：
```js
  saveProduct() {
    const { name, price, unit, image_url, images, desc_intro, desc_taste, desc_ingredients, desc_calorie, desc_method, desc_shelf_life } = this.data.form
    if (!name.trim()) {
      wx.showToast({ title: '请输入产品名称', icon: 'none' }); return
    }
    const priceNum = parseFloat(price)
    if (isNaN(priceNum) || priceNum <= 0) {
      wx.showToast({ title: '请输入有效价格', icon: 'none' }); return
    }

    const description = {
      intro: desc_intro || '',
      taste: desc_taste || '',
      ingredients: desc_ingredients || '',
      calorie: desc_calorie || '',
      method: desc_method || '',
      shelfLife: desc_shelf_life || ''
    }
    const totalLen = Object.values(description).reduce((s, v) => s + v.length, 0)
    if (totalLen > 1000) {
      wx.showToast({ title: '描述总字数超过 1000', icon: 'none' })
      return
    }

    this.setData({ saving: true })
    const data = {
      name: name.trim(),
      price: priceNum,
      unit: unit.trim() || '个',
      image_url: image_url || '',
      images: images || [],
      description: JSON.stringify(description)
    }

    const op = this.data.editId
      ? updateProduct(this.data.editId, data)
      : addProduct(data)

    op.then(() => {
      this.setData({ saving: false, showModal: false })
      wx.showToast({ title: '保存成功', icon: 'success' })
      this.loadProducts()
    }).catch(() => {
      this.setData({ saving: false })
      wx.showToast({ title: '保存失败', icon: 'error' })
    })
  },
```

- [ ] **Step 7: 语法检查**

Run: `node --check miniprogram/pages/admin/products.js`
Expected: 无输出（通过）

- [ ] **Step 8: Commit**

```bash
git add miniprogram/pages/admin/products.js
git commit -m "feat(admin/products): 表单支持多图上传与 6 段文字描述"
```

---

## Task 7: 店长端 products.wxml 表单 UI 扩展

**Files:**
- Modify: `miniprogram/pages/admin/products.wxml`

- [ ] **Step 1: 在单位输入后追加详情区**

定位：当前文件 line 55-58 (单位 form-item) 与 line 59 (modal-actions) 之间。

在 line 58 后、line 59 前插入：

```xml
    <view class="form-item">
      <view class="form-label">详情图（最多 6 张）</view>
      <view class="detail-images">
        <view wx:for="{{form.images}}" wx:key="*this" class="detail-image-item">
          <image src="{{item}}" mode="aspectFill" />
          <view class="detail-image-remove" catchtap="removeDetailImage" data-index="{{index}}">×</view>
        </view>
        <view wx:if="{{form.images.length < 6}}" class="detail-image-add" bindtap="chooseDetailImages">
          <text class="upload-icon">+</text>
        </view>
      </view>
      <view wx:if="{{uploading}}" class="upload-loading">上传中...</view>
    </view>

    <view class="form-label" style="margin-top: 24rpx;">商品介绍</view>
    <view class="desc-form">
      <view class="desc-field">
        <text class="desc-field-label">简介</text>
        <textarea class="desc-field-input" maxlength="100" value="{{form.desc_intro}}" bindinput="onDescInput" data-field="desc_intro" placeholder="不超过 100 字" />
      </view>
      <view class="desc-field">
        <text class="desc-field-label">口味</text>
        <textarea class="desc-field-input" maxlength="100" value="{{form.desc_taste}}" bindinput="onDescInput" data-field="desc_taste" placeholder="不超过 100 字" />
      </view>
      <view class="desc-field">
        <text class="desc-field-label">原材料</text>
        <textarea class="desc-field-input" maxlength="100" value="{{form.desc_ingredients}}" bindinput="onDescInput" data-field="desc_ingredients" placeholder="不超过 100 字" />
      </view>
      <view class="desc-field">
        <text class="desc-field-label">热量估算</text>
        <textarea class="desc-field-input" maxlength="100" value="{{form.desc_calorie}}" bindinput="onDescInput" data-field="desc_calorie" placeholder="不超过 100 字" />
      </view>
      <view class="desc-field">
        <text class="desc-field-label">制作方法</text>
        <textarea class="desc-field-input" maxlength="100" value="{{form.desc_method}}" bindinput="onDescInput" data-field="desc_method" placeholder="不超过 100 字" />
      </view>
      <view class="desc-field">
        <text class="desc-field-label">保质期</text>
        <textarea class="desc-field-input" maxlength="100" value="{{form.desc_shelf_life}}" bindinput="onDescInput" data-field="desc_shelf_life" placeholder="不超过 100 字" />
      </view>
    </view>
```

- [ ] **Step 2: 验证 wxml 节点数变化**

Run: `grep -c "<view" miniprogram/pages/admin/products.wxml`
Expected: 比之前大（说明确实插入了内容）

- [ ] **Step 3: Commit**

```bash
git add miniprogram/pages/admin/products.wxml
git commit -m "feat(admin/products): 表单 UI 添加详情图与 6 段描述"
```

---

## Task 8: 店长端 products.wxss 样式扩展

**Files:**
- Modify: `miniprogram/pages/admin/products.wxss`

- [ ] **Step 1: 追加详情图与描述表单样式**

在文件末尾追加：

```css
/* 详情图多图上传 */
.detail-images {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 16rpx;
}

.detail-image-item {
  position: relative;
  width: 180rpx;
  height: 180rpx;
  border-radius: 12rpx;
  overflow: hidden;
  background-color: #f0f0f0;
}

.detail-image-item image {
  width: 100%;
  height: 100%;
}

.detail-image-remove {
  position: absolute;
  top: 4rpx;
  right: 4rpx;
  width: 40rpx;
  height: 40rpx;
  line-height: 36rpx;
  text-align: center;
  background: rgba(0,0,0,0.6);
  color: #fff;
  border-radius: 50%;
  font-size: 28rpx;
}

.detail-image-add {
  width: 180rpx;
  height: 180rpx;
  border: 2rpx dashed #ddd;
  border-radius: 12rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #f9f9f9;
}

.detail-image-add:active {
  background-color: #f0f0f0;
}

/* 描述表单 */
.desc-form {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
  margin-top: 16rpx;
  margin-bottom: 32rpx;
}

.desc-field {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.desc-field-label {
  font-size: 26rpx;
  color: #666;
}

.desc-field-input {
  width: 100%;
  min-height: 100rpx;
  padding: 16rpx 20rpx;
  border: 1rpx solid #ddd;
  border-radius: 10rpx;
  font-size: 28rpx;
  background-color: #fff;
  box-sizing: border-box;
}
```

- [ ] **Step 2: Commit**

```bash
git add miniprogram/pages/admin/products.wxss
git commit -m "style(admin/products): 详情图与描述表单样式"
```

---

## Task 9: 全量回归 + 验证

**Files:**
- 无（仅跑命令）

- [ ] **Step 1: 所有 JS 语法检查**

Run:
```bash
node --check cloudfunctions/getProductDetail/index.js \
       miniprogram/pages/user/product-detail.js \
       miniprogram/pages/user/index.js \
       miniprogram/pages/admin/products.js
```
Expected: 全部无输出（通过）

- [ ] **Step 2: JSON 合法性检查**

Run: `node -e "['miniprogram/app.json','miniprogram/pages/user/product-detail.json'].forEach(p => JSON.parse(require('fs').readFileSync(p)))"`
Expected: 无输出（通过）

- [ ] **Step 3: WXML 结构快速扫描**

Run: `grep -c "form.desc_" miniprogram/pages/admin/products.wxml`
Expected: 6（6 个 textarea 各引用一次 desc_* 字段）

- [ ] **Step 4: 既有测试仍通过**

Run:
```bash
node tests/order-short-id-test.js
node tests/phone-utils-test.js
node tests/menu-draft-state-test.js
node tests/menu-date-state-test.js
```
Expected: 每个都打印 `[TEST_SUCCESS]`（注：order-short-id-test.js 可能在 commit 8b489a5 时被删；如果已删，跳过这条）

- [ ] **Step 5: git status 干净**

Run: `git status`
Expected: 无未提交修改（除 initDb/index.js 那个无关 unstaged 项，那是历史遗留）

- [ ] **Step 6: 报告**

输出：
- commit 列表（`git log --oneline` 从 a3ee187 起）
- 改动文件清单
- 手动验证提示（用户需在开发者工具中：上传云函数 `getProductDetail`、点菜品进详情、新建产品填 6 段 + 多图）

---

## Self-Review

**1. Spec coverage:**
- ✅ 数据模型（products.images / products.description）— Task 1, 6
- ✅ 6 段固定字段（intro/taste/ingredients/calorie/method/shelfLife）— Task 6 (form 字段), 7 (wxml), 5 (用户展示)
- ✅ 字符限制（每段 100 / 总量 1000）— Task 6 (onDescInput, saveProduct)
- ✅ 最多 6 张图 — Task 6 (chooseDetailImages), 7 (wx:if length < 6)
- ✅ JSON 字符串存 — Task 6 (JSON.stringify), 1 (JSON.parse), 2 (setData 解析)
- ✅ getProductDetail 单条查询 — Task 1
- ✅ 5 分钟缓存 — Task 2
- ✅ 整行可点击 — Task 4
- ✅ 老数据兼容 — Task 5 (wx:if 全不命中时显示"暂无详情"), 1 (images [] 兜底, description {} 兜底)
- ✅ 移动端 UI 风格 — Task 5 (Apple-like 风格)

**2. Placeholder scan:** 无 TBD / TODO / "类似" / "处理边界"

**3. Type consistency:**
- `productDetail:${id}` 缓存 key — Task 2 内部一致
- `desc_intro/taste/ingredients/calorie/method/shelf_life` 字段名 — Task 6 (data), 7 (wxml) 一致
- `description.intro/taste/...` 解析后 key — Task 1 (parse 后对象), 5 (wxml 引用) 一致
- `images: string[]` — Task 1 (返), 5 (wxml swiper 引用), 6 (form.images) 一致
- `hasAnyDesc` — Task 5 wxml 引用 + JS 实现，匹配

无类型不一致问题。
