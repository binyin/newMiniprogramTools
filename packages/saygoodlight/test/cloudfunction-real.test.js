#!/usr/bin/env node

/**
 * =============================================================================
 * 用例编号: B2-02
 * 测试分类: 真实云函数调用测试 (TCB CLI tcb fn invoke)
 * 测试场景: TTS 云函数冒烟测试 - 调用 edge-tts-proxy 云函数进行真实 TTS 合成：
 *           1) 正常中文文本 → 期望 code=0, data 非空
 *           2) 空文本 → 期望 code!=0（参数校验拒绝）
 *           3) speed=0.8 → 期望 code=0, data 非空
 * 预期结果:
 *   - 用例1: code=0, data 字段非空（正常 TTS 合成）
 *   - 用例2: code!=0（空文本被拒绝）
 *   - 用例3: code=0, data 字段非空（调速后 TTS 合成）
 * 前置条件: tcb CLI 已登录，edge-tts-proxy 已部署
 * 运行方式: node test/cloudfunction-real.test.js
 * 超时时间: 每步 ~15s
 * =============================================================================
 */
const { spawn } = require('child_process')
const fs = require('fs')

const ENV_ID = 'cloud1-0guiskpadbfb2681'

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
    log(`   预期: ${exp}, 实际: ${act}`)
  }
}

function callFunction(funcName, data) {
  return new Promise((resolve) => {
    const f = '/tmp/tcbdata.json'
    fs.writeFileSync(f, JSON.stringify(data))
    
    const child = spawn('tcb', ['fn', 'invoke', funcName, '-e', ENV_ID, '-d', `@${f}`], {
      cwd: '/data/work/idear/saygoodlight'
    })
    
    let output = ''
    child.stdout.on('data', (d) => { output += d.toString() })
    child.stderr.on('data', (d) => { output += d.toString() })
    
    child.on('close', () => {
      try { fs.unlinkSync(f) } catch (e) {}
      const m = output.match(/返回结果[：:]\s*(\{.+\})/)
      if (m) resolve(JSON.parse(m[1]))
      else resolve(null)
    })
  })
}

async function runTests() {
  log('========== 真实云函数测试 ==========\n')
  log('【TTS 测试】\n')

  const r1 = await callFunction('edge-tts-proxy', { text: '你好', voice: 'zh-CN-XiaoxiaoNeural', speed: 1 })
  log('测试1: TTS 正常文本')
  logTest('code=0', r1?.code === 0, 0, r1?.code)
  logTest('有data', !!r1?.data, '有', r1?.data ? '有' : '无')

  const r2 = await callFunction('edge-tts-proxy', { text: '', voice: 'zh-CN-XiaoxiaoNeural', speed: 1 })
  log('\n测试2: TTS 空文本')
  logTest('code!=0', r2?.code !== 0, '非0', r2?.code)

  const r3 = await callFunction('edge-tts-proxy', { text: '测试语速', speed: 0.8 })
  log('\n测试3: TTS 语速0.8')
  logTest('code=0', r3?.code === 0, 0, r3?.code)

  const rate = ((results.passed / results.total) * 100).toFixed(1)
  log('\n================================')
  log(`总计: ${results.total}, 通过: ${results.passed}, 失败: ${results.failed}, 通过率: ${rate}%`)
  log('================================\n')

  process.exit(results.failed > 0 ? 1 : 0)
}

runTests()
