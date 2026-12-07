# Share Page 视觉重设计 - 低饱和暖灰风

**Date:** 2026-06-29
**Status:** Draft

## 背景与目标

`pages/share` 分享配置页当前采用"纯黑底 + 白字 + 反色选中"的极简风格，对比度过强，长时间注视容易视觉疲劳。同时与项目内的 `pages/settings`（已在使用 iOS 风格低饱和暖灰）视觉风格脱节。

本次调整目标：
1. 背景从 `#000000` 改为带顶部微渐变的 `#1C1C1E` 系低饱和暖灰（对齐设置页卡片色）
2. 选中态从"纯白反色"改为 iOS 风格 `#0A84FF` 蓝边框 + 浅蓝底（对齐设置页 role-item.selected）
3. 5-6 个声音时维持横向滑动布局（不改交互）

## 范围

仅 `pages/share/` 目录下的样式与最简结构改动：
- `pages/share/share.wxss`（主要改动）
- `pages/share/share.wxml`（仅 checkbox 内部加对勾）
- 不改 `pages/share/share.js` 业务逻辑
- 不改 `pages/index`、`pages/settings`、云函数、`share-query.ts`

## 设计规范

### 颜色 token

| 元素 | 现状 | 改为 | 参照 |
|------|------|------|------|
| `page` 背景 | `#000000` | `linear-gradient(to bottom, #1C1C1E 0%, #000000 60px)` | settings.wxss `page` |
| `container` 背景 | `#000000` | 透明（继承 page 渐变） | 简化层级 |
| 主文字 | `#FFFFFF` | `#FFFFFF` 保留 | 通用 |
| 副文字 | `rgba(255,255,255,0.35)` | `rgba(235,235,245,0.55)` | iOS 二级灰 |
| 占位文字 | `rgba(255,255,255,0.15)` | `rgba(235,235,245,0.30)` | iOS 三级灰 |
| 中央输入卡片 | 透明（黑底白字） | `#1C1C1E` 卡片 + 24rpx 圆角 + 32rpx padding | settings `card` |
| `control-panel` | `rgba(255,255,255,0.03)` | `#1C1C1E` | settings `card` |
| `voice-item` 背景 | `rgba(255,255,255,0.05)` | `#2C2C2E` | settings `role-item` |
| `voice-item` 文字 | `rgba(255,255,255,0.6)` | `#8E8E93` | iOS 三级灰 |
| **`voice-item.active`** | **纯白反色** | **`#0A84FF` 1px solid 边框 + `rgba(10,132,255,0.15)` 浅蓝底 + 文字 `#FFFFFF` 加粗 500** | settings `role-item.selected` |
| `checkbox-row.disabled` opacity | `0.2` | `0.35` | 更可辨 |
| `checkbox` 边框 | `rgba(255,255,255,0.3)` | `rgba(235,235,245,0.4)` | 增强对比 |
| **`checkbox.checked`** | **纯白填充无对勾** | **`#0A84FF` 背景 + 内置白色对勾** | iOS Toggle 风格 |
| `share-btn` | 白底黑字 | 白底黑字保留 | CTA 不动 |
| `hint` 文字 | `rgba(255,255,255,0.25)` | `rgba(235,235,245,0.40)` | iOS 三级灰 |

### 声音布局（5-6 个场景）

- 维持 `scroll-view scroll-x` + `white-space: nowrap` 横向滑块
- 每个 `voice-item` 宽度 `auto`，最小宽度 144rpx（防止过窄）
- 滑块宽度溢出时 `scroll-x` 自动横向滚动，无需新代码
- 可选增强：滑块左右两端加 `linear-gradient` 渐隐遮罩提示可滑动（v1 不做）

### 复选框结构变更

- `share.wxml` 中 `.checkbox` 内加 `<view class="checkmark" wx:if="{{allowSave}}">✓</view>`
- `.checkmark` 样式：position absolute 居中，白色 12px 字号

## 涉及文件

1. `pages/share/share.wxss` —— 主要颜色/选中态调整
2. `pages/share/share.wxml` —— checkbox 内部加对勾元素
3. `pages/share/share.js` —— 无改动
4. 不改 settings / index / cloudfunctions / share-query.ts

## 不动

- 业务逻辑（`onSelectVoice` / `onToggleAllowSave` / `onShareAppMessage`）
- 4 个角色稳定性规则
- share-query.ts 解析逻辑
- voice-manager 云函数

## 验收清单

- [ ] share 页背景非纯黑，整体为 `#1C1C1E` 灰系 + 顶部 60px 渐变
- [ ] 中央输入框在 `#1C1C1E` 卡片内（非裸 textarea）
- [ ] 选中的 voice-item 是 `#0A84FF` 蓝边框 + 浅蓝底，文字白色加粗
- [ ] 选中的 checkbox 是 `#0A84FF` 蓝底 + 白色 ✓ 对勾
- [ ] 5-6 个声音时横向可滑动，无截断
- [ ] 默认音色时复选框置灰（opacity 0.35）且不可点
- [ ] 整体与设置页 `#1C1C1E` / `#2C2C2E` / `#0A84FF` 三色一致
- [ ] 在常见尺寸（iPhone SE / 标准 / Plus）上无视觉破损
- [ ] share.js 无任何改动（git diff 仅含 wxml + wxss）

## 风险

- 渐变背景在低端机上首次渲染可能略慢 → 渐变只 60px，可忽略
- 选中态从纯白改为蓝色：极少数强对比需求用户可能觉得"不够醒目" → CTA（share-btn）仍保留纯白高对比
- 复选框加内嵌对勾：增加 1 个 view 节点，影响极小
