## Project Type

WeChat Mini Program（原生架构）- **private use only**。不要发布到微信；未发布状态下云环境免费。

## Architecture

主包只负责「壳」，工具代码全部按分包隔离，点进去才加载。

```
app.js / app.json / app.wxss   # 全局入口，只初始化日志
pages/index/                   # 主包：最近使用 + 工具目录
packages/{tool}/               # 每个工具一个独立分包；单页 index.*，多页 pages/*
config/tools.js                # 工具注册表（唯一数据源，纯数据）
core/log.js                    # 结构化日志
core/storage.js                # 命名空间存储 createStore()
core/tool-session.js           # 工具资源袋 createToolSession()
core/recent.js                 # 最近使用读写
scripts/check-architecture.js  # 架构守卫
```

### 加载与隔离

- `app.json` 使用 `subPackages` + `lazyCodeLoading: "requiredComponents"`，不配置 `preloadRule`。
- 主包不引用分包；分包之间零引用；不使用 `globalData`。
- 工具存储统一走 `createStore('tool:<id>')`，键形如 `beta:tool:bread:orders`。
- 工具页 `onLoad` 创建 `createToolSession(id)`，`onUnload` 调用 `dispose()`；定时器、请求、监听通过 `session.track/later/every` 注册，返回主页时统一释放。
- 最近使用单独存于 `beta:recent:tools`，由主页维护，不下发给子工具。
- 分包不能声明 tabBar，也不能调用 `wx.switchTab`；多页工具内部用 `wx.redirectTo` 或自定义导航组件（参考 `packages/onlycost/components/tool-tabs`）。

### 新增工具

1. 创建工具分包：单页用 `packages/{tool}/index.{js,json,wxml,wxss}`，多页用 `packages/{tool}/pages/*`。
2. 在 `app.json` 的 `subPackages` 注册 `{ "root": "packages/{tool}", "pages": [...] }`。
3. 在 `config/tools.js` 增加 `{ id, name, icon, desc, page, themeColor }`，`page` 指向入口页，数组顺序即目录顺序。
4. 页面接入 `createToolSession` 与 `createStore`，在 `onUnload` 释放。
5. 运行 `node scripts/check-architecture.js`。

## Tools in This Collection

1. **成本核算 (onlycost)** — 小微商户成本核算、智能定价与利润模拟；文档选择入口，盈利模拟/产品目录/店面利润三页用分包内自定义底部导航。
2. **OpenCode** — AI agent dev workbench。桌面端作为服务端，手机通过 Tailscale 连接，小程序内嵌 web-view 指向 `http://<host>:4096`。
3. **计重矩阵 (seller)** — 金额/重量互算的计重结算器。
4. **馒头预订 (bread)** — 每日主食预订、AI 接龙解析、库存与收款统计。

## Key Constraints

- **Never publish** to WeChat app store.
- UI language is Chinese (zh-CN)，视觉保持近黑底 + 霓虹描边的赛博朋克风。
- OpenCode 连接走 Tailscale（端口 4096）。
- 原生小程序 `require` 不支持 `.json`，配置必须是纯数据 JS。
