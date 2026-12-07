#!/usr/bin/env node

/**
 * =============================================================================
 * 用例编号: B1-08
 * 测试分类: 真实模拟器测试 (TCB CLI + 云存储)
 * 测试场景: 录音驱动故事生成 - 从云存储查询最近的用户录音文件(audio/*.mp3)，
 *           以其 audioFileID 调用 story 云函数，验证语音入口故事生成链路
 * 预期结果:
 *   - 成功查询到录音文件 audioFileID
 *   - story 云函数调用返回 code=0
 *   - 故事生成内容非空
 * 前置条件: 云存储中存在用户录音文件，tcb CLI 已登录
 * 运行方式: node test/audio_test.js
 * 超时时间: ~60s
 * =============================================================================
 */

const { execSync } = require('child_process')
const fs = require('fs')

async function getLatestAudioFileID() {
  console.log('[Test] 查询云存储中最近的录音文件...')
  
  try {
    const out = execSync('tcb storage list audio/', { encoding: 'utf8', timeout: 30000 })
    
    const lines = out.split('\n').filter(line => line.includes('.mp3'))
    if (lines.length > 0) {
      const lastLine = lines[lines.length - 1]
      const match = lastLine.match(/audio\/(\d+\.mp3)/)
      if (match) {
        const filename = match[1]
        const fileID = `cloud1-0guiskpadbfb2681://audio/${filename}`
        console.log('[Test] 最新文件:', fileID)
        return fileID
      }
    }
    return null
  } catch (e) {
    console.error('[Test] 查询失败:', e.message)
    return null
  }
}

async function callStoryWithAudio(audioFileID) {
  console.log(`[Test] 调用story云函数, audioFileID: ${audioFileID}\n`)
  
  const data = { audioFileID }
  const f = '/tmp/tcb_audio_test.json'
  fs.writeFileSync(f, JSON.stringify(data))
  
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
    try { fs.unlinkSync(f) } catch(e) {}
  }
}

async function main() {
  console.log('========== 录音驱动故事生成测试 ==========\n')
  
  const audioFileID = await getLatestAudioFileID()
  
  if (!audioFileID) {
    console.log('❌ 未找到录音文件')
    return
  }
  
  console.log('\n[Test] 开始调用story云函数...\n')
  const result = await callStoryWithAudio(audioFileID)
  
  if (result) {
    console.log('\n========== 测试结果 ==========')
    console.log('code:', result.code)
    console.log('title:', result.title)
    console.log('text:', result.text)
    console.log('audioUrl:', result.audioUrl)
    console.log('================================\n')
    
    if (result.code === 0) {
      console.log('✅ 测试通过: 故事生成成功')
    } else {
      console.log('❌ 测试失败:', result.error)
    }
  } else {
    console.log('❌ 测试失败: 无返回结果')
  }
}

main().catch(console.error)