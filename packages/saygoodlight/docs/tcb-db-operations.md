# 集合操作说明文档

## 概述

本文档说明如何使用 `tcb` 命令行工具操作微信云开发数据库。

## 常用命令

### 1. 创建集合

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"COMMAND","Command":"{\"create\":\"集合名称\"}"}]'
```

**示例：** 创建 `custom_voice_roles` 集合

```bash
tcb db nosql execute --command '[{"TableName":"custom_voice_roles","CommandType":"COMMAND","Command":"{\"create\":\"custom_voice_roles\"}"}]'
```

### 2. 创建索引

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"COMMAND","Command":"{\"createIndexes\":\"集合名称\",\"indexes\":[{\"key\":{\"字段名\":1},\"name\":\"索引名称\"}]}"}]'
```

**索引方向：**
- `1` = 升序 (ASC)
- `-1` = 降序 (DESC)

**示例：** 为 `custom_voice_roles` 创建多个索引

```bash
tcb db nosql execute --command '[{"TableName":"custom_voice_roles","CommandType":"COMMAND","Command":"{\"createIndexes\":\"custom_voice_roles\",\"indexes\":[{\"key\":{\"_openid\":1},\"name\":\"openid_index\"},{\"key\":{\"created_at\":-1},\"name\":\"created_at_index\"},{\"key\":{\"_openid\":1,\"is_active\":1},\"name\":\"openid_active_index\"}]}"}]'
```

### 3. 查询数据

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"QUERY","Command":"{\"find\":\"集合名称\",\"limit\":10}"}]'
```

**带条件查询：**

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"QUERY","Command":"{\"find\":\"集合名称\",\"filter\":{\"_openid\":\"用户ID\"},\"limit\":10}"}]'
```

**只返回指定字段：**

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"QUERY","Command":"{\"find\":\"集合名称\",\"projection\":{\"_id\":1,\"name\":1},\"limit\":10}"}]'
```

### 4. 插入数据

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"INSERT","Command":"{\"insert\":\"集合名称\",\"documents\":[{\"字段\":\"值\"}]}"}]'
```

**示例：** 插入一条记录

```bash
tcb db nosql execute --command '[{"TableName":"custom_voice_roles","CommandType":"INSERT","Command":"{\"insert\":\"custom_voice_roles\",\"documents\":[{\"_openid\":\"test_openid\",\"name\":\"测试角色\",\"siliconflow_uri\":\"speech:test:xxx\",\"is_active\":true}]}"}]'
```

### 5. 更新数据

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"UPDATE","Command":"{\"update\":\"集合名称\",\"updates\":[{\"q\":{\"_id\":\"文档ID\"},\"u\":{\"$set\":{\"字段\":\"新值\"}}}]}"}]'
```

**批量更新：**

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"UPDATE","Command":"{\"update\":\"集合名称\",\"updates\":[{\"q\":{\"_openid\":\"用户ID\"},\"u\":{\"$set\":{\"is_active\":false}},\"multi\":true}]}"}]'
```

### 6. 删除数据

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"DELETE","Command":"{\"delete\":\"集合名称\",\"deletes\":[{\"q\":{\"_id\":\"文档ID\"},\"limit\":1}]}"}]'
```

**批量删除：**

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"DELETE","Command":"{\"delete\":\"集合名称\",\"deletes\":[{\"q\":{\"_openid\":\"用户ID\"},\"limit\":0}]}"}]'
```

### 7. 计数

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"COMMAND","Command":"{\"count\":\"集合名称\",\"query\":{}}"}]'
```

**带条件计数：**

```bash
tcb db nosql execute --command '[{"TableName":"集合名称","CommandType":"COMMAND","Command":"{\"count\":\"集合名称\",\"query\":{\"is_active\":true}}"}]'
```

## 常用脚本

### 批量删除脚本 (deploy_clean.sh)

参考项目中的 `deploy_clean.sh` 脚本，用于批量删除集合中的数据：

```bash
# 用法
./deploy_clean.sh <集合名称> [删除条数]

# 示例：删除 custom_voice_roles 中前 100 条数据
./deploy_clean.sh custom_voice_roles 100
```

### 数据迁移脚本

项目中的 `cloudfunctions/migrate-membership/index.js` 提供了会员数据迁移功能：

```bash
# 迁移所有用户数据
tcb fn invoke migrate-membership --data '{"action":"migrate"}'

# 检查迁移状态
tcb fn invoke migrate-membership --data '{"action":"check"}'
```

## 注意事项

1. **权限控制**：确保云函数有对应集合的读写权限
2. **索引设计**：合理设计索引可以提高查询性能
3. **数据备份**：重要操作前建议先备份数据
4. **批量操作**：批量删除/更新时注意云函数超时限制
5. **错误处理**：操作失败时检查命令格式和参数

## 参考文档

- [腾讯云开发数据库文档](https://cloud.tencent.com/document/product/876/129012)
- [MgoCommands 命令参考](https://cloud.tencent.com/document/product/876/34822#MgoCommandParam)
- [tcb CLI 工具文档](https://docs.cloudbase.net/cli-v1/)
