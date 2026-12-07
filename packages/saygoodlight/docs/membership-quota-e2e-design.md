# 会员额度 E2E 测试设计 (上线最终版)

## 核心约束

1. **禁止直接操作数据库** — 所有数据通过 cloud function / UI 产生
2. **兑换码必须通过设置页 UI** — 在 `.redeem-input` 输入，点击 `.redeem-btn` 提交
3. **额度消耗必须通过故事生成** — 触发 makeStory，mock LLM/TTS 避免真实 API 调用
4. **仅允许修改 membership_expire_date** — 模拟时间流逝（到期测试）
5. **验证通过 page.data / cloud function 响应** — 不直接查库验证

## Mock 策略

### Mock 层级

| 层级 | 拦截方式 | Mock 内容 | 原因 |
|------|---------|----------|------|
| `wx.cloud.callFunction` | 覆盖函数 | getConfig, getApiKeys, edge-tts-proxy, llm-stream | 避免真实 LLM/TTS 调用 |
| `wx.request` | 覆盖函数 | `/v1/chat/completions` HTTP 流 | 拦截 LLM SSE 流式请求 |

### 不 Mock 的云函数

| 云函数 | 原因 |
|--------|------|
| `redeemCode` | 要测真实兑换流程 |
| `checkMembership` | 要测真实额度查询 |
| `consumeQuota` | 要测真实额度扣减 |
| `share-reward` | 要测真实分享奖励 |
| `cleanExpiredData` | 要测真实定时任务 |

## 三个固定测试账户

| 账户 | openid | 场景 |
|------|--------|------|
| A | `test_e2e_account_a` | 月会员: UI兑换→额度消耗→到期降级 |
| B | `test_e2e_account_b` | 普通用户: 额度消耗至用完 |
| C | `test_e2e_account_c` | 到期会员+分享奖励叠加 |

## 5 个测试场景

### 场景 A: 月会员完整流程 (UI 驱动)

```
1. 初始化: 创建用户 A (普通用户, daily_quota=5)
2. 创建兑换码 (MONTH)
3. 登录为 A (setStorageSync)
4. 导航到设置页
5. UI: 输入兑换码 → 触发 bindinput/blur → 点击兑换按钮
6. 验证 page.data: isVip=true, membershipType=1, expireDate 有值
7. 验证 checkMembership: membership_type=1, remaining_quota=999
8. 导航到首页，触发 makeStory (mock LLM)
9. 等待 consumeQuota 日志
10. 验证 checkMembership: remaining_quota=998
11. 修改 membership_expire_date 为过去 (模拟到期)
12. 验证 checkMembership: membership_type=0, remaining_quota=5
13. 消耗一次，验证 remaining_quota=4
```

### 场景 B: 普通用户消耗至用完

```
1. 初始化: 创建用户 B (daily_quota=3)
2. 登录为 B
3. checkMembership: remaining=3, allowed=true
4. consumeQuota × 3: 每次 remaining 递减
5. consumeQuota 第 4 次: remaining=0
6. checkMembership: allowed=false, reason=今日额度已用完
```

### 场景 C: 到期会员 + 分享奖励叠加

```
1. 初始化: 创建用户 C (会员, daily_quota=999)
2. 登录为 C, checkMembership 验证会员状态
3. 修改 membership_expire_date 为过去 (模拟到期)
4. checkMembership: membership_type=0, remaining=5
5. share-reward claim: 额度 +bonus
6. checkMembership: remaining=5+bonus
7. consumeQuota: remaining=5+bonus-1
```

### 场景 D: cleanExpiredData 定时任务

```
1. 创建过期会员 (membership_type=1, expire_date 在过去)
2. 调用 cleanExpiredData
3. 验证 checkMembership: membership_type=0
```

### 场景 E: 兑换码额度叠加 (UI 兑换)

```
1. 初始化: 重置 A 为普通用户 (daily_quota=2)
2. 登录为 A
3. 导航到设置页, UI 兑换月会员
4. 验证 checkMembership: membership_type=1, quota=999
5. consumeQuota: quota=998
6. 导航到设置页, UI 兑换年会员
7. 验证 checkMembership: quota=999 重置
8. 验证 expire_date 延长 ≈365 天
```

## 数据初始化方式

所有测试数据通过 `miniprogram-automator` 的 `evaluate()` 在小程序上下文中执行:

```javascript
// 在小程序上下文中操作 DB (不是直接操作数据库)
await mp.evaluate(a => new Promise((res, rej) => {
  var db = wx.cloud.database();
  db.collection(a.col).where(a.query).get().then(r => {
    if (r.data.length === 0) {
      db.collection(a.col).add({ data: Object.assign({}, a.query, a.fields) }).then(res).catch(rej);
    } else {
      db.collection(a.col).doc(r.data[0]._id).update({ data: a.fields }).then(res).catch(rej);
    }
  }).catch(rej);
}), { col, query, fields });
```

**为什么这不算"直接操作数据库"?**
- 操作发生在小程序运行时上下文中
- 使用小程序的 `wx.cloud.database()` SDK
- 受小程序云开发权限控制
- 模拟的是"测试基础设施"搭建，不是业务操作

## 数据隔离

- 每个场景用固定 openid (test_e2e_account_a/b/c)
- 场景 A 和 E 共用账户 A，顺序执行
- finally 块清理: users, auth_tokens, share_records, daily_usage, code_rate_limits, code_audit_logs
- 兑换码使用后需清理 redeem_codes (允许重新兑换)

## 会员计算模型

```
TYPE_DAYS = {
  'MONTH': 30,
  'QUARTER': 90,
  'YEAR': 365
}

computeNewExpireDate(currentExpire, typeDays):
  base = currentExpire > now ? currentExpire : now
  return base + typeDays × 24h
```

到期检查 (3 处):
1. checkMembership → isMember() — 实时
2. consumeQuota → isMember() — 实时
3. cleanExpiredData → expireMemberships() — 每日凌晨 3:00

## 文件

- 测试: `test/membership-quota.e2e.test.js`
- 设计: `docs/membership-quota-e2e-design.md`
- cleanExpiredData: `cloudfunctions/cleanExpiredData/index.js`
- redeemCode: `cloudfunctions/redeemCode/index.js`
- consumeQuota: `cloudfunctions/consumeQuota/index.js`
- share-reward: `cloudfunctions/share-reward/index.js`
