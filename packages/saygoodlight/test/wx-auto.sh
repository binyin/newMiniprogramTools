#!/bin/bash
# 启动微信开发者工具并启用自动化

PROJECT_PATH="$1"
if [ -z "$PROJECT_PATH" ]; then
    echo "用法: wx-auto.sh /项目路径"
    exit 1
fi

cd /data/work/idear/saygoodlight

echo "🔧 关闭IDE..."
cli quit 2>/dev/null
sleep 2

echo "🔧 打开项目..."
cli open 2>&1 | tail -3

echo "⏳ 等待IDE启动..."
sleep 12

echo "🔌 检查端口9420..."
if netstat -tlnp 2>/dev/null | grep -q 9420; then
    echo "✅ 端口9420已开启"
else
    echo "⚠️ 端口9420未开启，尝试启用自动化..."
    cli auto 2>&1 | head -5
    sleep 5
fi

# 检查最终状态
netstat -tlnp 2>/dev/null | grep 9420 || ss -tlnp | grep 9420 || echo "❌ 端口未开启"

echo "🎯 可以运行测试了"