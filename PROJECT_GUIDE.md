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
scripts/check-architecture.js  # 架构守卫（分包注册 / 禁 globalData / 禁跨包 require / 页面路径前缀 / 云实例边界）
scripts/check-package-size.js  # 分包体积守卫（按 packOptions.ignore 统计有效体积，上限 1.8M）
scripts/lib/pack-ignore.js     # 打包忽略规则解析（folder/file/suffix/prefix）
scripts/tests/                 # 守卫自身的回归测试（node --test scripts/tests/*.test.js）
```

### 自建后端（server/）

`server/` 是独立于小程序的 Node.js 服务（NestJS 12 + TypeORM + MySQL + Redis），承接 saygoodlight 原云函数能力，并可被其它工具复用。
- **部署**：Docker Compose 编排后端、MySQL、Redis 三个容器
- **运维手册**：`server/docs/deployment.md`（首次部署 / 发布回滚 / 备份恢复 / 反代 / 排障），备份脚本 `server/scripts/backup-db.sh`
- **一键部署**：`scripts/deploy.sh`（生成 `.env` 与密钥 → 构建 → 起 MySQL/Redis → 迁移 → 种子 → 起 api → 接口验收，幂等可重跑）
- 架构、基础模块、HTTP 接口、数据结构与运维命令见 `server/README.md`。
- 服务通过 `X-App-Id` 做多租户隔离，通过 Bearer token 做登录鉴权；管理端使用 `X-Admin-Token`。
- 本地开发用 `docker compose up -d mysql redis`，建表与种子用 `npm run migration:run` / `npm run seed`。
- 生产部署由 Nginx / Caddy 做 TLS 与反向代理；服务端代码不参与小程序运行。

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
5. 运行 `node scripts/check-architecture.js` 与 `node scripts/check-package-size.js`。
6. 分包内所有页面路径（`navigateTo`/`redirectTo`/`reLaunch`/分享 `path`）必须带 `/packages/{tool}/` 前缀；守卫会拦截漏写前缀的跳转。
7. 新增文件若不该随小程序上传，在 `project.config.json` 的 `packOptions.ignore` 登记（体积守卫与真实打包共用这份清单）。

## Tools in This Collection

1. **成本核算 (onlycost)** — 小微商户成本核算、智能定价与利润模拟；文档选择入口，盈利模拟/产品目录/店面利润三页用分包内自定义底部导航。
2. **OpenCode** — AI agent dev workbench。桌面端作为服务端，手机通过 Tailscale 连接，小程序内嵌 web-view 指向 `http://<host>:4096`。
3. **计重矩阵 (seller)** — 金额/重量互算的计重结算器。
4. **馒头预订 (bread)** — 每日主食预订、AI 接龙解析、库存与收款统计。
5. **Panda睡前故事 (saygoodlight)** — AI 生成睡前故事与语音陪伴；由独立小程序并入，`packages/saygoodlight/runtime/` 自带状态与启动编排，逻辑源码为 TypeScript，`.js` 由 `scripts/transpile-runtime.js` 转译产出（只转译不做类型检查）。
6. **橙馨馒头 (china-order-new)** — 馒头店用户下单与店主后台；由独立小程序并入，`packages/china-order-new/miniprogram/runtime/` 自带运行时状态与云实例。

### 并入型工具约定

- 并入的独立小程序不使用 `App()` 与 `globalData`：状态放分包内 `runtime/state.js`（或 `runtime/store.js`），启动逻辑放 `runtime/bootstrap.js`。
- 页面跳转一律带分包前缀（如 `/packages/saygoodlight/pages/...`），否则小程序找不到页面。
- 云环境各自独立：`saygoodlight` 用默认 `wx.cloud` 实例，`china-order-new` 用 `new wx.cloud.Cloud({ resourceEnv })` 独立实例（默认实例全局只生效一次，不可跨分包混用）。
- 云函数本次不改造不部署；云不可用时只记录日志并降级，不阻断页面渲染。
- 独立工程的 `app.js` 归档到 `legacy/app.js.txt`，`app.json` 保留供脚本读取路由。
- 云函数源码、依赖、编辑器缓存不入库（见 `.gitignore` 与 `packOptions.ignore`）。

## Key Constraints

- **Never publish** to WeChat app store.
- UI language is Chinese (zh-CN)，视觉保持近黑底 + 霓虹描边的赛博朋克风。
- OpenCode 连接走 Tailscale（端口 4096）。
- 原生小程序 `require` 不支持 `.json`，配置必须是纯数据 JS。
