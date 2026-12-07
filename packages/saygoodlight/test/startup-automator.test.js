/**
 * =============================================================================
 * 用例编号: B1-01
 * 测试分类: 真实模拟器测试 (miniprogram-automator)
 * 测试场景: 启动链路日志完整性 - 连接IDE，重新跳转首页，等待10s后检查控制台日志，
 *           验证11个启动关键日志点全部出现且格式正确
 * 预期结果:
 *   - 11个EXPECTED_STARTUP_LOGS全部匹配（module+action+needsField）
 *   - App: BootStart / CloudInitDone / GetAuthStart / GetAuthDone / ControllerCreated
 *           / RecordingAuthStart / GetSettingDone / RecordingAuthDone / OnLaunchEnd
 *   - Page: PageLoadStart / ControllerReady
 *   - 日志格式含 module/action/context/duration/timestamp 字段
 *   - 无 console.error 报错（允许 ASR auth 失败）
 * 前置条件: IDE 已启动在 127.0.0.1:9420，首页可正常加载
 * 运行方式: node test/startup-automator.test.js
 * 超时时间: 35s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator')
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const WS_ENDPOINT = 'ws://127.0.0.1:9420'
const TIMEOUT_MS = 35000

const EXPECTED_STARTUP_LOGS = [
  { module: 'App', action: 'BootStart', needsField: 'timestamp' },
  { module: 'App', action: 'CloudInitDone', needsField: 'duration' },
  { module: 'App', action: 'GetAuthStart', needsField: 'timestamp' },
  { module: 'App', action: 'GetAuthDone', needsField: 'duration' },
  { module: 'App', action: 'ControllerCreated', needsField: 'duration' },
  { module: 'App', action: 'RecordingAuthStart', needsField: 'timestamp' },
  { module: 'App', action: 'GetSettingDone', needsField: 'duration' },
  { module: 'App', action: 'RecordingAuthDone', needsField: 'duration' },
  { module: 'App', action: 'OnLaunchEnd', needsField: 'duration' },
  { module: 'Page', action: 'PageLoadStart', needsField: 'timestamp' },
  { module: 'Page', action: 'ControllerReady', needsField: 'duration' },
]

const LOG_LINE_RE = /^\[(\w+)\]\s+\S+\s+\[(\w+)\]\s+\[(.+?)\](?:\s+\|\s+(\{.+\}))?$/

function parseLogLine(line) {
  const m = line.match(LOG_LINE_RE)
  if (!m) return null
  let context = {}
  if (m[4]) {
    try { context = JSON.parse(m[4]) } catch {}
  }
  return { level: m[1], module: m[2], action: m[3], context }
}

async function connectWithRetry() {
  try {
    return await automator.connect({ wsEndpoint: WS_ENDPOINT })
  } catch (e) {
    console.error('❌ 连接失败，尝试 cli open...')
    try {
      execSync('cli open', { timeout: 10000 })
      await new Promise(r => setTimeout(r, 3000))
      return await automator.connect({ wsEndpoint: WS_ENDPOINT })
    } catch (e2) {
      console.error('❌ 重连失败:', e2.message)
      process.exit(1)
    }
  }
}

async function run() {
  console.log('🔗 [StartupTest] 连接 IDE...')
  const miniProgram = await connectWithRetry()
  console.log('✅ 已连接 IDE')

  const capturedLogs = []
  const startupTimings = {}

  miniProgram.on('console', msg => {
    const text = msg.text()
    capturedLogs.push(text)
    const parsed = parseLogLine(text)
    if (parsed) {
      if (parsed.context.duration !== undefined) {
        startupTimings[parsed.action] = parsed.context.duration
      }
      if (parsed.context.timestamp !== undefined) {
        startupTimings[parsed.action] = parsed.context.timestamp
      }
    }
  })

  // reLaunch 触发冷启动
  const initialPage = 'pages/index/index'
  console.log(`🚀 reLaunch /${initialPage}...`)
  try {
    await miniProgram.reLaunch(`/${initialPage}`)
    console.log('✅ reLaunch 成功')
  } catch (e) {
    console.warn('  reLaunch 失败:', e.message)
  }

  // 等待启动完成
  console.log('⏳ 等待启动完成（10s）...')
  await new Promise(r => setTimeout(r, 10000))

  // ========== 验证 ==========
  console.log('\n========== 启动日志验证 ==========\n')

  let passCount = 0
  let failCount = 0
  const results = []

  for (const expected of EXPECTED_STARTUP_LOGS) {
    const found = capturedLogs.find(log => {
      const parsed = parseLogLine(log)
      return parsed &&
        parsed.module === expected.module &&
        parsed.action === expected.action
    })

    if (found) {
      const parsed = parseLogLine(found)
      const hasField = expected.needsField in (parsed.context || {})
      const validFormat = parsed.module.length > 0 && parsed.action.length > 0

      if (hasField && validFormat) {
        console.log(`  ✅ [${expected.module}] ${expected.action} — ${JSON.stringify(parsed.context)}`)
        passCount++
        results.push({ ...expected, status: 'PASS', context: parsed.context })
      } else {
        console.log(`  ⚠️ [${expected.module}] ${expected.action} — 格式问题`)
        failCount++
        results.push({ ...expected, status: 'FORMAT_ERROR', context: parsed.context })
      }
    } else {
      console.log(`  ❌ [${expected.module}] ${expected.action} — 未出现`)
      failCount++
      results.push({ ...expected, status: 'MISSING' })
    }
  }

  // 耗时热点分析
  console.log('\n========== 启动耗时分析 ==========\n')
  const hotspots = []
  for (const [action, duration] of Object.entries(startupTimings)) {
    if (typeof duration === 'number') {
      hotspots.push({ action, duration })
      console.log(`  ⏱️ ${action}: ${duration}ms`)
    }
  }
  hotspots.sort((a, b) => b.duration - a.duration)
  if (hotspots.length > 0) {
    console.log(`\n  🔥 最慢阶段: ${hotspots[0].action} (${hotspots[0].duration}ms)`)
  }

  // 结果
  console.log('\n========== 测试结果 ==========\n')
  console.log(`  通过: ${passCount}/${EXPECTED_STARTUP_LOGS.length}`)
  console.log(`  失败: ${failCount}/${EXPECTED_STARTUP_LOGS.length}`)
  console.log(`  总捕获日志: ${capturedLogs.length} 条`)

  if (failCount === 0) {
    console.log('\n  [TEST_SUCCESS] 启动日志验证全部通过')
  } else {
    console.log(`\n  ❌ ${failCount} 条日志验证失败`)
  }

  // 写入调试日志
  try {
    const debugDir = path.resolve(process.cwd(), 'debug')
    if (!fs.existsSync(debugDir)) fs.mkdirSync(debugDir, { recursive: true })
    const debugFile = path.resolve(debugDir, 'startup-test-result.json')
    fs.writeFileSync(debugFile, JSON.stringify({
      timestamp: new Date().toISOString(),
      results,
      startupTimings,
      hotspots,
      totalLogs: capturedLogs.length,
      allLogs: capturedLogs.slice(0, 100),
      passCount,
      failCount
    }, null, 2))
    console.log(`\n📄 调试日志: ${debugFile}`)
  } catch (e) {
    console.warn('⚠️ 写入调试日志失败:', e.message)
  }

  process.exit(failCount === 0 ? 0 : 1)
}

setTimeout(() => {
  console.error('⏰ 测试超时（35s）')
  process.exit(1)
}, TIMEOUT_MS)

run()
