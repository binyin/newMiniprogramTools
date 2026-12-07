# 设置页角色网格合并设计

**日期**: 2026-07-01
**状态**: 待用户复核

## 目标

设置页"声音角色"模块中，把内置角色和用户自定义角色合并到同一网格平铺显示。内置角色不能删除,通过"没有删除按钮"自然区分,所有项选中样式保持一致。

## 当前问题

`pages/settings/settings.wxml` 中:
- 内置角色 (`VOICE_ROLES`) 在 `role-grid` 网格中渲染 (无删除按钮)
- 自定义角色在独立的 `custom-roles-section` 中分组,带 `sub-title` "我的自定义角色" 和分隔线
- 视觉上明显分两块,不符合"放在一起"的产品诉求

## 设计

### 1. 数据模型

合并为一个统一数组 `allRoles`,按"内置优先、自定义在后"顺序排列:

```js
// settings.js data
allRoles: [
  // 内置角色映射后
  { id: 'xiaoxiao', name: '小晓', style: '温柔催眠', icon: '🌙', isBuiltIn: true },
  // 自定义角色映射后
  { id: 'custom_<voiceId>', name: <displayName>, style: '', icon: '🎙️', isBuiltIn: false, rawId: <voiceId> }
]
```

数据来源:
- 内置: `VOICE_ROLES` (来自 `services/voice-role.config.ts`),需映射为统一形状
- 自定义: `loadCustomRoles()` 返回的 `voices`,已经 `truncateRoleNameForDisplay` 处理过 `displayName`,直接用 `displayName` 作为 `name`

### 2. WXML 结构

`pages/settings/settings.wxml` 改造:

```xml
<view class="card role-selection-card">
  <view class="role-grid">
    <view
      wx:for="{{allRoles}}"
      wx:key="id"
      class="role-item {{selectedRoleId === item.id ? 'selected' : ''}}"
      bindtap="onRoleSelect"
      data-id="{{item.id}}"
    >
      <view class="role-icon">
        <text class="icon-main">{{item.icon}}</text>
      </view>
      <text class="role-name">{{item.name}}</text>
      <text class="role-style" wx:if="{{item.style}}">{{item.style}}</text>

      <!-- 删除按钮:仅自定义角色渲染 -->
      <view
        wx:if="{{!item.isBuiltIn}}"
        class="delete-btn"
        catchtap="onDeleteCustomRole"
        data-id="{{item.rawId}}"
        data-name="{{item.name}}"
      >
        <text class="delete-icon">✕</text>
      </view>
    </view>
  </view>

  <!-- 添加自定义角色按钮保留在网格之后 -->
  <view class="add-role-section">
    <view class="divider"></view>
    <view class="add-role-btn" bindtap="onShowAddRoleModal">
      <text class="add-icon">+</text>
      <text class="add-text">添加自定义角色</text>
      <text class="quota-text">剩余{{customRoleLimit - customRoleCount}}个</text>
    </view>
  </view>
</view>
```

要点:
- 单一 `<view class="role-grid">` 容器,内置和自定义项样式完全相同
- 自定义项的 `id` 字段已经是 `custom_<voiceId>` 格式,选中判断 `selectedRoleId === item.id` 直接生效
- 删除按钮用 `wx:if="{{!item.isBuiltIn}}"` 条件渲染,`catchtap` 阻止冒泡
- 自定义角色没有 `style` 字段,用 `wx:if="{{item.style}}"` 隐藏该 `<text>`,不影响布局
- 移除原来的 `custom-roles-section` 包裹、sub-title、独立分隔线

### 3. 事件处理

无需改动:
- `onRoleSelect(e)`: 读 `data-id` 调 `applyVoiceConfig`,对内置和自定义一致
- `onDeleteCustomRole(e)`: 读 `data-id` (custom 项的 `rawId`,即真实 voiceId) 调 `deleteCustomVoice`

### 4. 数据加载改造

`loadCustomRoles()` 改为:

```js
async loadCustomRoles() {
  try {
    const { voices } = await loadCustomVoicesWithLimit()
    const customDisplayRoles = voices.map(r => ({
      id: 'custom_' + r.id,
      rawId: r.id,
      name: truncateRoleNameForDisplay(r.name),
      style: '',
      icon: '🎙️',
      isBuiltIn: false
    }))

    const builtInRoles = VOICE_ROLES.map(r => ({
      id: r.id,
      name: r.name,
      style: r.style,
      icon: r.icon,
      isBuiltIn: true
    }))

    const DEFAULT_CUSTOM_ROLE_LIMIT = 5
    const authData = wx.getStorageSync('auth_data') || {}
    const limit = authData.custom_role_limit || DEFAULT_CUSTOM_ROLE_LIMIT

    this.setData({
      allRoles: [...builtInRoles, ...customDisplayRoles],
      customRoles: voices,             // 保留旧字段,其他逻辑可能仍引用
      customRoleCount: voices.length,
      customRoleLimit: limit
    })
  } catch (e) {
    logger.error('Settings', 'loadCustomRoles', e, {})
  }
}
```

保留 `customRoles` 字段避免改动其它逻辑(目前未发现外部读取,但保险起见)。

### 5. 初始化

`onLoad` / `onShow` 调用链不变,`loadCustomRoles()` 自动生成 `allRoles`。

## 行为契约

- 选中样式: 所有项均用 `.role-item.selected` (蓝色边框),内置和自定义完全一致
- 删除按钮: 仅自定义项显示,内置项绝对无删除入口
- 数据顺序: 内置在前,自定义在后
- 添加按钮位置: 仍在 grid 下方,独立区域

## 不做的事 (YAGNI)

- 不改 `VoiceRole` 接口 (services/voice-role.config.ts)
- 不改 `.role-item` / `.selected` 样式
- 不加"内置"标签、锁图标、徽标等视觉标记
- 不改选中逻辑 (`onRoleSelect` 内部)
- 不改删除逻辑 (`onDeleteCustomRole` 内部)
- 不改添加角色弹窗逻辑

## 风险与边界

1. **删除按钮事件冒泡**: 用 `catchtap` 而非 `bindtap`,确认不会冒泡到 `onRoleSelect`。已验证当前代码就是 `catchtap`。
2. **自定义角色 style 字段为空**: 用 `wx:if="{{item.style}}"` 条件渲染 `<text class="role-style">`,避免空字符串占位。
3. **空状态**: 没有自定义角色时,`allRoles` 只包含内置角色,网格照常工作。

## 涉及文件

- `pages/settings/settings.wxml` — 模板改造 (主要工作量)
- `pages/settings/settings.js` — `loadCustomRoles` 内增加 `allRoles` 计算
- 不需要改动: `.wxss` (现有样式足够复用)、`voice-role.config.ts`、其他服务

## 验证

- 真机/模拟器: 设置页 → 声音角色 section,确认内置和自定义角色在同一网格中平铺显示
- 真机/模拟器: 点击自定义角色删除按钮,确认能弹确认框且不触发 `onRoleSelect`
- 真机/模拟器: 选中内置角色和选中自定义角色,确认选中样式一致 (蓝色边框)
- 真机/模拟器: 添加新自定义角色后,确认新项出现在网格末尾