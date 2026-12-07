#!/usr/bin/env python3
"""
查询 system_config 配置脚本
用于对比数据库中的配置值与代码默认值
"""

import subprocess
import json
import re
import sys

# 从 cloudfunctions/getConfig/index.js 提取的默认配置
DEFAULT_CONFIGS = {
    'token_expire_hours': 24,
    'default_daily_quota': 5,
    'default_expire_days': 15,
    'max_story_length': 400,
    'paragraph_length': 50,
    'llm_base_url': 'https://api.deepseek.com',
    'llm_model': 'deepseek-chat',
    'llm_provider': 'deepseek',
    'system_prompt': '你是专业的儿童故事专家...',
    'custom_role_limit': 8,
    'member_daily_quota': 99,
    'share_reward_bonus': 3,
}

def query_db_config():
    """查询数据库中的配置"""
    cmd = [
        'tcb', 'db', 'nosql', 'execute',
        '--command', json.dumps([{
            "TableName": "system_config",
            "CommandType": "QUERY",
            "Command": json.dumps({
                "find": "system_config",
                "limit": 100
            })
        }])
    ]

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, check=True)
        return parse_tcb_output(result.stdout)
    except subprocess.CalledProcessError as e:
        print(f"[错误] 数据库查询失败: {e.stderr}", file=sys.stderr)
        return {}
    except Exception as e:
        print(f"[错误] 解析失败: {e}", file=sys.stderr)
        return {}

def normalize_value(value):
    """处理 MongoDB 特殊值格式"""
    if isinstance(value, dict):
        # 处理 $numberDouble, $numberInt 等
        if '$numberDouble' in value:
            try:
                return float(value['$numberDouble'])
            except (ValueError, TypeError):
                return value['$numberDouble']
        elif '$numberInt' in value:
            try:
                return int(value['$numberInt'])
            except (ValueError, TypeError):
                return value['$numberInt']
        elif '$oid' in value:
            return value['$oid']
    return value

def parse_tcb_output(output):
    """解析 tcb 命令输出，提取配置数据"""
    db_config = {}

    # 尝试匹配 JSON 数组格式的输出
    # tcb 输出中包含一个完整的 JSON 数组
    json_array_pattern = r'\[\s*\{[\s\S]*?\}\s*\]'
    matches = re.findall(json_array_pattern, output)

    for match in matches:
        try:
            data = json.loads(match)
            if isinstance(data, list):
                for item in data:
                    key = item.get('key')
                    raw_value = item.get('value')
                    if key:
                        db_config[key] = normalize_value(raw_value)
        except json.JSONDecodeError:
            continue

    return db_config

def truncate_value(value, max_len=30):
    """截断过长的值"""
    str_val = str(value)
    if len(str_val) > max_len:
        return str_val[:max_len-3] + "..."
    return str_val

def main():
    print("=" * 70)
    print("System Config 配置查询")
    print("=" * 70)
    print()

    # 查询数据库配置
    db_config = query_db_config()

    if not db_config:
        print("[警告] 未获取到数据库配置，请检查 tcb 命令是否正常")
        return

    # 构建完整配置（合并数据库和默认值）
    all_keys = set(DEFAULT_CONFIGS.keys()) | set(db_config.keys())

    print(f"{'配置项':<35} {'值':<35} {'来源'}")
    print("-" * 80)

    for key in sorted(all_keys):
        default_val = DEFAULT_CONFIGS.get(key)
        db_val = db_config.get(key)

        if db_val is not None:
            # 数据库有值
            display_val = truncate_value(db_val)
            print(f"{key:<35} {display_val:<35} [数据库]")
        elif default_val is not None:
            # 数据库无值，使用默认值
            display_val = truncate_value(default_val)
            print(f"{key:<35} {display_val:<35} [默认值]")
        else:
            # 都没有
            print(f"{key:<35} {'':35} [未配置]")

    print()
    print("-" * 80)
    print(f"数据库配置项数: {len(db_config)}")
    print(f"默认配置项数: {len(DEFAULT_CONFIGS)}")
    print(f"总计配置项数: {len(all_keys)}")

if __name__ == '__main__':
    main()
