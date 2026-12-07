# 重构任务清单（依据 AGENTS.md 新规范）

## 阶段 1：契约先行（TypeScript 接口定义）
- [ ] `types/index.d.ts` — 全局数据模型与契约类型
- [ ] `logic/contracts/` — 每个独立功能的契约文件（接口 + 文档头）

## 阶段 2：logic-layer 实现（TypeScript）
- [ ] `logic/config/` — 配置（禁止硬编码：常量、错误码、日志级别）
- [ ] `logic/logger/` — 日志模块（带上下文）
- [ ] `logic/errors/` — 统一错误类型与错误处理/恢复
- [ ] `logic/calc/` — 算法引擎
- [ ] `logic/storage/` — 本地仓库
- [ ] `logic/api/` — 服务端预留层
- [ ] `logic/format/` — 格式化

## 阶段 3：UI 适配（patch_ui 分支内）
- [ ] 页面 JS 改为调用 logic-layer（不直接碰算法）
- [ ] 保留现有设计（docs/design/demo-index.html）

## 阶段 4：验证与提交
- [ ] 契约边界测试
- [ ] E2E 回归（68 断言）
- [ ] 打包验证
- [ ] git 提交

## 约束提醒
- 禁止硬编码 → 所有阈值/常量进 `logic/config/`
- 所有错误必须有日志且含上下文
- 每完成即提交
