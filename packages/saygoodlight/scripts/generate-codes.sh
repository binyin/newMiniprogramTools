#!/bin/bash

ENV_ID="cloud1-0guiskpadbfb2681"

MONTHS=${1:-1}
QUANTITY=${2:-10}

case $MONTHS in
  1) TYPE="MONTH"; DAYS=30; DESC="30天会员";;
  3) TYPE="QUARTER"; DAYS=90; DESC="90天会员";;
  12) TYPE="YEAR"; DAYS=365; DESC="365天会员";;
  *) echo "月份只能是 1, 3, 12"; exit 1;;
esac

[ $QUANTITY -gt 100 ] && QUANTITY=100

echo "=== 生成 $TYPE x $QUANTITY ==="

RESULT=$(tcb fn invoke generateCodes -e $ENV_ID -d "{\"action\":\"generate\",\"type\":\"$TYPE\",\"quantity\":$QUANTITY}" 2>/dev/null)

BATCH_ID=$(echo "$RESULT" | grep -o 'batch_[0-9]*_[a-f0-9]*' | head -1)
EXPIRED_AT=$(echo "$RESULT" | grep -o '"expired_at":"[^"]*"' | head -1 | cut -d'"' -f4)

echo "批次: $BATCH_ID"
echo "过期时间: $EXPIRED_AT"

OUTPUT_FILE="兑换码_$(date +%Y%m%d_%H%M%S).md"

cat > "$OUTPUT_FILE" << EOF
# 兑换码生成记录

| 项目 | 内容 |
|------|------|
| 生成时间 | $(date '+%Y-%m-%d %H:%M:%S') |
| 批次号 | $BATCH_ID |
| 类型 | $TYPE ($DESC) |
| 数量 | $QUANTITY |
| 过期时间 | $EXPIRED_AT |

## 兑换码列表

EOF

CODES=$(tcb db nosql execute -e $ENV_ID -c '[{"TableName":"redeem_codes","CommandType":"QUERY","Command":"{\"find\":\"redeem_codes\",\"filter\":{\"batch_id\":\"'"$BATCH_ID"'\"},\"limit\":100}"}]' 2>/dev/null | tr ',' '\n' | grep '"code"' | cut -d'"' -f4 | head -$QUANTITY)

echo "$CODES" >> "$OUTPUT_FILE"

echo "" >> "$OUTPUT_FILE"
echo "## 使用说明" >> "$OUTPUT_FILE"
echo "" >> "$OUTPUT_FILE"
echo "1. 打开微信小程序「设置」页面" >> "$OUTPUT_FILE"
echo "2. 输入上方兑换码" >> "$OUTPUT_FILE"
echo "3. 兑换后会员有效期：$DAYS 天" >> "$OUTPUT_FILE"

echo ""
echo "兑换码:"
echo "$CODES"
echo ""
echo "结果已写入: $OUTPUT_FILE"