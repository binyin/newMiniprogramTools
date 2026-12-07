#!/usr/bin/env node

/**
 * LLM 模型 benchmark 脚本
 * 对比 deepseek-ai/DeepSeek-V4-Flash vs deepseek-chat (V3)
 * 测量 TTFT (Time To First Token) 和总响应时间
 *
 * 用法:
 *   SILICON_FLOW_API_KEY=sk-xxx node scripts/benchmark-llm.js
 *   SILICON_FLOW_API_KEY=sk-xxx node scripts/benchmark-llm.js --iterations=5
 */

const BASE_URL = 'https://api.siliconflow.cn'

const MODELS = [
  { name: 'V4-Flash', model: 'deepseek-ai/DeepSeek-V4-Flash' },
  { name: 'V3 (deepseek-chat)', model: 'deepseek-chat' },
]

const STORY_PROMPT = '请根据以下主题口述一个儿童睡前故事：小兔子找月亮'
const SYSTEM_PROMPT = '你是一位温柔的中国妈妈，正在给3-6岁的孩子讲一个睡前故事。用中文口述，使用简单、生动、温暖的语言。'

const ITERATIONS = parseInt(process.argv.find(a => a.startsWith('--iterations='))?.split('=')[1] || '3', 10)

const API_KEY = process.env.SILICON_FLOW_API_KEY || process.env.SILICONFLOW_API_KEY
if (!API_KEY) {
  console.error('Error: SILICON_FLOW_API_KEY 环境变量未设置')
  console.error('用法: SILICON_FLOW_API_KEY=sk-xxx node scripts/benchmark-llm.js')
  process.exit(1)
}

async function fetchWithTTFT(url, body) {
  const requestStart = Date.now()
  let firstTokenTime = 0
  let fullText = ''

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`,
      'Accept': 'text/event-stream',
    },
    body: JSON.stringify({ ...body, stream: true }),
  })

  if (!response.ok) {
    const text = await response.text()
    return { error: `HTTP ${response.status}: ${text.substring(0, 200)}`, ttft: -1, totalMs: Date.now() - requestStart }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let isFirst = true

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith(':')) continue
      if (trimmed === 'data: [DONE]') continue
      if (!trimmed.startsWith('data: ')) continue

      const jsonStr = trimmed.slice(6)
      try {
        const data = JSON.parse(jsonStr)
        const content = data?.choices?.[0]?.delta?.content
        if (content) {
          if (isFirst) {
            firstTokenTime = Date.now()
            isFirst = false
          }
          fullText += content
        }
      } catch {
        // skip parse errors
      }
    }
  }

  const totalMs = Date.now() - requestStart
  const ttft = firstTokenTime ? firstTokenTime - requestStart : -1

  return { ttft, totalMs, textLength: fullText.length, textPreview: fullText.substring(0, 80) }
}

async function runBenchmark() {
  console.log('\n=== LLM 模型基准测试 ===')
  console.log(`API: ${BASE_URL}`)
  console.log(`Prompt: "${STORY_PROMPT}"`)
  console.log(`迭代次数: ${ITERATIONS}`)
  console.log(`时间: ${new Date().toISOString()}\n`)

  const results = []

  for (const modelInfo of MODELS) {
    console.log(`\n--- ${modelInfo.name} (${modelInfo.model}) ---`)

    for (let i = 1; i <= ITERATIONS; i++) {
      process.stdout.write(`  Run ${i}/${ITERATIONS}... `)
      const result = await fetchWithTTFT(`${BASE_URL}/v1/chat/completions`, {
        model: modelInfo.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: STORY_PROMPT },
        ],
        temperature: 0.8,
        max_tokens: 1600,
      })

      result.modelName = modelInfo.name
      result.modelId = modelInfo.model
      result.runIndex = i
      results.push(result)

      if (result.error) {
        console.log(`错误: ${result.error}`)
      } else {
        console.log(`TTFT=${result.ttft}ms, 总耗时=${result.totalMs}ms, 长度=${result.textLength}字`)
      }

      await new Promise(r => setTimeout(r, 1000))
    }
  }

  console.log('\n=== 汇总 ===\n')
  const summary = {}
  for (const modelInfo of MODELS) {
    const runs = results.filter(r => r.modelName === modelInfo.name && !r.error)
    if (runs.length === 0) {
      console.log(`${modelInfo.name}: 所有请求均失败`)
      summary[modelInfo.name] = { error: 'all failed' }
      continue
    }

    const avgTTFT = Math.round(runs.reduce((s, r) => s + r.ttft, 0) / runs.length)
    const avgTotal = Math.round(runs.reduce((s, r) => s + r.totalMs, 0) / runs.length)
    const minTTFT = Math.min(...runs.map(r => r.ttft))
    const maxTTFT = Math.max(...runs.map(r => r.ttft))

    console.log(`${modelInfo.name}:`)
    console.log(`  TTFT:   平均=${avgTTFT}ms  最小=${minTTFT}ms  最大=${maxTTFT}ms`)
    console.log(`  总耗时: 平均=${avgTotal}ms  最小=${Math.min(...runs.map(r => r.totalMs))}ms  最大=${Math.max(...runs.map(r => r.totalMs))}ms`)

    summary[modelInfo.name] = {
      modelId: modelInfo.model,
      avgTTFT, avgTotal, minTTFT, maxTTFT,
      minTotal: Math.min(...runs.map(r => r.totalMs)),
      maxTotal: Math.max(...runs.map(r => r.totalMs)),
      runCount: runs.length,
    }
  }

  const reportFile = `/tmp/llm-benchmark-${Date.now()}.json`
  require('fs').writeFileSync(reportFile, JSON.stringify({
    timestamp: new Date().toISOString(),
    config: { baseUrl: BASE_URL, iterations: ITERATIONS, prompt: STORY_PROMPT },
    summary,
    raw: results,
  }, null, 2))
  console.log(`\n完整报告已保存: ${reportFile}`)
}

runBenchmark().catch(e => {
  console.error('Fatal:', e)
  process.exit(1)
})