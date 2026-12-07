# 商品详情页 设计文档

## 目标

为每个产品提供结构化详情页：
- **多图轮播**（最多 6 张）
- **6 段固定文字**（简介 / 口味 / 原材料 / 热量估算 / 制作方法 / 保质期）

店长端在产品管理页编辑，用户端在首页点菜品进入详情页。

## 设计原则

1. **首页菜单保持轻量** — `getMenuByDate` 不拉 `images` / `description`，首页不渲染这两个字段
2. **详情按需加载** — 用户点进详情时调 `getProductDetail` 云函数，仅这一刻取大字段
3. **缓存避免重复请求** — 同一菜品 5 分钟内二次进入走本地缓存
4. **零迁移、零补偿** — 老产品 `images` / `description` 字段缺失正常，前端 `?? []` / `?? '{}'` 兜底；店长端覆盖时新写
5. **KISS** — JSON 字符串存 description，前端 JSON.parse；不引入嵌套对象存储

## 数据模型

**`products` 集合新增 2 个字段**（与现有字段共存）：

```js
{
  // 已有
  name: String,          // 必填
  price: Number,         // 必填
  unit: String,          // 默认 '个'
  image_url: String,     // 单张缩略图（首页/列表用），保留兼容
  // 新增
  images: String[],      // 详情页横滑图，fileID 数组；最多 6 张；为空时 []
  description: String    // JSON 字符串；解析为 { intro, taste, ingredients, calorie, method, shelfLife }
}
```

**`description` 解析后结构**（6 段，每段 1-100 字）：

```js
{
  intro: String,         // 简介
  taste: String,         // 口味
  ingredients: String,   // 原材料
  calorie: String,       // 热量估算
  method: String,        // 制作方法
  shelfLife: String      // 保质期
}
```

任意段为空字符串时该行不渲染。

## 关键设计决策

| 决策 | 选择 | 理由 |
|---|---|---|
| description 存储 | JSON 字符串 | 6 个独立字段也能用，但 JSON 更紧凑；解析代价可忽略 |
| 字符限制 | 每段 ≤ 100 字（前端硬限制）+ 6 段总计 ≤ 1000 字（云端松判断）| 前端体验好，云端防爆库 |
| 图片数量 | 最多 6 张 | 用户指定 |
| 图片上传 | `wx.chooseMedia` 一次性选完 + `count: 6` | 微信原生支持 |
| 详情数据源 | `getProductDetail` 单条查询 | 用户指定（理由：菜单数据已下发不重复） |
| 缓存 | `wx.setStorageSync('productDetail:'+id, {data, ts})`，5 分钟 | 同菜品重复进入秒开 |
| 进入方式 | 整行可点击 `bindtap="goDetail"` | 用户指定 |
| 老数据兼容 | `images ?? []`、`description ?? '{}'` → 解析失败 `{}` | 不写迁移脚本 |
| `image_url` 是否保留 | 保留 | 仍用于首页/列表缩略图，与 `images[0]` 不必相同（封面图自由选） |

## 改动范围

### 新增文件

- `cloudfunctions/getProductDetail/index.js` — 单条详情云函数
- `miniprogram/pages/user/product-detail.js`
- `miniprogram/pages/user/product-detail.wxml`
- `miniprogram/pages/user/product-detail.wxss`
- `miniprogram/pages/user/product-detail.json` — 空配置即可

### 修改文件

- `miniprogram/pages/admin/products.wxml` — 表单加多图上传区 + 6 段文本输入
- `miniprogram/pages/admin/products.wxss` — 新增样式
- `miniprogram/pages/admin/products.js` — 多图选择 / 上传 / 状态管理
- `miniprogram/pages/user/index.wxml` — 菜单项加 `bindtap="goDetail" data-id`
- `miniprogram/pages/user/index.js` — 新增 `goDetail` 跳转函数
- `miniprogram/app.json` — 注册 `pages/user/product-detail`
- `cloudfunctions/getProductDetail/package.json` — 自动（目录新建即生效）

### 不动

- `getMenuByDate` / `createOrder` 等云函数 — `products` 集合的 `images` / `description` 不参与订单流程
- `active_menu` 集合 — 菜单条目只引用 `product_id`，详情字段由 `products` 携带
- `initDb` — 不动 schema；新字段由前端写入
- `getProductDetail` 不写 admin 鉴权（产品池对店长可见，但用户端首页也能跳；非敏感字段，可读即可）

## API 设计

### `getProductDetail` 云函数

**入参**：`{ productId: String }`

**返**：
```js
{
  success: true,
  data: {
    _id: String,
    name: String,
    price: Number,
    unit: String,
    image_url: String,    // 首页用缩略图，可能为 ''
    images: String[],     // 详情图，[] 兜底
    description: {        // 解析后对象，{} 兜底
      intro, taste, ingredients, calorie, method, shelfLife
    }
  }
}
```

**失败**：`{ success: false, message: 'product not found' }`（不区分"无权限"，因为产品对所有用户可见）

## 前端页面

### 用户端 `pages/user/product-detail`

