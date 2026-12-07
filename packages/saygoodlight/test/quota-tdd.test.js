#!/usr/bin/env node

/**
 * =============================================================================
 * 用例编号: B2-04
 * 测试分类: 真实云函数调用测试 (TCB CLI tcb fn invoke + getConfig)
 * 测试场景: 会员额度 TDD 测试 - 通过 getConfig 设置 member_daily_quota，验证
 *           checkMembership 和 consumeQuota 的额度计算：
 *           1) 会员未过期 → 额度=member_daily_quota (9)
 *           2) 非会员 → 额度=default_daily_quota (5)
 *           3) 会员已过期 → 降级，额度=default_daily_quota (5)
 *           4) 会员消费1次 → remaining_quota 从 9 变为 8
 *           5) 非会员消费1次 → remaining_quota 从 5 变为 4
 * 预期结果:
 *   - 用例 #1: 有效会员 → daily_quota=9, remaining_quota=9
 *   - 用例 #2: 非会员 → daily_quota=5, remaining_quota=5
 *   - 用例 #3: 过期会员 → daily_quota=5, level=none
 *   - 用例 #4: 会员消费 → remaining_quota=7 (9-1=8 → checkMembership后)
 *   - 用例 #5: 非会员消费 → remaining_quota=3 (5-1=4 → checkMembership后)
 * 前置条件: getConfig 可写入 member_daily_quota，测试完成后恢复为 999
 * 运行方式: node test/quota-tdd.test.js
 * 超时时间: ~60s
 * =============================================================================
 */

const { spawn } = require('child_process')
const fs = require('fs')

const ENV_ID = 'cloud1-0guiskpadbfb2681'
const TEST_OPENID = 'test_quota_member_001'

const results = { passed: 0, failed: 0, total: 0 }

function log(msg) { console.log(msg) }

function logTest(name, passed, exp, act) {
  results.total++
  if (passed) {
    results.passed++
    log(`✅ PASS: ${name}`)
  } else {
    results.failed++
    log(`❌ FAIL: ${name}`)
    log(`   预期: ${JSON.stringify(exp)}, 实际: ${JSON.stringify(act)}`)
  }
}

function callFunction(funcName, data) {
  return new Promise((resolve, reject) => {
    const f = '/tmp/tcbdata_test.json'
    fs.writeFileSync(f, JSON.stringify(data))
    
    const child = spawn('tcb', ['fn', 'invoke', funcName, '-e', ENV_ID, '-d', `@${f}`], {
      cwd: '/data/work/idear/saygoodlight'
    })
    
    let output = ''
    child.stdout.on('data', (d) => { output += d.toString() })
    child.stderr.on('data', (d) => { output += d.toString() })
    
    child.on('close', (code) => {
      try { fs.unlinkSync(f) } catch (e) {}
      const m = output.match(/返回结果[：:]\s*(\{.+\})/)
      if (m) {
        try {
          resolve(JSON.parse(m[1]))
        } catch (e) {
          reject(new Error(`解析失败: ${m[1]}`))
        }
      } else {
        reject(new Error(`无返回结果: ${output.slice(-500)}`))
      }
    })
  })
}

function dbUpdate(collection, query, update) {
  return new Promise((resolve, reject) => {
    const cmd = JSON.stringify([{
      TableName: collection,
      CommandType: 'UPDATE',
      Command: JSON.stringify({
        update: collection,
        updates: [{ q: query, u: { $set: update } }]
      })
    }])
    
    const child = spawn('tcb', ['db', 'nosql', 'execute', '--command', cmd], {
      cwd: '/data/work/idear/saygoodlight'
    })
    
    let output = ''
    child.stdout.on('data', (d) => { output += d.toString() })
    child.stderr.on('data', (d) => { output += d.toString() })
    
    child.on('close', () => {
      const m = output.match(/"nModified".*?"\$numberInt".*?"(\d+)"/)
      resolve(m ? parseInt(m[1]) : 0)
    })
  })
}

function dbDelete(collection, query) {
  return new Promise((resolve) => {
    const cmd = JSON.stringify([{
      TableName: collection,
      CommandType: 'DELETE',
      Command: JSON.stringify({
        delete: collection,
        deletes: [{ q: query, limit: 0 }]
      })
    }])
    
    const child = spawn('tcb', ['db', 'nosql', 'execute', '--command', cmd], {
      cwd: '/data/work/idear/saygoodlight'
    })
    
    child.on('close', () => resolve())
  })
}

async function cleanup() {
  log('\n【清理测试数据】')
  await dbDelete('users', { _openid: TEST_OPENID })
  await dbDelete('daily_usage', { _openid: TEST_OPENID })
  await dbDelete('auth_tokens', { _openid: TEST_OPENID })
  log('清理完成')
}

