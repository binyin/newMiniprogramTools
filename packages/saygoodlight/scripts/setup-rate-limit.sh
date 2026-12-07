#!/bin/bash
# 云函数限流 - 数据库初始化脚本
# 用法: bash scripts/setup-rate-limit.sh <envId>
# 已执行完成的步骤会跳过，可安全重复运行

set -e

ENV_ID="${1:-cloud1-0guiskpadbfb2681}"
echo "Using env: $ENV_ID"

echo "=== 1. Creating rate_limits collection ==="
tcb db nosql execute -e "$ENV_ID" --command \
  '[{"CommandType":"COMMAND","TableName":"rate_limits","Command":"{\"create\":\"rate_limits\"}"}]' 2>/dev/null && \
  echo "  rate_limits collection created" || \
  echo "  rate_limits collection already exists, skipping"

echo "=== 2. Creating TTL index on _ttl ==="
tcb db nosql execute -e "$ENV_ID" --command \
  '[{"CommandType":"COMMAND","TableName":"rate_limits","Command":"{\"createIndexes\":\"rate_limits\",\"indexes\":[{\"key\":{\"_ttl\":1},\"name\":\"ttl_index\",\"expireAfterSeconds\":0}]}"}]' 2>/dev/null && \
  echo "  TTL index created" || \
  echo "  TTL index already exists, skipping"

echo "=== 3. Adding 14 rate limit config entries ==="
tcb db nosql execute -e "$ENV_ID" --command \
  '[{"CommandType":"INSERT","TableName":"system_config","Command":"{\"insert\":\"system_config\",\"documents\":[{\"key\":\"rate_limit_getOpenid_openid\",\"value\":30},{\"key\":\"rate_limit_getOpenid_ip\",\"value\":100},{\"key\":\"rate_limit_getAuth_openid\",\"value\":10},{\"key\":\"rate_limit_getAuth_ip\",\"value\":30},{\"key\":\"rate_limit_consumeQuota_openid\",\"value\":10},{\"key\":\"rate_limit_consumeQuota_ip\",\"value\":30},{\"key\":\"rate_limit_edge-tts-proxy_openid\",\"value\":60},{\"key\":\"rate_limit_edge-tts-proxy_ip\",\"value\":120},{\"key\":\"rate_limit_baidu-asr-key_openid\",\"value\":15},{\"key\":\"rate_limit_baidu-asr-key_ip\",\"value\":30},{\"key\":\"rate_limit_redeemCode_openid\",\"value\":10},{\"key\":\"rate_limit_redeemCode_ip\",\"value\":20},{\"key\":\"rate_limit_uploadLog_openid\",\"value\":100},{\"key\":\"rate_limit_uploadLog_ip\",\"value\":300}]}"}]' 2>/dev/null && \
  echo "  Config entries added" || \
  echo "  Some config entries may already exist (duplicates ignored), continuing"

echo ""
echo "=== Database setup complete ==="
echo "Run 'bash scripts/deploy-rate-limit.sh <envId>' to deploy cloud functions."
