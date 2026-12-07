# 设置页角色网格合并 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把内置角色和用户自定义角色合并到同一网格平铺显示，内置角色不可删除。

**Architecture:** 在 `loadCustomRoles()` 内部生成统一的 `allRoles` 数组（内置在前、自定义在后），WXML 用单一 `wx:for="{{allRoles}}"` 平铺渲染，删除按钮用 `wx:if` 条件渲染仅自定义项可见。事件处理逻辑（`onRoleSelect`、`onDeleteCustomRole`）不变。

**Tech Stack:** 微信小程序原生 WXML/JS, 无新依赖

## Global Constraints

- ts 模块化，一个文件聚焦一个功能，单个函数不超过 40 行
- 禁止任何硬编码，优先用云配置
- 所有用户业务操作必须有日志记录
- 所有错误必须有日志，且日志包含错误的上下文
- 完成即提交 git
- AGENTS.md 规则: UI 修改走 patch_ui 分支，但本任务已确认方案

---

## File Structure

| 文件 | 操作 | 职责 |
|------|------|------|
| `pages/settings/settings.js` | 修改 | `loadCustomRoles` 内增加 `allRoles` 合并逻辑 |
| `pages/settings/settings.wxml` | 修改 | 改用单一 `wx:for="{{allRoles}}"` 平铺渲染，移除 custom-roles-section 分组 |
| `pages/settings/settings.wxss` | 不动 | 现有 `.role-item`、`.selected`、`.delete-btn` 样式足够复用 |

---

## Task 1: settings.js 生成 allRoles

**Files:**
- Modify: `pages/settings/settings.js:139-162`（`loadCustomRoles` 方法）

- [ ] **Step 1: 修改 `loadCustomRoles` 生成 `allRoles`**

将 `pages/settings/settings.js` 中的 `loadCustomRoles` 方法整体替换为：

```js
  async loadCustomRoles() {
    try {
      logger.debug('Settings', 'loadCustomRoles start')
      const { voices } = await loadCustomVoicesWithLimit()
      const displayRoles = voices.map(r => ({
        ...r,
        displayName: truncateRoleNameForDisplay(r.name)
      }))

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

      logger.debug('Settings', 'loadCustomRoles success', { count: displayRoles.length, limit })
      this.setData({
        customRoles: displayRoles,
        allRoles: [...builtInRoles, ...customDisplayRoles],
        customRoleCount: displayRoles.length,
        customRoleLimit: limit
      })
    } catch (e) {
      logger.error('Settings', 'loadCustomRoles', e, { })
    }
  }
```

要点：
- 保留 `customRoles` 字段不变（虽然 wxml 不再使用，避免影响其他模块意外读取）
- 新增 `allRoles`：内置在前、自定义在后
- 保留 `customRoleCount` / `customRoleLimit`（"添加"按钮的剩余配额仍要用）

- [ ] **Step 2: 在 `data` 初始值中加 `allRoles` 兜底**

修改 `pages/settings/settings.js` 的 `data` 块（约第 10-38 行），在 `customRoles: []` 之后增加一行：

```js
    roles: VOICE_ROLES,
    customRoles: [],
    allRoles: VOICE_ROLES.map(r => ({
      id: r.id,
      name: r.name,
      style: r.style,
      icon: r.icon,
      isBuiltIn: true
    })),
    selectedRoleId: DEFAULT_ROLE_ID,
```

- [ ] **Step 3: 提交**

```bash
git add pages/settings/settings.js
git commit -m "feat(settings): loadCustomRoles 生成 allRoles 合并数组"
```

---

## Task 2: settings.wxml 改为单一网格平铺

**Files:**
- Modify: `pages/settings/settings.wxml:45-100`（"模块二：声音角色选择" 整段）

- [ ] **Step 1: 替换声音角色 section 的模板**

将 `pages/settings/settings.wxml` 第 45-100 行（"模块二：声音角色选择" 整个 `<view class="setting-section">`）整体替换为：

