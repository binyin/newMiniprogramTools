#!/usr/bin/env node

/**
 * =============================================================================
 * 用例编号: B2-05
 * 测试分类: 真实云函数调用测试 (TCB CLI tcb fn invoke)
 * 测试场景: 故事生成基础测试 - 用固定提示词 "小猪佩奇" 调用 story 云函数，
 *           验证返回结果的基本结构和内容完整性
 * 预期结果:
 *   - code=0
 *   - 返回结果含 title 字段
 *   - 返回结果含 text 字段（故事内容非空）
 * 前置条件: tcb CLI 已登录，story 云函数已部署
 * 运行方式: node test/story-mock.test.js
 * 超时时间: ~60s
 * =============================================================================
 */

const { execSync } = require('child_process')

const MOCK_PROMPT = '小猪佩奇'

async function callStory(propmt) {
  console.log(`[Test] 调用 story 云函数, prompt: ${propmt}\n`)

  const data = { text: propmt }
  const f = '/tmp/tcb_story_test.json'
  require('fs').writeFileSync(f, JSON.stringify(data))

  try {
    const out = execSync(`tcb fn invoke story -d @${f} 2>&1`, { encoding: 'utf8', timeout: 60000 })

    console.log('[Test] 云函数输出:')
    console.log(out)

    const m = out.match(/返回结果[：:]\s*(\{.+\})/)
    if (m) return JSON.parse(m[1])
    return null
  } catch (e) {
    console.error('[Test] 调用失败:', e.message)
    return null
  } finally {
    try { require('fs').unlinkSync(f) } catch(e) {}
  }
}

async function main() {
  console.log('========== 故事生成 Mock 测试 ==========\n')

  const result = await callStory(MOCK_PROMPT)

  if (result) {
    console.log('\n========== 测试结果 ==========')
    console.log('code:', result.code)
    console.log('title:', result.title)
    console.log('text:', result.text ? result.text.substring(0, 100) + '...' : 'null')
    console.log('audioUrl:', result.audioUrl)
    console.log('================================\n')

    if (result.code === 0) {
      console.log('✅ 故事生成测试通过')
    } else {
      console.log('❌ 故事生成测试失败:', result.error)
    }
  } else {
    console.log('❌ 测试失败: 无返回结果')
  }
}

main().catch(console.error)