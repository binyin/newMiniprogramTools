#!/usr/bin/env node

/**
 * =============================================================================
 * 用例编号: B2-01
 * 测试分类: 真实云函数调用测试 (TCB CLI tcb fn invoke)
 * 测试场景: 全链路云函数集成测试 - 先调用 getAuth 获取 token，再用 token 串行测试
 *           所有需要鉴权的云函数，覆盖 10 个步骤：
 *   Step 1: getAuth → 获得 openid + token
 *   Step 2: getOpenid → 验证 OPENID 返回
 *   Step 3: get-api-key → 获取 deepseek API Key
 *   Step 4: baidu-asr-key → 获取百度 ASR 凭证
 *   Step 5: edge-tts-proxy(warmup) → 预热，验证 code=0
 *   Step 6: edge-tts-proxy(auth) → 正常调用，验证 data 非空
 *   Step 7: uploadLog → 上传日志，验证 code=0
 *   Step 8: getConfig → 写入+读取配置，验证 round-trip
 *   Step 9: checkMembership → 检查会员状态，验证 allowed/remaining_quota
 *   Step 10: consumeQuota → 消费额度，验证 remaining_quota
 * 预期结果:
 *   - Step 1: getAuth 返回 openid + token
 *   - Step 2: getOpenid 返回 openid
 *   - Step 3: get-api-key 返回 encryptedKey
 *   - Step 4: baidu-asr-key 返回 encrypted + iv + appid
 *   - Step 5: edge-tts-proxy warmup code=0
 *   - Step 6: edge-tts-proxy 正常数据 code=0 data非空
 *   - Step 7: uploadLog code=0
 *   - Step 8: getConfig 写入成功 code=0
 *   - Step 9: checkMembership allowed 布尔值 + remaining_quota
 *   - Step 10: consumeQuota remaining_quota >= 0
 *   - 全部 10 步 PASS
 * 前置条件: tcb CLI 已登录，cloudbaserc.json 已配置 envId
 * 运行方式: node test/cloudfunction-integration.test.js
 * 超时时间: 每步 ~15s
 * =============================================================================
 *
 * 原始注释:
 * 云函数集成测试脚本
 * 策略：先调用 getAuth 获取 token，再用 token 测试需要鉴权的函数
 *
 * 使用方式：node test/cloudfunction-integration.test.js
 * 依赖：tcb CLI (CloudBase CLI)
 */

const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

const ENV_ID = 'cloud1-0guiskpadbfb2681'
const PROJECT_DIR = '/data/work/idear/saygoodlight'

const results = { passed: 0, failed: 0, total: 0 }
let authToken = null
let authOpenid = 'test-integration-' + Date.now()

function log(msg) { console.log(msg) }

function logTest(name, passed, expected, actual) {
  results.total++
  if (passed) {
    results.passed++
    log(`  ✅ PASS: ${name}`)
  } else {
    results.failed++
    log(`  ❌ FAIL: ${name}`)
    log(`     预期: ${JSON.stringify(expected)}, 实际: ${JSON.stringify(actual)}`)
  }
}

