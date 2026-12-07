import { describe, it, expect } from 'vitest'
import { ShareQueryBuilder, ShareQueryParser } from '../pages/index/share-query'

/**
 * 端到端: 模拟微信分享卡片 → index.js onLoad → share data
 * 验证修复后整个数据流正确传递
 */
function simulateOnLoad(options: any): any {
  let rawQuery = ''
  if (options?.query) {
    rawQuery = options.query
  } else {
    const parts: string[] = []
    for (const [k, v] of Object.entries(options || {})) {
      if (k === 'query' || v == null) continue
      parts.push(k + '=' + encodeURIComponent(String(v)))
    }
    rawQuery = parts.join('&')
  }
  return ShareQueryParser.parse(rawQuery)
}

function simulateShareOnShareAppMessage(selectedVoiceUri: string, prompt: string, openid: string) {
  const shareId = 'share_' + Date.now().toString(36) + '_test12'
  return ShareQueryBuilder.build({
    prompt,
    voiceUri: selectedVoiceUri,
    shareId,
    fromOpenid: openid
  })
}

describe('E2E: 分享音色数据流 (修复后)', () => {
  const TEST_OPENID = 'oP5xY789abcdefghijklmnopqrst'
  const TEST_VOICE = 'speech:oWK9j3cRlg_4d9f6c:d8s07stsssvc73b6jtt0:ikxsaloumfkgpkqdohmk'

  it('用户场景: 选自定义音色 → 分享给自己 → 接收端拿到 voiceUri', () => {
    // 1) share 页 onShareAppMessage
    const query = simulateShareOnShareAppMessage(TEST_VOICE, '讲一个萝卜的故事', TEST_OPENID)
    expect(query).toContain('v=' + encodeURIComponent(TEST_VOICE))
    expect(query).toContain('p=' + encodeURIComponent('讲一个萝卜的故事'))

    // 2) 微信把 query 解析成 options 字段
    const params = query.split('&')
    const options: any = {}
    for (const param of params) {
      const [k, v] = param.split('=')
      options[k] = decodeURIComponent(v)
    }
    expect(options.v).toBe(TEST_VOICE)
    expect(options.p).toBe('讲一个萝卜的故事')

    // 3) index.js onLoad 修复后处理
    const parsed = simulateOnLoad(options)
    expect(parsed.voiceUri).toBe(TEST_VOICE)
    expect(parsed.prompt).toBe('讲一个萝卜的故事')
    expect(parsed.fromOpenid).toBe(TEST_OPENID)

    // 4) 接收端调用 makeStory 用的 options
    const makeStoryOptions = parsed.voiceUri ? { customVoiceUri: parsed.voiceUri } : undefined
    expect(makeStoryOptions).toEqual({ customVoiceUri: TEST_VOICE })
  })

  it('用户场景: 默认音色 → 分享 → 接收端 voiceUri=null', () => {
    const query = simulateShareOnShareAppMessage('', '讲一个萝卜的故事', TEST_OPENID)
    expect(query).not.toContain('v=')

    const params = query.split('&')
    const options: any = {}
    for (const param of params) {
      const [k, v] = param.split('=')
      if (k !== 'v') options[k] = decodeURIComponent(v)
    }
    const parsed = simulateOnLoad(options)
    expect(parsed.voiceUri).toBeNull()

    const makeStoryOptions = parsed.voiceUri ? { customVoiceUri: parsed.voiceUri } : undefined
    expect(makeStoryOptions).toBeUndefined()
  })

  it('对比修复前: 自定义音色会被丢 → 用默认音色播', () => {
    // 修复前的 buggy 实现
    function buggyOnLoad(options: any): any {
      const rawQuery = options?.p ? `p=${options.p}` : (options?.query || '')
      return ShareQueryParser.parse(rawQuery)
    }
    const query = simulateShareOnShareAppMessage(TEST_VOICE, '讲一个萝卜的故事', TEST_OPENID)
    const params = query.split('&')
    const options: any = {}
    for (const param of params) {
      const [k, v] = param.split('=')
      options[k] = decodeURIComponent(v)
    }
    const parsed = buggyOnLoad(options)
    expect(parsed.voiceUri).toBeNull()  // ← BUG 现象

    const makeStoryOptions = parsed.voiceUri ? { customVoiceUri: parsed.voiceUri } : undefined
    expect(makeStoryOptions).toBeUndefined()  // ← 用默认音色播放
  })
})