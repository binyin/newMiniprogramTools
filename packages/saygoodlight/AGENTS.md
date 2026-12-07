# AGENTS.md - Panda睡前故事小程序

设计界面修改必须单独确认方案才可行动！
main_dev 主线
release 发布分支
业务推理，bug分析最终需要有实证支撑。

## 代码要求
这是工业级应用，禁止任何硬编码，优先用云配置。
完善的错误处理和恢复机制。
所有用户业务操作必须有日志记录。
所有错误必须有日志，且日志包含错误的上下文，能帮助分析问题。

## 内置角色规则
- 仅保留稳定角色"小晓"(xiaoxiao)作为默认内置角色
- 其他角色(云希、小艺、云野、小诺)因稳定性问题暂不开放
- 恢复其他角色前需进行稳定性评估
- 配置文件: `services/voice-role.config.ts`

## 必须遵守！
- 每次完成即提交git
- 用中文和我对话
- ts模块化，一个文件聚焦一个功能，单个函数不超过40行。

## PROJECT_GUIDE.md ./PROJECT_GUIDE.md

## References
- [WeChat Mini Program Docs](https://developers.weixin.qq.com/miniprogram/dev/)
- [WeChat Cloud Functions](https://developers.weixin.qq.com/miniprogram/dev/wxcloud/guide/functions/)
- DeepSeek API: `https://api.deepseek.com`
- SiliconFlow API: `https://api.siliconflow.cn`
- 日志规范 ./log-std.md
- 日志分析指南 ./log-analysis.md
- 数据库操作指南 ./docs/tcb-db-operations.md

## 云函数部署铁律
- **单个更新云函数时只更新代码**：用 `tcb fn code update <name> --dir <path>`，**绝对不能用** `tcb fn deploy`。
- `tcb fn code update` 如果目标函数在 `cloudbaserc.json` 中有 `envVariables`，会**覆盖**服务器端全部环境变量。因此部署前必须确认不会冲掉已有的密钥配置。
- tcb fn log <function-name> --limit 3 **查看云函数<function-name>的最近3条日志**
- 不确定时，先用 `tcb fn config list <name>` 查看当前环境变量再操作。
- **新云函数首次部署**：必须用 `echo "y" | tcb fn deploy <name>` 创建，再用 `tcb fn code update` 增量更新。

## 已安装工具

1. `tcb` - CloudBase CLI (3.0.4), 注意看帮助(./tool-tcb-help.md)，命令格式和老版不同。
2. `cli` - 微信开发者工具别名
