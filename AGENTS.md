# AGENTS.md - 贝塔工具箱

## 代码要求
KISS原则
这是工业级应用，禁止任何硬编码，优先用云配置。
完善的错误处理和恢复机制。
所有用户业务操作必须有日志记录。
所有错误必须有日志，且日志包含错误的上下文，能帮助分析问题。

## 必须遵守！
- 每次完成即提交git
- 用中文和我对话
- JS文件不放逻辑，就是中转口，逻辑都在ts文件，用services实现，ts模块化，一个文件聚焦一个功能，单个函数不超过60行。

## PROJECT_GUIDE.md ./PROJECT_GUIDE.md

## References
- [WeChat Mini Program Docs](https://developers.weixin.qq.com/miniprogram/dev/)
- [WeChat Cloud Functions](https://developers.weixin.qq.com/miniprogram/dev/wxcloud/guide/functions/)
- DeepSeek API: `https://api.deepseek.com`
- SiliconFlow API: `https://api.siliconflow.cn`
- 日志规范 ./log-std.md

## 云函数部署铁律
- **单个更新云函数时只更新代码**：用 `tcb fn code update <name> --dir <path>`，**绝对不能用** `tcb fn deploy`。
- `tcb fn code update` 如果目标函数在 `cloudbaserc.json` 中有 `envVariables`，会**覆盖**服务器端全部环境变量。因此部署前必须确认不会冲掉已有的密钥配置。
- tcb fn log <function-name> --limit 3 **查看云函数<function-name>的最近3条日志**
- 不确定时，先用 `tcb fn config list <name>` 查看当前环境变量再操作。

## 小程序架构设计

### 目录结构
```
pages/index/        # 主包：壳页面（最近使用 + 工具目录）
packages/{tool}/    # 每个工具独立分包；单页用 index.*，多页放 pages/*
config/tools.js     # 工具注册表（唯一数据源，纯数据）
core/               # log / storage / tool-session / recent
scripts/            # 架构检查脚本
```

### 核心约定
- **主包只放壳**：配置、core 和主页；工具代码只能待在各自分包
- **零共享**：主包不引用分包，分包之间零引用，禁止 `globalData`
- **数据驱动**：主页从 `config/tools.js` 渲染，禁止在 WXML 中硬编码工具项；数组顺序即目录顺序
- **最近使用**：顶部横滑列表，不参与目录排序，由主页自己维护
- **页面跳转**：主页进入工具统一用 `wx.navigateTo`，路径从配置读取；分包内多页切换用 `wx.redirectTo`
- **禁止 tabBar**：分包不能声明 tabBar，也不能调用 `wx.switchTab`；多页工具用 `redirectTo` 或自定义导航组件
- **存储隔离**：工具统一用 `createStore('tool:<id>')`，禁止裸 key
- **资源释放**：工具 `onLoad` 创建 `createToolSession(id)`，`onUnload` 必须 `dispose()`

### 工具配置结构
```js
{ id, name, icon, desc, page, themeColor }
```

### 扩展新工具
1. 创建工具分包：单页用 `packages/{tool}/index.{js,json,wxml,wxss}`，多页用 `packages/{tool}/pages/*`
2. `app.json` 的 `subPackages` 注册分包页面
3. `config/tools.js` 加一条配置（`page` 指向入口页）
4. 页面接入 `createToolSession` / `createStore`，并在 `onUnload` 释放
5. 运行 `node scripts/check-architecture.js`

## 已安装工具

1. `tcb` - CloudBase CLI (3.0.4), 注意看帮助(./tool-tcb-help.md)，命令格式和老版不同。
2. `cli` - 微信开发者工具别名
