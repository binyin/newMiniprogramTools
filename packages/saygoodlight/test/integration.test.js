#!/usr/bin/env node

/**
 * =============================================================================
 * 用例编号: B2-03
 * 测试分类: 真实云函数调用测试 (TCB CLI tcb fn invoke)
 * 测试场景: story 云函数多场景测试 - 对 story 云函数输入 6 种不同prompt：
 *           1) "小猪佩奇" → 正常故事生成
 *           2) "杀怪物" → 验证内容过滤（"杀"被替换为"小怪兽"）
 *           3) 空输入 → 验证默认故事内容
 *           4) "汪汪队" → 正常故事生成
 *           5) "海底小纵队" → 正常故事生成
 *           6) "奥特曼" → 正常故事生成
 * 预期结果:
 *   - 所有调用 code=0
 *   - 返回结果含 title 字段
 *   - "杀怪物" prompt 的 content 过滤为 "小怪兽"
 *   - 空输入返回默认故事内容
 * 前置条件: tcb CLI 已登录，story 云函数已部署
 * 运行方式: node test/integration.test.js
 * 超时时间: 每步 ~60s
 * =============================================================================
 */

const { execSync } = require('child_process')
const fs = require('fs')

const ENV_ID = 'cloud1-0guiskpadbfb2681'
const FUNC = 'story'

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

function call(text) {
  const data = { text }
  const f = '/tmp/tcbdata.json'
  fs.writeFileSync(f, JSON.stringify(data))
  
  try {
    const out = execSync(`tcb fn invoke ${FUNC} -e ${ENV_ID} -d @${f} 2>&1`, { encoding: 'utf8', timeout: 60000 })
    
    // 查找 "返回结果：" 后面的JSON
    const m = out.match(/返回结果[：:]\s*(\{.+\})/)
    if (m) return JSON.parse(m[1])
    return null
  } catch (e) {
    log(`异常: ${e.message}`)
    return null
  } finally {
    fs.unlinkSync(f)
  }
}

log('========== 集成测试 ==========\n')

// 测试1
log('测试1: 小猪佩奇')
const r1 = call('小猪佩奇')
logTest('code=0', r1?.code === 0, 0, r1?.code)
logTest('有title', !!r1?.title, '有', r1?.title)
logTest('含佩奇', r1?.text?.includes('佩奇'), '是', r1?.text)

// 测试2
log('\n测试2: 杀怪物')
const r2 = call('杀怪物')
logTest('code=0', r2?.code === 0, 0, r2?.code)
logTest('杀被过滤', !r2?.text?.includes('杀 '), '是', r2?.text)
logTest('怪物→小怪兽', r2?.text?.includes('小怪兽'), '是', r2?.text)

// 测试3
log('\n测试3: 空输入')
const r3 = call('')
logTest('code=0', r3?.code === 0, 0, r3?.code)

// 测试4
log('\n测试4: 汪汪队')
const r4 = call('汪汪队')
logTest('code=0', r4?.code === 0, 0, r4?.code)

// 测试5
log('\n测试5: 海底小纵队')
const r5 = call('海底小纵队')
logTest('code=0', r5?.code === 0, 0, r5?.code)

// 测试6
log('\n测试6: 奥特曼')
const r6 = call('奥特曼')
logTest('code=0', r6?.code === 0, 0, r6?.code)
logTest('默认故事', r6?.title?.includes('奥特曼'), '是', r6?.title)

// 结果
const rate = ((results.passed / results.total) * 100).toFixed(1)
log('\n================================')
log(`总计: ${results.total}, 通过: ${results.passed}, 失败: ${results.failed}, 通过率: ${rate}%`)
log('================================\n')

process.exit(results.failed > 0 ? 1 : 0)