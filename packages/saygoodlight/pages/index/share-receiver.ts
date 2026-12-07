import { logger } from '../../utils/logger'
import { ShareQueryParser, ParsedShareQuery } from './share-query'

export const MAX_PENDING_SHARE_QUERY_AGE_MS = 30000

export interface PendingShareQuery {
  query: string
  receivedAt: number
}

interface GlobalStateLike {
  pendingShareQuery?: PendingShareQuery | null
}

/**
 * consume-first 解析 warm-start share query。
 *
 * 设计:
 * - **consume-first** 先把 pendingShareQuery 清空再解析,即便 parse 失败也清空,
 *   防止两个并发 onShow 重复触发 _handleShareEntry。
 * - **TTL 30s** 防止上次 onShow 留下的陈旧 query 误触发当前会话。
 * - **解析无 prompt → null** 守卫:ShareQueryParser 对非法 query 也返回空,
 *   但 warm-start 我们要严格拒绝无效 query。
 *
 * 返回:消费后的 ParsedShareQuery (含 prompt) 或 null
 */
export function consumePendingShareQuery(
  globalState: GlobalStateLike | null | undefined,
  currentTime: number
): ParsedShareQuery | null {
  if (!globalState) {
    return null
  }
  const pending = globalState.pendingShareQuery
  if (!pending) {
    return null
  }
  globalState.pendingShareQuery = null

  if (typeof pending.query !== 'string' || !pending.query) {
    logger.info('ShareReceiver', 'ConsumeRejected', {
      reason: 'empty_or_nonstring_query',
      queryType: typeof pending.query
    })
    return null
  }

  const age = currentTime - pending.receivedAt
  if (age < 0) {
    logger.info('ShareReceiver', 'ConsumeRejected', {
      reason: 'future_receivedAt',
      receivedAt: pending.receivedAt,
      currentTime,
      skewMs: -age
    })
    return null
  }
  if (age >= MAX_PENDING_SHARE_QUERY_AGE_MS) {
    logger.info('ShareReceiver', 'ConsumeRejected', {
      reason: 'expired',
      receivedAt: pending.receivedAt,
      currentTime,
      ageMs: age,
      maxAgeMs: MAX_PENDING_SHARE_QUERY_AGE_MS
    })
    return null
  }

  const parsed = ShareQueryParser.parse(pending.query)
  if (!parsed.prompt) {
    logger.info('ShareReceiver', 'ConsumeRejected', {
      reason: 'no_prompt_after_parse',
      queryPreview: typeof pending.query === 'string' ? pending.query.substring(0, 80) : String(pending.query ?? '').substring(0, 80)
    })
    return null
  }

  logger.info('ShareReceiver', 'ConsumeSuccess', {
    promptLength: parsed.prompt.length,
    hasVoiceUri: !!parsed.voiceUri,
    hasVoiceId: !!parsed.voiceId,
    hasShareId: !!parsed.shareId,
    ageMs: age
  })
  return parsed
}
