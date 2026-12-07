# 用户列表图片点击行为统一为跳转商品详情

日期: 2026-09-19

## 背景

用户首页 (`miniprogram/pages/user/index.wxml`) 的菜单项中，点击正文区域会跳转商品详情页 (`/pages/user/product-detail`)，但点击图片会触发微信的全屏图片预览，二者行为不一致。

### 根因
`index.wxml:45` 的 `<image>` 上有 `catchtap="previewImage"`，`catchtap` 会阻止事件冒泡，整行 `bindtap="goDetail"` 不会触发。

## 方案

完全移除列表上的图片预览能力。图片点击事件自然冒泡到父级 `.menu-item` 的 `bindtap="goDetail"`，与点击正文行为一致。

用户仍可在商品详情页通过轮播图查看大图。

## 改动

### 1. `miniprogram/pages/user/index.wxml`
去掉图片的 `catchtap="previewImage"` 及其 `data-url` 属性，保留 `binderror`：

变更前：
```xml
<image wx:if="{{item.image_url}}" class="item-img" src="{{item.image_url}}" mode="aspectFill" catchtap="previewImage" data-url="{{item.image_url}}" binderror="onImageError" data-index="{{index}}" />
```

变更后：
```xml
<image wx:if="{{item.image_url}}" class="item-img" src="{{item.image_url}}" mode="aspectFill" binderror="onImageError" data-index="{{index}}" />
```

### 2. `miniprogram/pages/user/index.js`
删除 `previewImage(e)` 方法（第 215-224 行），移除后变为死代码。

## 不受影响的元素

- 数量按钮 (`+` / `−` / 数量数字) —— 使用 `catchtap`，不影响
- 浏览模式的"联系我"按钮 —— 使用 `catchtap`，不影响
- 图片加载失败 (`onImageError`) —— 保留

## 验证

- 点击商品图片 → 跳转 `/pages/user/product-detail?id=...`
- 点击 `+` / `−` / 数量数字 → 仅触发计数，不跳转
- 浏览模式点击"联系我" → 仅打开联系弹窗，不跳转
- 控制台无 `previewImage` 相关错误