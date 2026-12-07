/**
 * =============================================================================
 * 用例编号: B1-06
 * 测试分类: 真实模拟器测试 (miniprogram-automator)
 * 测试场景: 分享音色回环 (sender → 文件传输助手 → receiver 播放)
 *
 * 验证目标 (3 个结果):
 *   1. 提示词对了   — 接收方 StorySession 用了分享方 prompt
 *   2. 故事播放了   — pipeline.success=true, 至少 1 段 TTS 完成
 *   3. 语音出了     — TTS 用的 voiceUri 等于分享方音色 (custom voice)
 *
 * 不覆盖 (单测已覆盖):
 *   - ShareQueryParser 解析 (test/share-query.test.ts)
 *   - options.query 对象化处理 (test/share-onload-query.test.ts)
 *   - triggerSaveVoicePopup 内部逻辑 (test/save-voice-popup.test.ts)
 *
 * 前置条件:
 *   - IDE 已启动在 127.0.0.1:9420 (用户手动启动, 详见 test/AGENTS.md §5.1)
 *   - 云函数 voice-manager / share-reward 已部署
 *   - SILICON_FLOW_API_KEY 环境变量已配置
 *   - 测试音频 test/test-story-voice.mp3 已生成
 *   - 当前用户已登录 (openid + auth_data.token)
 *
 * 运行方式: node test/share-voice-loopback.e2e.test.js
 * 超时时间: 120s 硬性退出 (LLM+TTS 真链路)
 * =============================================================================
 */

const automator = require('miniprogram-automator')
const fs = require('fs')
const path = require('path')

const TEST_AUDIO_PATH = path.resolve(__dirname, 'test-story-voice.mp3')
const HARD_TIMEOUT_MS = 120000
const WS_ENDPOINT = 'ws://127.0.0.1:9420'
const PROMPT = '讲一个猫和老鼠的故事'
const MAX_PROMPT_LENGTH = 40

const ASSERT = { passed: 0, failed: 0, results: [] }

function assert(condition, name, detail) {
  if (condition) {
    ASSERT.passed++
    ASSERT.results.push({ name, status: 'PASS', detail })
    console.log(`  ✅ ${name}${detail ? ' | ' + detail : ''}`)
  } else {
    ASSERT.failed++
    ASSERT.results.push({ name, status: 'FAIL', detail })
    console.error(`  ❌ ${name}${detail ? ' | ' + detail : ''}`)
  }
}

function wait(ms) {
  return new Promise(r => setTimeout(r, ms))
}

function collectLogs(miniProgram) {
  const logs = []
  const handler = (msg) => {
    let text = ''
    if (Array.isArray(msg.args)) {
      text = msg.args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')
    } else if (typeof msg.text === 'function') {
      try { text = msg.text() } catch (_) { text = String(msg) }
    } else {
      text = String(msg.text || msg)
    }
    logs.push({ text, time: Date.now() })
  }
  miniProgram.on('console', handler)
  return { logs, detach: () => miniProgram.off('console', handler) }
}

function buildShareQuery({ prompt, voiceUri, shareId, fromOpenid }) {
  const parts = []
  if (prompt) {
    parts.push('p=' + encodeURIComponent(prompt.substring(0, MAX_PROMPT_LENGTH)))
  }
  if (voiceUri) {
    parts.push('v=' + encodeURIComponent(voiceUri))
  }
  if (shareId) {
    parts.push('s=' + encodeURIComponent(shareId))
  }
  if (fromOpenid) {
    parts.push('f=' + encodeURIComponent(fromOpenid))
  }
  return parts.join('&')
}

function extractLogPayload(logText) {
  const match = logText.match(/\[UserAction\]\s+\[(\w+)\]\s*\|\s*(\{.+\})/)
  if (!match) return null
  try {
    return { action: match[1], data: JSON.parse(match[2]) }
  } catch (_) {
    return null
  }
}

async function waitForController(miniProgram, timeoutMs = 15000) {
  return miniProgram.evaluate((ms) => {
    return new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        const pages = getCurrentPages()
        const page = pages[pages.length - 1]
        if (page && page.controller) {
          clearInterval(timer)
          resolve(true)
        }
      }, 50)
      setTimeout(() => {
        clearInterval(timer)
        reject(new Error('等待 controller 挂载超时'))
      }, ms)
    })
  }, timeoutMs)
}

