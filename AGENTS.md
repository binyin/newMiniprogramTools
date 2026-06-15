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
- JS文件不放逻辑，就是中转口，逻辑都在ts文件，用services实现，ts模块化，一个文件聚焦一个功能，单个函数不超过20行。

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
pages/
  index/          # 主工具箱入口
  {tool-name}/    # 每个工具独立目录
tools.config.js   # 工具配置中心（新增工具改这里）
```

### 核心约定
- **数据驱动**：主页面从 `tools.config.js` 渲染工具列表，禁止在 WXML 中硬编码工具项
- **配置即代码**：新增工具只需在 `tools.config.js` 添加配置项 + 创建对应页面目录
- **拖拽排序**：用 touch 事件模拟，顺序持久化到 `wx.setStorageSync`
- **页面跳转**：统一用 `wx.navigateTo`，跳转路径从配置中读取

### 工具配置结构
```js
{ id, name, icon, desc, page, themeColor }
```

### 扩展新工具
1. `tools.config.js` 加一行配置
2. `app.json` 注册页面路径
3. 创建对应页面目录

## 已安装工具

1. `tcb` - CloudBase CLI (3.0.4), 注意看帮助(./tool-tcb-help.md)，命令格式和老版不同。
2. `cli` - 微信开发者工具别名