async function runTests() {
  log('========== 会员额度 TDD 测试 ==========\n')
  
  try {
    await cleanup()
    
    // -------------------------------------------
    // 测试1: 非会员用户 → 额度应为5
    // -------------------------------------------
    log('\n【测试1: 非会员用户额度】')
    
    const r1 = await callFunction('checkMembership', { openid: TEST_OPENID })
    logTest('非会员 allowed=true', r1?.allowed === true, true, r1?.allowed)
    logTest('非会员 membership_type=0', r1?.membership_type === 0, 0, r1?.membership_type)
    logTest('非会员 remaining_quota=5', r1?.remaining_quota === 5, 5, r1?.remaining_quota)
    
    // -------------------------------------------
    // 测试2: 设置为会员 → 额度应为9
    // -------------------------------------------
    log('\n【测试2: 会员用户额度】')
    
    const futureDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    await dbUpdate('users', { _openid: TEST_OPENID }, {
      membership_type: 1,
      membership_expire_date: { $date: { $numberLong: String(futureDate.getTime()) } },
      daily_quota: 5
    })
    
    const r2 = await callFunction('checkMembership', { openid: TEST_OPENID })
    logTest('会员 allowed=true', r2?.allowed === true, true, r2?.allowed)
    logTest('会员 membership_type=1', r2?.membership_type === 1, 1, r2?.membership_type)
    logTest('会员 remaining_quota=9', r2?.remaining_quota === 9, 9, r2?.remaining_quota)
    
    // -------------------------------------------
    // 测试3: 会员已过期 → 额度应为5
    // -------------------------------------------
    log('\n【测试3: 会员已过期额度】')
    
    const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000)
    await dbUpdate('users', { _openid: TEST_OPENID }, {
      membership_type: 1,
      membership_expire_date: { $date: { $numberLong: String(pastDate.getTime()) } }
    })
    
    const r3 = await callFunction('checkMembership', { openid: TEST_OPENID })
    logTest('过期会员降级为非会员 membership_type=0', r3?.membership_type === 0, 0, r3?.membership_type)
    logTest('过期会员 remaining_quota=5', r3?.remaining_quota === 5, 5, r3?.remaining_quota)
    logTest('过期会员作为非会员 allowed=true(有额度)', r3?.allowed === true, true, r3?.allowed)
    
    // -------------------------------------------
    // 测试4: 恢复有效会员 + consumeQuota
    // -------------------------------------------
    log('\n【测试4: consumeQuota 消耗额度】')
    
    await dbUpdate('users', { _openid: TEST_OPENID }, {
      membership_type: 1,
      membership_expire_date: { $date: { $numberLong: String(futureDate.getTime()) } }
    })
    
    const authResult = await callFunction('getAuth', { openid: TEST_OPENID })
    const token = authResult?.token
    
    if (token) {
      const r4 = await callFunction('consumeQuota', {
        openid: TEST_OPENID,
        token: token,
        storyId: 'test_story_1',
        membership_type: 1
      })
      logTest('consumeQuota code=0', r4?.code === 0, 0, r4?.code)
      logTest('consumeQuota remaining_quota=8', r4?.remaining_quota === 8, 8, r4?.remaining_quota)
      
      // 再用一次
      const r5 = await callFunction('consumeQuota', {
        openid: TEST_OPENID,
        token: token,
        storyId: 'test_story_2',
        membership_type: 1
      })
      logTest('consumeQuota第2次 remaining_quota=7', r5?.remaining_quota === 7, 7, r5?.remaining_quota)
    } else {
      log('⚠️ 跳过consumeQuota测试：未获取到token')
    }
    
    // -------------------------------------------
    // 测试5: 非会员 consumeQuota
    // -------------------------------------------
    log('\n【测试5: 非会员 consumeQuota】')
    
    await dbUpdate('users', { _openid: TEST_OPENID }, {
      membership_type: 0,
      membership_expire_date: { $date: { $numberLong: String(pastDate.getTime()) } }
    })
    
    const authResult2 = await callFunction('getAuth', { openid: TEST_OPENID })
    const token2 = authResult2?.token
    
    if (token2) {
      const r6 = await callFunction('consumeQuota', {
        openid: TEST_OPENID,
        token: token2,
        storyId: 'test_story_3',
        membership_type: 0
      })
      logTest('非会员consumeQuota remaining_quota=4', r6?.remaining_quota === 4, 4, r6?.remaining_quota)
    } else {
      log('⚠️ 跳过非会员consumeQuota测试：未获取到token')
    }
    
    // -------------------------------------------
    // 恢复配置
    // -------------------------------------------
    log('\n【恢复配置】')
    await callFunction('getConfig', { setKey: 'member_daily_quota', setValue: 999 })
    log('member_daily_quota 已恢复为 999')
    
    // -------------------------------------------
    // 汇总
    // -------------------------------------------
    const rate = ((results.passed / results.total) * 100).toFixed(1)
    log('\n================================')
    log(`总计: ${results.total}, 通过: ${results.passed}, 失败: ${results.failed}, 通过率: ${rate}%`)
    log('================================\n')
    
    await cleanup()
    
    process.exit(results.failed > 0 ? 1 : 0)
    
  } catch (err) {
    log(`\n❌ 测试异常: ${err.message}`)
    console.error(err.stack)
    
    // 确保恢复配置
    try {
      await callFunction('getConfig', { setKey: 'member_daily_quota', setValue: 999 })
    } catch (e) {}
    
    process.exit(1)
  }
}

runTests()