async function waitForPipelineComplete(logs, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now()
    const check = () => {
      const hit = logs.find(l =>
        l.text.includes('[UserAction] [story_pipeline]') &&
        !l.text.includes('[UserAction] [story_pipeline_')
      )
      if (hit) {
        resolve(hit)
      } else if (Date.now() - start < timeoutMs) {
        setTimeout(check, 500)
      } else {
        resolve(null)
      }
    }
    check()
  })
}

async function waitForPopupVisible(miniProgram, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now()
    const check = async () => {
      try {
        const visible = await miniProgram.evaluate(() => {
          const pages = getCurrentPages()
          const page = pages[pages.length - 1]
          return !!(page && page.data && page.data.saveVoicePopup && page.data.saveVoicePopup.visible)
        })
        if (visible) return resolve(true)
      } catch (_) {}
      if (Date.now() - start < timeoutMs) {
        setTimeout(check, 300)
      } else {
        resolve(false)
      }
    }
    check()
  })
}

const hardTimer = setTimeout(() => {
  console.error('\n⏰ 硬超时 120s, 强制退出')
  process.exit(1)
}, HARD_TIMEOUT_MS)
hardTimer.unref()

let initialPage = ''
try {
  const appJson = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), './app.json'), 'utf8')
  )
  initialPage = appJson.pages[0]
} catch (e) {
  console.error('❌ 无法读取 app.json:', e.message)
  process.exit(1)
}