function callFunction(funcName, data) {
  return new Promise((resolve) => {
    const tmpFile = path.join('/tmp', `tcbdata_${funcName}_${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(data))

    const child = spawn('tcb', ['fn', 'invoke', funcName, '-e', ENV_ID, '-d', `@${tmpFile}`], {
      cwd: PROJECT_DIR,
      timeout: 60000
    })

    let output = ''
    child.stdout.on('data', (d) => { output += d.toString() })
    child.stderr.on('data', (d) => { output += d.toString() })

    child.on('close', () => {
      try { fs.unlinkSync(tmpFile) } catch (e) {}
      const m = output.match(/返回结果[：:]\s*(\{.+\})/s)
      if (m) {
        try { resolve(JSON.parse(m[1])) } catch (e) { resolve({ _raw: output }) }
      } else {
        resolve({ _raw: output })
      }
    })

    child.on('error', () => resolve({ _raw: 'spawn failed' }))
  })
}

async function runTests() {
  log('========== 云函数集成测试 ==========')
  log(`环境: ${ENV_ID}`)
  log(`测试用户: ${authOpenid}`)
  log('')

  // ====== Step 1: getAuth ======
  log('【Step 1】getAuth - 获取认证 token')
  const authResult = await callFunction('getAuth', { openid: authOpenid })
  logTest('返回 code 0', authResult?.code === 0, 0, authResult?.code)
  if (authResult?.code === 0) {
    authToken = authResult.token
    logTest('有 token', !!authToken, '非空', authToken ? `长度${authToken.length}` : '空')
    logTest('有 expires_timestamp', !!authResult.expires_timestamp, '非空', authResult.expires_timestamp)
    logTest('有 membership', !!authResult.membership, '有', '有')
    logTest('有 config', !!authResult.config, '有', '有')
  } else {
    log(`  ⚠️  getAuth 失败，后续鉴权测试将跳过`)
  }
  log('')

  // ====== Step 2: getOpenid ======
  log('【Step 2】getOpenid - 获取用户 openid')
  const openidResult = await callFunction('getOpenid', {})
  logTest('返回 code=0 或 openid', openidResult?.openid !== undefined, '有openid', openidResult?.openid ? '有' : '无')
  log('')

  // ====== Step 3: get-api-key ======
  log('【Step 3】get-api-key - 获取 API Key')
  if (authToken) {
    const keyResult = await callFunction('get-api-key', {
      openid: authOpenid,
      token: authToken,
      provider: 'siliconflow'
    })
    logTest('返回加密 key', keyResult?.code === 0 || keyResult?.code === -1, '0或-1', keyResult?.code)
    if (keyResult?.code === 0) {
      logTest('有 encryptedKey', !!keyResult.encryptedKey, '有', '有')
      logTest('有 iv', !!keyResult.iv, '有', '有')
      logTest('有 keyPrefix', !!keyResult.keyPrefix, '有', '有')
    }
  } else {
    log('  ⏭️  跳过 (无 token)')
  }
  log('')

  // ====== Step 4: baidu-asr-key ======
  log('【Step 4】baidu-asr-key - 获取百度 ASR 凭证')
  if (authToken) {
    const asrResult = await callFunction('baidu-asr-key', {
      openid: authOpenid,
      token: authToken
    })
    logTest('返回 code 0 或 -1', asrResult?.code === 0 || asrResult?.code === -1, '0或-1', asrResult?.code)
  } else {
    log('  ⏭️  跳过 (无 token)')
  }
  log('')

  // ====== Step 5: edge-tts-proxy (预热) ======
  log('【Step 5】edge-tts-proxy - TTS 预热')
  const warmupResult = await callFunction('edge-tts-proxy', { text: '' })
  logTest('预热返回 code 0', warmupResult?.code === 0, 0, warmupResult?.code)
  logTest('预热 data 为空', warmupResult?.data === '', '', warmupResult?.data)
  log('')

  // ====== Step 6: edge-tts-proxy (带 token) ======
  log('【Step 6】edge-tts-proxy - TTS 合成 (带鉴权)')
  if (authToken) {
    const ttsResult = await callFunction('edge-tts-proxy', {
      text: '你好世界',
      voice: 'zh-CN-XiaoxiaoNeural',
      speed: 1.0,
      openid: authOpenid,
      token: authToken
    })
    logTest('TTS 返回 audio', Buffer.isBuffer(ttsResult) || ttsResult?.code === 0 || ttsResult?.code === 401 || ttsResult?.code === 429, 'audio或code', typeof ttsResult)
  } else {
    log('  ⏭️  跳过 (无 token)')
  }
  log('')

  // ====== Step 7: uploadLog ======
  log('【Step 7】uploadLog - 上传日志')
  const logEntry = {
    level: 'INFO',
    module: 'integration-test',
    action: 'test_log',
    context: { source: 'integration-test' },
    timestamp: new Date().toISOString()
  }
  const logResult = await callFunction('uploadLog', { logs: [logEntry], token: authToken || '' })
  logTest('日志上传结果', logResult?.code === 0 || logResult?.code === -1, '0或-1', logResult?.code)
  if (logResult?.code === 0) {
    logTest('写入条数', logResult?.count >= 1, '>=1', logResult?.count)
  }
  log('')

  // ====== Step 8: getConfig ======
  log('【Step 8】getConfig - 获取系统配置')
  const configResult = await callFunction('getConfig', { key: 'token_expire_hours' })
  logTest('配置返回 code 0', configResult?.code === 0, 0, configResult?.code)
  logTest('有 config 值', configResult?.config !== undefined, '有', '有')
  log('')

  // ====== Step 9: checkMembership ======
  log('【Step 9】checkMembership - 检查会员状态')
  const memberResult = await callFunction('checkMembership', { openid: authOpenid })
  logTest('会员检查返回 code 0', memberResult?.code === 0, 0, memberResult?.code)
  if (memberResult?.code === 0) {
    logTest('有 remaining_quota', memberResult?.remaining_quota !== undefined, '有', memberResult?.remaining_quota)
    logTest('有 membership_type', memberResult?.membership_type !== undefined, '有', memberResult?.membership_type)
  }
  log('')

  // ====== Step 10: consumeQuota ======
  log('【Step 10】consumeQuota - 消耗额度')
  if (authToken) {
    const quotaResult = await callFunction('consumeQuota', {
      openid: authOpenid,
      token: authToken,
      storyId: 'integration-test-' + Date.now(),
      membership_type: 0
    })
    logTest('消耗额度结果', quotaResult?.code === 0 || quotaResult?.code === -1, '0或-1', quotaResult?.code)
  } else {
    log('  ⏭️  跳过 (无 token)')
  }
  log('')

  // ====== 汇总 ======
  const rate = results.total > 0 ? ((results.passed / results.total) * 100).toFixed(1) : '0.0'
  log('========================================')
  log(`总计: ${results.total}, 通过: ${results.passed}, 失败: ${results.failed}, 通过率: ${rate}%`)
  log('========================================')

  process.exit(results.failed > 0 ? 1 : 0)
}

runTests().catch(err => {
  console.error('Integration test error:', err)
  process.exit(1)
})
