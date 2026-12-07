/**
 * 前端 logger 核心逻辑单元测试
 * 测试率限、分块、条目构建等纯逻辑
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

// ====== 率限逻辑 ======
const ERROR_RATE_KEY: Record<string, number> = {}

function isRateLimited(module: string, action: string, windowSeconds: number = 60): boolean {
  const key = `${module}:${action}`
  const now = Date.now()
  const lastTime = ERROR_RATE_KEY[key] || 0
  const windowMs = windowSeconds * 1000
  if (now - lastTime < windowMs) {
    return true
  }
  ERROR_RATE_KEY[key] = now
  return false
}

function resetRateLimit() {
  Object.keys(ERROR_RATE_KEY).forEach(k => delete ERROR_RATE_KEY[k])
}

// ====== 日志条目构建 ======
function buildLogEntry(
  level: string,
  module: string,
  action: string,
  context: any = {},
  error: any = null
) {
  const entry: any = {
    level,
    module,
    action,
    context: context || {},
    timestamp: new Date().toISOString(),
    client_info: {} // 测试环境不模拟 getSystemInfoSync
  }
  if (error) {
    entry.error = {
      message: error.errMsg || error.message || 'Unknown Error',
      detail: error
    }
  }
  return entry
}

// ====== 缓冲队列逻辑 ======
interface LogEntry {
  level: string
  module: string
  action: string
  timestamp: string
  context: any
  [key: string]: any
}

class BatchBuffer {
  buffer: LogEntry[] = []
  flushCount = 0
  maxBatchSize: number
  batchThreshold: number
  onFlush: ((batch: LogEntry[]) => Promise<void>) | null = null

  constructor(maxBatchSize = 20, batchThreshold = 10) {
    this.maxBatchSize = maxBatchSize
    this.batchThreshold = batchThreshold
  }

  enqueue(entry: LogEntry): boolean {
    this.buffer.push(entry)
    if (this.buffer.length >= this.batchThreshold) {
      this.flush()
      return true
    }
    return false
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return
    const batch = this.buffer.splice(0, this.maxBatchSize)
    this.flushCount++
    if (this.onFlush) {
      await this.onFlush(batch)
    }
  }

  get size(): number {
    return this.buffer.length
  }

  clear(): void {
    this.buffer = []
    this.flushCount = 0
  }
}

// ====== 率限测试 ======
describe('isRateLimited', () => {
  beforeEach(() => {
    resetRateLimit()
  })

  it('首次调用不限制', () => {
    expect(isRateLimited('Test', 'error')).toBe(false)
  })

  it('同 module+action 1 秒内再次调用被限制', () => {
    isRateLimited('Test', 'error')
    expect(isRateLimited('Test', 'error')).toBe(true)
  })

  it('不同 action 不互相影响', () => {
    isRateLimited('Test', 'error1')
    expect(isRateLimited('Test', 'error2')).toBe(false)
  })

  it('不同 module 不互相影响', () => {
    isRateLimited('ModuleA', 'error')
    expect(isRateLimited('ModuleB', 'error')).toBe(false)
  })
})

// ====== 日志条目构建测试 ======
describe('buildLogEntry', () => {
  it('包含 level/module/action', () => {
    const entry = buildLogEntry('ERROR', 'Test', 'crash')
    expect(entry.level).toBe('ERROR')
    expect(entry.module).toBe('Test')
    expect(entry.action).toBe('crash')
  })

  it('context 默认为空对象', () => {
    const entry = buildLogEntry('INFO', 'Test', 'start')
    expect(entry.context).toEqual({})
  })

  it('包含 timestamp', () => {
    const entry = buildLogEntry('INFO', 'Test', 'start')
    expect(entry.timestamp).toBeDefined()
    expect(new Date(entry.timestamp).getTime()).not.toBeNaN()
  })

  it('错误时包含 error.message', () => {
    const err = new Error('connection failed')
    const entry = buildLogEntry('ERROR', 'Test', 'fail', {}, err)
    expect(entry.error).toBeDefined()
    expect(entry.error!.message).toBe('connection failed')
  })

  it('错误时包含 error.detail', () => {
    const err = new Error('timeout')
    const entry = buildLogEntry('ERROR', 'Test', 'fail', {}, err)
    expect(entry.error!.detail).toBe(err)
  })
})

// ====== 缓冲队列测试 ======
describe('BatchBuffer', () => {
  let buffer: BatchBuffer

  beforeEach(() => {
    buffer = new BatchBuffer(20, 3)
  })

  it('enqueue 增加条目', () => {
    const entry: LogEntry = { level: 'INFO', module: 'Test', action: 'start', timestamp: new Date().toISOString(), context: {} }
    buffer.enqueue(entry)
    expect(buffer.size).toBe(1)
  })

  it('条数达到阈值时触发 flush', () => {
    const entry: LogEntry = { level: 'INFO', module: 'Test', action: 'start', timestamp: new Date().toISOString(), context: {} }
    buffer.enqueue(entry)
    buffer.enqueue(entry)
    expect(buffer.size).toBe(2)
    // 第三条触发 flush
    const triggered = buffer.enqueue(entry)
    expect(triggered).toBe(true)
    expect(buffer.size).toBe(0)
    expect(buffer.flushCount).toBe(1)
  })

  it('flush 只取出 maxBatchSize 条', () => {
    const buf = new BatchBuffer(2, 10)
    const entry: LogEntry = { level: 'INFO', module: 'Test', action: 'start', timestamp: new Date().toISOString(), context: {} }
    buf.enqueue(entry)
    buf.enqueue(entry)
    buf.enqueue(entry)
    expect(buf.size).toBe(3)

    buf.flush()
    expect(buf.size).toBe(1) // 3 - 2 = 1 条剩余

    buf.flush()
    expect(buf.size).toBe(0)
  })

  it('空缓冲 flush 无副作用', async () => {
    const countBefore = buffer.flushCount
    await buffer.flush()
    expect(buffer.flushCount).toBe(countBefore)
  })

  it('onFlush 回调接收正确的批量数据', async () => {
    const flushedBatch: LogEntry[][] = []
    buffer.onFlush = async (batch) => {
      flushedBatch.push(batch)
    }
    const entry: LogEntry = { level: 'INFO', module: 'Test', action: 'start', timestamp: new Date().toISOString(), context: {} }
    buffer.enqueue(entry)
    buffer.enqueue(entry)
    buffer.enqueue(entry)

    await buffer.flush()
    expect(flushedBatch.length).toBe(1)
    expect(flushedBatch[0].length).toBe(3)
  })
})