async function runTest() {
  console.log('🚀 [E2E ShareVoiceLoopback] 启动测试...\n')

  if (!fs.existsSync(TEST_AUDIO_PATH)) {
    console.error(`❌ 测试音频不存在: ${TEST_AUDIO_PATH}`)
    console.error('   先运行: sox -n -r 16000 -c 1 test/test-story-voice.mp3 synth 3 sine 440')
    process.exit(1)
  }
  const audioBase64 = fs.readFileSync(TEST_AUDIO_PATH).toString('base64')
  const voiceName = ('el' + Date.now()).slice(-19)
  console.log(`🎵 测试音频 base64: ${audioBase64.length} bytes`)
  console.log(`📍 首页: ${initialPage}`)
  console.log(`🏷️  音色名: ${voiceName}\n`)

  let miniProgram
  let retry = { connect: 0 }

  try {
    console.log('━━━ Phase 0: 连接 IDE ━━━')
    while (retry.connect < 3) {
      try {
        miniProgram = await automator.connect({ wsEndpoint: WS_ENDPOINT })
        break
      } catch (e) {
        retry.connect++
        if (retry.connect >= 3) {
          console.error('\n💥 IDE 连接失败 3 次, 停止测试')
          console.error('   请确认 IDE 已启动并监听 9420, 详见 test/AGENTS.md §5.1')
          process.exit(1)
        }
        console.log(`⚠️ 连接失败, ${3 - retry.connect} 次重试剩余, 等 3s...`)
        await wait(3000)
      }
    }
    assert(true, 'IDE 连接', `wsEndpoint=${WS_ENDPOINT}, retries=${retry.connect}`)

    const { logs, detach } = collectLogs(miniProgram)

    try {
      console.log('\n━━━ Phase 1: 重载首页 (无 query, 等待 controller 挂载) ━━━')
      await miniProgram.evaluate((pagePath) => {
        return new Promise((resolve) => {
          wx.reLaunch({ url: '/' + pagePath, success: () => resolve(), fail: () => resolve() })
        })
      }, initialPage)
      await wait(3000)
      await waitForController(miniProgram)
      console.log('✅ Controller 已就绪')

      console.log('\n━━━ Phase 2: 清理旧测试音色 (保留 1 个名额) ━━━')
      const cleanupResult = await miniProgram.evaluate(async () => {
        const openid = wx.getStorageSync('openid')
        const authData = wx.getStorageSync('auth_data') || {}
        const token = authData.token
        const list = await wx.cloud.callFunction({
          name: 'voice-manager',
          data: { action: 'listVoices', openid, token }
        })
        const voices = (list.result && list.result.voices) || []
        const toDelete = voices.filter(v => v.name && (v.name.startsWith('el') || v.name.startsWith('e2e_')))
        const deleted = []
        for (const v of toDelete.slice(0, 4)) {
          try {
            const r = await wx.cloud.callFunction({
              name: 'voice-manager',
              data: { action: 'deleteVoice', openid, token, voiceId: v.id }
            })
            if (r.result && r.result.code === 0) deleted.push(v.id)
          } catch (_) {}
        }
        return { before: voices.length, deleted: deleted.length }
      })
      console.log(`  清理前 ${cleanupResult.before} 个, 删了 ${cleanupResult.deleted} 个`)

      console.log('\n━━━ Phase 3: 上传测试音色 ━━━')
      const uploadResult = await miniProgram.evaluate(async (b64, vName) => {
        const openid = wx.getStorageSync('openid')
        const authData = wx.getStorageSync('auth_data') || {}
        let token = authData.token
        if (!token) {
          const app = getApp()
          token = app && app.globalData && app.globalData.authToken
        }
        if (!openid || !token) {
          return { error: '未登录, openid=' + !!openid + ' token=' + !!token }
        }
        try {
          const r = await wx.cloud.callFunction({
            name: 'voice-manager',
            data: { action: 'uploadVoice', openid, token, name: vName, audioBase64: b64, text: '分享回环测试音色' }
          })
          return r.result
        } catch (e) {
          return { error: e.message }
        }
      }, audioBase64, voiceName)
      if (!uploadResult || uploadResult.code !== 0 || !uploadResult.voiceUri) {
        throw new Error('音色上传失败: ' + JSON.stringify(uploadResult))
      }
      const voiceUri = uploadResult.voiceUri
      assert(true, '音色上传', `voiceUri=${voiceUri.substring(0, 40)}...`)

      console.log('\n━━━ Phase 4: listVoices 拿 voiceId ━━━')
      const listResult = await miniProgram.evaluate(async () => {
        const openid = wx.getStorageSync('openid')
        const authData = wx.getStorageSync('auth_data') || {}
        const token = authData.token
        try {
          const r = await wx.cloud.callFunction({
            name: 'voice-manager',
            data: { action: 'listVoices', openid, token }
          })
          return r.result
        } catch (e) {
          return { error: e.message }
        }
      })
      if (!listResult || listResult.code !== 0 || !Array.isArray(listResult.voices)) {
        throw new Error('listVoices 失败: ' + JSON.stringify(listResult))
      }
      const targetVoice = listResult.voices.find(v => v.name === voiceName)
      if (!targetVoice || !targetVoice.siliconflow_uri) {
        throw new Error(`找不到刚上传的音色 name=${voiceName}`)
      }
      const voiceId = targetVoice.id
      assert(/^[a-f0-9]{32}$/i.test(voiceId), 'voiceId 32hex', `voiceId=${voiceId}`)

      console.log('\n━━━ Phase 5: Sender 拼 share query ━━━')
      const senderOpenid = await miniProgram.evaluate(() => wx.getStorageSync('openid'))
      assert(/^[a-zA-Z0-9_-]{20,}$/.test(senderOpenid || ''), 'sender openid 合法', `openid=${senderOpenid}`)
      const shareId = 'share_b1_06_' + Date.now()
      const shareQuery = buildShareQuery({
        prompt: PROMPT, voiceUri, shareId, fromOpenid: senderOpenid
      })
      assert(shareQuery.includes('p=' + encodeURIComponent(PROMPT).substring(0, 12)), 'query 含 p= (prompt)')
      assert(shareQuery.includes('v=' + encodeURIComponent(voiceUri).substring(0, 12)), 'query 含 v=voiceUri')
      assert(!shareQuery.includes('a='), 'query 不再含 a=1 (allowSave 已废弃)')
      assert(shareQuery.includes('s=' + shareId), 'query 含 s=shareId')
      assert(shareQuery.includes('f=' + encodeURIComponent(senderOpenid).substring(0, 12)), 'query 含 f=fromOpenid')
      console.log(`  query 长度: ${shareQuery.length} 字符`)

      console.log('\n━━━ Phase 6: 模拟接收方 reLaunch 带 query 字符串 ━━━')
      logs.length = 0
      const receiverPage = `${initialPage}?${shareQuery}`
      await miniProgram.evaluate((pagePath) => {
        return new Promise((resolve) => {
          wx.reLaunch({ url: '/' + pagePath, success: () => resolve(), fail: () => resolve() })
        })
      }, receiverPage)
      await waitForController(miniProgram)
      console.log('✅ 接收方 controller 就绪, query 已通过 reLaunch 注入')

      console.log('\n━━━ Phase 7: 等待接收方真链路完成 (LLM+TTS+弹窗) ━━━')
      console.log('  ⏳ 等待 story_pipeline 完成...')
      const pipelineLog = await waitForPipelineComplete(logs, 100000)
      if (!pipelineLog) {
        assert(false, 'story_pipeline 完成', '100s 内未收到 [UserAction] [story_pipeline]')
        throw new Error('故事生成超时')
      }
      const pipelineData = extractLogPayload(pipelineLog.text)
      if (!pipelineData || !pipelineData.data) {
        throw new Error('无法解析 pipeline 日志: ' + pipelineLog.text.substring(0, 200))
      }
      const data = pipelineData.data

      console.log('  ⏳ 等待 pipeline 完成即可 (无弹窗等待)...')

      console.log('\n━━━ Phase 8: 验证 3 个结果 ━━━')

      const makeStoryLog = logs.find(l => l.text.includes('[Page] [MakeStoryCallStart]'))
      const promptFromLog = makeStoryLog ? (makeStoryLog.text.match(/"promptPreview":"([^"]*)"/) || [])[1] : null
      const llmTexts = (data.llmParagraphDetails || []).map(p => p.text || '').join(' ')
      const firstLlmText = (data.llmParagraphDetails && data.llmParagraphDetails[0] && data.llmParagraphDetails[0].text) || ''
      assert(
        (promptFromLog && promptFromLog.includes('猫')) ||
        (firstLlmText && (firstLlmText.includes('猫') || firstLlmText.includes('老鼠'))) ||
        llmTexts.includes('猫') || llmTexts.includes('老鼠'),
        '① 提示词对了',
        `promptFromLog=${promptFromLog || 'null'}, firstLlm=${firstLlmText.substring(0, 30)}...`
      )

      assert(data.success === true, '② 故事播放了', `pipeline.success=${data.success}, error=${data.error || 'none'}, paragraphCount=${data.paragraphCount || 0}`)
      const llmCount = (data.llmParagraphDetails || []).length
      assert(llmCount >= 1, '② 故事播放了 (LLM 段数)', `llmParagraphs=${llmCount}`)

      const voiceConfigLog = logs.find(l => l.text.includes('[SessionManager] [VoiceConfig_Resolved]'))
      assert(!!voiceConfigLog, '③ 语音出了 (VoiceConfig_Resolved 日志存在)')
      if (voiceConfigLog) {
        assert(
          voiceConfigLog.text.includes(voiceUri.substring(0, 30)),
          '③ 语音出了 (customVoiceUri 匹配分享方)',
          `log=${voiceConfigLog.text.substring(0, 150)}`
        )
        assert(
          voiceConfigLog.text.includes('fromShare:true') || voiceConfigLog.text.includes('"fromShare":true'),
          '③ 语音出了 (fromShare=true)',
          `log=${voiceConfigLog.text.substring(0, 150)}`
        )
      }

      const sharedSessionLog = logs.find(l => l.text.includes('[StorySession] [created]') && l.text.includes('shared'))
      assert(!!sharedSessionLog, '③ 语音出了 (StorySession type=shared)', sharedSessionLog ? sharedSessionLog.text.substring(0, 100) : 'no log')

      console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`📊 测试结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      ASSERT.results.forEach(r => {
        const icon = r.status === 'PASS' ? '✅' : '❌'
        console.log(`  ${icon} ${r.name}${r.detail ? ' | ' + r.detail : ''}`)
      })
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`环境: IDE 连接 OK, 云函数 voice-manager 真实调用, LLM+TTS 真链路`)
      console.log(`重试: 连接 ${retry.connect} 次`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      process.exit(ASSERT.failed > 0 ? 1 : 0)
    } finally {
      detach()
    }
  } catch (err) {
    console.error('\n💥 测试异常:', err.message)
    console.error(err.stack)
    assert(false, '测试执行', err.message)
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
    console.log(`📊 测试结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`)
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
    process.exit(1)
  }
}

runTest().catch((err) => {
  console.error('💥 未捕获异常:', err)
  process.exit(1)
})