```xml
  <!-- 模块二：声音角色选择 -->
  <view class="setting-section">
    <text class="section-title">声音角色</text>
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

      <!-- 添加角色按钮 -->
      <view class="add-role-section">
        <view class="divider"></view>
        <view class="add-role-btn" bindtap="onShowAddRoleModal">
          <text class="add-icon">+</text>
          <text class="add-text">添加自定义角色</text>
          <text class="quota-text">剩余{{customRoleLimit - customRoleCount}}个</text>
        </view>
      </view>
    </view>
  </view>
```

要点：
- 删除原来的 `custom-roles-section` 包裹、sub-title、独立分隔线
- 删除按钮用 `wx:if="{{!item.isBuiltIn}}"` 条件渲染，仅自定义项显示
- 删除按钮用 `catchtap` 而非 `bindtap`，阻止冒泡到外层 `onRoleSelect`
- `style` 字段对自定义角色为空，用 `wx:if="{{item.style}}"` 隐藏该 `<text>` 节点

- [ ] **Step 2: 提交**

```bash
git add pages/settings/settings.wxml
git commit -m "feat(settings): 声音角色合并到同一网格平铺,内置无删除按钮"
```

---

## Task 3: 真机/模拟器冒烟测试

**Files:**
- 不修改文件，仅运行微信开发者工具

- [ ] **Step 1: 在微信开发者工具中编译并预览**

1. 打开微信开发者工具，载入本项目
2. 等待编译完成，确认无报错
3. 进入"设置"页面

Expected:
- 顶部"会员中心"卡片显示正常
- "声音角色"section 显示一个网格，包含内置角色"小晓"（图标 🌙，无删除按钮）
- 如果当前账号没有自定义角色，网格中只有"小晓"一项

- [ ] **Step 2: 验证选中样式一致性**

点击"小晓"卡片，确认：
- 卡片边框变为蓝色（`.selected` 样式）
- 无任何错误弹窗

如果有自定义角色，点击自定义角色卡片，确认：
- 同样出现蓝色边框
- 视觉样式与点击"小晓"完全一致

- [ ] **Step 3: 验证删除按钮仅自定义项显示**

观察网格中所有项：
- 内置角色"小晓"右上角**没有**"✕"删除按钮
- 自定义角色右上角**有**"✕"删除按钮

点击自定义角色的"✕"按钮：
- 弹出确认框："确定要删除 XXX 吗？"
- 取消后网格不变
- 点击确认后角色从网格消失，并出现"删除成功"toast

- [ ] **Step 4: 验证删除按钮不冒泡触发选中**

在网格中点击自定义角色的"✕"按钮（不是卡片本身）：
- 仅弹出删除确认框
- **不会**触发 `selectedRoleId` 改变（用 DevTools 查看 storage 中 `selectedRoleId` 不变）

- [ ] **Step 5: 验证添加角色流程**

点击网格下方的"+ 添加自定义角色"按钮：
- 弹出"声纹使用授权"弹窗
- 勾选同意后弹出"添加自定义角色"弹窗
- 完成录音 + 命名 + 上传，新自定义角色出现在网格末尾
- 新角色右上角有"✕"删除按钮
- 新角色可被选中并有蓝色边框

---

## 自检

- 规格覆盖：
  - 合并到同一网格平铺 → Task 1 (data) + Task 2 (wxml)
  - 内置角色不能删除 → Task 2 (wx:if 条件)
  - 选中样式一致 → Task 2 (统一 `.role-item.selected`)
  - 数据顺序内置在前自定义在后 → Task 1 (数组拼接顺序)
  - 事件冒泡安全 → Task 2 (catchtap)
- 占位符扫描：无 TBD / TODO
- 类型一致性：`allRoles` 形状（`id/name/style/icon/isBuiltIn` + 自定义项 `rawId`）在 Task 1 定义与 Task 2 使用一致