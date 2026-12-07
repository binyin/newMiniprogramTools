# 用户端 ± 数量按钮热区加大 设计文档

## 目标

解决用户端菜品行 +/- 数量按钮「不容易选中」的问题。仅加宽触摸热区，不改按钮视觉。

## 范围

仅修改 `miniprogram/pages/user/index.wxss`，不动 WXML/JS/其他页面。

## 现状

**WXML (`pages/user/index.wxml:54-58`)**:
```xml
<view class="item-right" wx:if="{{orderMode === 'order'}}">
  <view class="counter-btn minus {{item.disabled ? 'disabled' : ''}}" bindtap="decrease" data-index="{{index}}">－</view>
  <text class="counter-num {{item.disabled ? 'disabled' : ''}}" bindtap="editQty" data-index="{{index}}">{{item.qty || 0}}</text>
  <view class="counter-btn plus {{item.disabled ? 'disabled' : ''}}" bindtap="increase" data-index="{{index}}">＋</view>
</view>
```

**WXSS (`pages/user/index.wxss:243-283`)**:
- `.counter-btn` 视觉直径 60rpx × 60rpx
- `.counter-num` 最小宽度 40rpx
- `.item-right` `gap: 16rpx`
- 触摸热区等于视觉大小 60×60rpx，约 12pt 物理像素——偏小，不易精准点中

**browse 模式 (`index.wxml:59-61`)** 的 `contact-btn` 同理存在命中偏小问题，一并修复。

## 设计

采用 **CSS `::before` 透明扩展热区** 方案：保持按钮视觉 (60rpx 圆点、橙渐变、字号) 不变，用绝对定位的伪元素撑大命中区。

### 改动位置

仅 `miniprogram/pages/user/index.wxss`，新增一段（紧贴 `.counter-btn` 现有定义之后）：

```css
.counter-btn {
  position: relative;             /* 启用伪元素 */
  width: 60rpx;
  height: 60rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 36rpx;
  font-weight: 400;
  border-radius: 50%;
}
.counter-btn::before {
  content: '';
  position: absolute;
  inset: -16rpx;                  /* 四周各扩 16rpx */
}
```

contact-btn 的扩展同步加一段（紧贴 `.contact-btn` 现有定义之后）：

```css
.contact-btn {
  position: relative;
  ...
}
.contact-btn::before {
  content: '';
  position: absolute;
  inset: -16rpx;
}
```

### 热区几何

| 维度 | 改动前 | 改动后 |
|---|---|---|
| 视觉直径 | 60rpx | 60rpx（不变） |
| 触摸热区 | 60rpx × 60rpx | 92rpx × 92rpx |
| + 增长 | — | +32rpx（各边 +16rpx） |

### 重叠分析

- `gap: 16rpx` 相邻元素中心距 = 60+16 = 76rpx
- 两侧各扩 16rpx 后，两按钮伪元素边缘相距 = 76-60-32 = -16rpx
- 即两按钮的热区会有 ~16rpx 的重叠——这是 **预期行为**，用户点击两者之间空白时本就不确定意图，扩展后的热区让"几乎点 +"也能命中 +；与原生 iOS/Android stepper 控件行为一致

### 不改 .counter-num

数字框当前是 `<text>`，点它会触发 `editQty`（弹数量输入弹窗）。`min-width: 40rpx` 在中文用户手指下也偏小，但用户原话是「+ / -」不易点，未提及数字框，保持现状。

## 影响

- 仅前端样式
- 不动 JS / WXML / 云函数 / 数据库
- 不引入新依赖
- 对历史数据无影响

## 验证

1. `git diff miniprogram/pages/user/index.wxss` 核对改动只涉及 `.counter-btn` 与 `.contact-btn`
2. 微信开发者工具重新编译
3. 手动进入菜品页面，分别点击 + / - 圆点外围 16rpx 范围，期望都触发数量增减

## 提交策略

单一 commit：

```
style(user/index): 加大 +/- 与联系按钮的触摸热区
```

文件变更：`miniprogram/pages/user/index.wxss` (+约 12 行)
