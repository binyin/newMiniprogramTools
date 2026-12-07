import { describe, it, expect, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/getOpenid/index.js'
import { getMock } from '../setup'

beforeEach(() => {
  const { cloud } = getMock()
  cloud.getWXContext = () => ({ OPENID: 'test-openid-123', CLIENTIP: '10.0.0.1' })
})

describe('getOpenid', () => {
  describe('getWXContext', () => {
    it('OPENID 存在时返回该值', async () => {
      const { cloud } = getMock()
      cloud.getWXContext = () => ({ OPENID: 'wx-user-001' })
      const result = await mod.main({}, {})
      expect(result).toEqual({ openid: 'wx-user-001' })
    })

    it('OPENID 为 null 时回退到 FROM_OPENID', async () => {
      const { cloud } = getMock()
      cloud.getWXContext = () => ({ OPENID: null, FROM_OPENID: 'from-openid-xyz' })
      const result = await mod.main({}, {})
      expect(result.openid).toBe('from-openid-xyz')
    })

    it('都为空时返回 null', async () => {
      const { cloud } = getMock()
      cloud.getWXContext = () => ({ OPENID: null, FROM_OPENID: null })
      const result = await mod.main({}, {})
      expect(result.openid).toBeNull()
    })
  })
})