**onLoad(options)**：
- 取 `options.id`
- 先查本地缓存 `productDetail:${id}`，5 分钟内 → 直接 `setData` 渲染
- 缓存 miss → `wx.cloud.callFunction({ name: 'getProductDetail', data: { productId: id } })` → 写入缓存 → `setData`
- 失败 toast

**WXML 结构**：
```xml
<scroll-view scroll-y>
  <!-- 图片横滑（仅当 images.length > 0） -->
  <swiper wx:if="{{images.length > 0}}" indicator-dots autoplay="{{false}}" circular>
    <swiper-item wx:for="{{images}}" wx:key="*this">
      <image src="{{item}}" mode="aspectFill" />
    </swiper-item>
  </swiper>
  <view wx:else class="hero-placeholder">暂无图片</view>

  <!-- 基础信息（始终显示） -->
  <view class="basic-info">
    <text class="name">{{name}}</text>
    <text class="price">¥{{price}} / {{unit}}</text>
  </view>

  <!-- 6 段文字（仅对应段非空时显示） -->
  <view class="desc-section">
    <view wx:if="{{desc.intro}}" class="desc-row">
      <text class="desc-label">简介</text>
      <text class="desc-value">{{desc.intro}}</text>
    </view>
    <view wx:if="{{desc.taste}}" class="desc-row">...</view>
    <view wx:if="{{desc.ingredients}}" class="desc-row">...</view>
    <view wx:if="{{desc.calorie}}" class="desc-row">...</view>
    <view wx:if="{{desc.method}}" class="desc-row">...</view>
    <view wx:if="{{desc.shelfLife}}" class="desc-row">...</view>
  </view>

  <view wx:if="{{images.length === 0 && !hasAnyDesc}}" class="empty-desc">暂无详情</view>
</scroll-view>
```

**WXSS 风格**：
- `.hero-placeholder` 200rpx 灰色背景，居中文字
- `.desc-label` 28rpx / 600 / 颜色 #86868b / 宽度 160rpx
- `.desc-value` 28rpx / 颜色 #1d1d1f / 行高 1.7
- `.desc-row` 上下内边距 16rpx，分段间 24rpx
- `.empty-desc` 居中灰色文字「暂无详情」

### 店长端 `pages/admin/products`

**表单新增**：
- **商品图片（多图）**：现有 `image_url` 字段保留为封面缩略图 + 新增 `images[]` 字段详情页用
  - 实际简化为：**单图** `image_url` 仍用于列表缩略图；**多图** `images[]` 仅详情页用
  - 表单区：缩略图（保留）+ 详情图（新增，可上传 0-6 张）
- **6 段文字**（每段一个 textarea 标签 + 输入框 + 实时字数 `0/100`）：
  - 简介 / 口味 / 原材料 / 热量估算 / 制作方法 / 保质期
  - 超过 100 字高亮红色，保存时校验拒绝

**`onSave` 流程改动**：
```js
const description = {
  intro: form.desc_intro || '',
  taste: form.desc_taste || '',
  ingredients: form.desc_ingredients || '',
  calorie: form.desc_calorie || '',
  method: form.desc_method || '',
  shelfLife: form.desc_shelf_life || ''
}
const totalLen = Object.values(description).reduce((s, v) => s + v.length, 0)
if (totalLen > 1000) return toast('总字数超过 1000')
// 单独每段 ≤ 100 在 onDescInput 时已经限制

const data = {
  name, price, unit,
  image_url,
  images: form.images || [],
  description: JSON.stringify(description)
}
```

**`showEditModal` 回填**：把 `item.description` JSON.parse 后回填到 `form.desc_*` 字段；`item.images` 回填到 `form.images` 数组。

## 边界与容错

1. **产品不存在**：`getProductDetail` 返 `{ success: false }`，前端 toast「商品不存在」并返回上一页
2. **解析失败**：`description` 解析失败 → 当作空对象 `{}`，不报错
3. **图加载失败**：`<image binderror>` 静默忽略，swiper 仍能切换
4. **缓存被手动清空**：5 分钟后自动重查，无副作用
5. **老产品（无 images/description）**：所有 wx:if 全不命中，显示「暂无详情」占位
6. **`image_url` 与 `images[0]` 不一致**：保留各自语义（列表用单图，详情用多图），两者独立

## 测试

- **手动验证**：
  - 店长：上传 3 张图 + 填 6 段文字 → 保存 → 编辑回看值正确
  - 店长：每段超过 100 字 → 红色提示 + 不可保存
  - 用户：首页点菜品 → 详情页图片横滑 + 6 段文字正确显示
  - 用户：再次进入同一菜品 → 瞬间显示（命中缓存）
  - 用户：老菜品（无详情）→ 详情页只有名称/价格 + 「暂无详情」
- **云函数部署**：`getProductDetail` 需 `tcb fn deploy getProductDetail`

## 不在本期

- 详情页分享 / 收藏
- 详情页评论区
- 视频
- 图片拖拽排序（按上传顺序展示足够）
- 价格/单位在详情页可独立编辑
- 描述模板复用（每个产品独立编辑）
