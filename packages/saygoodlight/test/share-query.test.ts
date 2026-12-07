import { describe, it, expect } from 'vitest'
import { ShareQueryBuilder, ShareQueryParser } from '../pages/index/share-query'

const VALID_VOICE_ID = 'a1b2c3d4e5f6a7b8c9d0e1f234567890'

describe('ShareQuery', () => {
  describe('ShareQueryBuilder.build', () => {
    it('outputs vid= when voiceId is 32-hex', () => {
      const result = ShareQueryBuilder.build({
        prompt: 'hello',
        voiceId: VALID_VOICE_ID,
        shareId: 'abc1234567890xyz',
        fromOpenid: 'userOpenid1234567890'
      })
      expect(result).toContain(`vid=${VALID_VOICE_ID}`)
      expect(result).not.toContain('v=speech')
    })

    it('falls back to v= when voiceId invalid and voiceUri present', () => {
      const result = ShareQueryBuilder.build({
        prompt: 'hello',
        voiceId: 'invalid-id',
        voiceUri: 'speech:legacy:uri',
        shareId: 'abc1234567890xyz',
        fromOpenid: 'userOpenid1234567890'
      })
      expect(result).not.toContain('vid=')
      expect(result).toContain('v=speech%3Alegacy%3Auri')
    })
  })
})