const MAX_SHARE_PROMPT_LENGTH = 40
const VOICE_ID_REGEX = /^[a-f0-9]{32}$/i

export interface ShareQuery {
  prompt: string
  voiceId?: string      // 24-hex CloudBase _id (新分享协议)
  voiceUri?: string     // 旧分享协议，3 个月兼容窗口期保留
  shareId: string
  fromOpenid: string
}

export interface ParsedShareQuery {
  prompt: string | null
  voiceId: string | null
  voiceUri: string | null
  shareId: string | null
  fromOpenid: string | null
}

function isValidOpenid(s: string): boolean {
  return typeof s === 'string' && s.length >= 20 && /^[a-zA-Z0-9_-]+$/.test(s)
}

function isValidShareId(s: string): boolean {
  if (typeof s !== 'string') return false
  if (s.length < 16 || s.length > 64) return false
  return /^[a-zA-Z0-9_-]+$/.test(s)
}

function isValidVoiceId(s: string): boolean {
  return typeof s === 'string' && VOICE_ID_REGEX.test(s)
}

export const ShareQueryBuilder = {
  build(query: ShareQuery | string): string {
    if (typeof query === 'string') {
      if (!query) return ''
      const truncated = query.substring(0, MAX_SHARE_PROMPT_LENGTH)
      return 'p=' + encodeURIComponent(truncated)
    }
    const parts: string[] = []
    if (query.prompt) {
      const truncated = query.prompt.substring(0, MAX_SHARE_PROMPT_LENGTH)
      parts.push('p=' + encodeURIComponent(truncated))
    }
    if (query.voiceId && isValidVoiceId(query.voiceId)) {
      parts.push('vid=' + encodeURIComponent(query.voiceId))
    } else if (query.voiceUri) {
      parts.push('v=' + encodeURIComponent(query.voiceUri))
    }
    if (query.shareId) {
      parts.push('s=' + encodeURIComponent(query.shareId))
    }
    if (query.fromOpenid) {
      parts.push('f=' + encodeURIComponent(query.fromOpenid))
    }
    return parts.join('&')
  }
}

export const ShareQueryParser = {
  parse(query: string | undefined | null): ParsedShareQuery {
    const empty: ParsedShareQuery = { prompt: null, voiceId: null, voiceUri: null, shareId: null, fromOpenid: null }
    if (!query) return empty
    const result = { ...empty }
    const params = query.split('&')
    for (const param of params) {
      const eq = param.indexOf('=')
      if (eq < 0) continue
      const key = param.substring(0, eq)
      let value = ''
      try {
        value = decodeURIComponent(param.substring(eq + 1))
      } catch {
        continue
      }
      if (key === 'p') result.prompt = value
      else if (key === 'vid' && isValidVoiceId(value)) result.voiceId = value
      else if (key === 'v') result.voiceUri = value || null
      else if (key === 's' && isValidShareId(value)) result.shareId = value
      else if (key === 'f' && isValidOpenid(value)) result.fromOpenid = value
    }
    return result
  }
}