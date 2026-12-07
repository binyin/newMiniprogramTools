# 查询配置脚本设计

## 概述

编写一个Python脚本，用于查询微信云开发数据库中 `system_config` 集合的配置值，与代码中的 `DEFAULT_CONFIGS` 对比，显示每个配置的实际值和来源。

## 需求

- 查询 `system_config` 集合中所有配置
- 与 `DEFAULT_CONFIGS` 定义的字段对比
- 以简洁格式输出：`key: value [来源]`
- 没有配置的字段显示为空

## 技术方案

### 数据源

- **数据库**: 微信云开发 `system_config` 集合
- **命令**: `tcb db nosql execute`
- **默认值**: 从 `cloudfunctions/getConfig/index.js` 的 `DEFAULT_CONFIGS` 提取

### 输出格式

```
key: value [来源]
```

来源说明：
- `[数据库]`: 数据库中有值
- `[默认值]`: 数据库无值，使用默认值
- `[未配置]`: 数据库无值且无默认值

### 实现步骤

1. 定义 `DEFAULT_CONFIGS` 字典（从 `cloudfunctions/getConfig/index.js` 复制）
2. 执行 `tcb db nosql execute` 查询 `system_config` 集合
3. 解析返回结果，构建数据库配置字典
4. 遍历 `DEFAULT_CONFIGS` 的所有 key，对比并输出

## 文件结构

```
scripts/
  query_config.py    # 主脚本
```

## 使用方式

```bash
python scripts/query_config.py
```
