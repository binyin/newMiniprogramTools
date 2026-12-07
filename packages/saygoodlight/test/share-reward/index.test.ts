import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as mod from '../../cloudfunctions/share-reward/index.js'
import { getMock } from '../setup'

let collection: any
const ctxOpenid = 'toOpenid12345678901234567890'

beforeEach(() => {
  const mock = getMock()
  collection = mock.collection
  mock.cloud.getWXContext = () => ({ OPENID: ctxOpenid, CLIENTIP: '10.0.0.1' })
})

function installWhereCapture() {
  collection.where = vi.fn(function (this: any, q: any) {
    this._lastWhere = q
    return this
  })
}

function createConfigGet(configValue: any, users: any[] = []) {
  return async function (this: any) {
    const q = this._lastWhere
    if (q && q.key === 'share_reward_bonus') {
      return { data: configValue != null ? [{ key: 'share_reward_bonus', value: configValue }] : [] }
    }
    return { data: users }
  }
}

function makeDocUpdater(updates: any[]) {
  return function (this: any, id: string) {
    return {
      update: async (args: any) => {
        updates.push({ id, args })
        return { updated: 1 }
      }
    }
  }
}

describe('share-reward', () => {
  describe('claim - 参数校验', () => {
    it('缺少 shareId 应返回 -1', async () => {
      const result = await mod.main({ action: 'claim', fromOpenid: 'fromOpenid12345678901234', toOpenid: ctxOpenid }, {})
      expect(result.code).toBe(-1)
      expect(result.error).toBe('shareId 格式错误')
    })

    it('无效的 shareId 格式应返回 -1', async () => {
      const result = await mod.main({ action: 'claim', shareId: 'bad@id', fromOpenid: 'fromOpenid12345678901234', toOpenid: ctxOpenid }, {})
      expect(result.code).toBe(-1)
    })

    it('无效的 openid 应返回 -1', async () => {
      const result = await mod.main({ action: 'claim', shareId: 'validShareId1234567890', fromOpenid: 'short', toOpenid: ctxOpenid }, {})
      expect(result.code).toBe(-1)
    })

    it('未知 action 应返回 -1', async () => {
      const result = await mod.main({ action: 'unknown', shareId: 'validShareId1234567890' }, {})
      expect(result.code).toBe(-1)
    })
  })

  describe('claim - 额度奖励', () => {
    it('新接收方：双方 daily_quota 原子 +5', async () => {
      let addedRecord: any = null
      const updates: any[] = []
      const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 2 }
      const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 0, received_share_reward_at: null }

      collection.add = async (args: any) => { addedRecord = args.data; return { _id: args.data._id } }
      collection.get = async () => ({ data: [fromUser, toUser] })
      collection.doc = makeDocUpdater(updates)

      const result = await mod.main({
        action: 'claim',
        shareId: 'newClaim1234567890ab',
        fromOpenid: fromUser._openid,
        toOpenid: toUser._openid,
        prompt: 'test prompt',
        voiceUri: 'speech:test:uri'
      }, {})

      expect(result.code).toBe(0)
      expect(result.fromAdded).toBe(5)
      expect(result.toAdded).toBe(5)
      expect(result.isNewReceiver).toBe(true)

      expect(addedRecord).not.toBeNull()
      expect(addedRecord._id).toBe('newClaim1234567890ab')

      const fromUpdate = updates.find(u => u.id === fromUser._id)
      const toUpdate = updates.find(u => u.id === toUser._id)
      expect(fromUpdate.args.data.daily_quota).toEqual({ _inc: 5 })
      expect(toUpdate.args.data.daily_quota).toEqual({ _inc: 5 })
      expect(toUpdate.args.data.received_share_reward_at).toBeTruthy()
      expect(toUpdate.args.data.updated_at).toBeTruthy()
    })

    it('老接收方：只给分享方原子 +5', async () => {
      const updates: any[] = []
      const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 0 }
      const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 100, received_share_reward_at: new Date('2025-01-01') }

      collection.add = async (args: any) => ({ _id: args.data._id })
      collection.get = async () => ({ data: [fromUser, toUser] })
      collection.doc = makeDocUpdater(updates)

      const result = await mod.main({
        action: 'claim',
        shareId: 'oldClaim1234567890ab',
        fromOpenid: fromUser._openid,
        toOpenid: toUser._openid,
        prompt: 'old receiver',
        voiceUri: null
      }, {})

      expect(result.code).toBe(0)
      expect(result.fromAdded).toBe(5)
      expect(result.toAdded).toBe(0)

      const fromUpdate = updates.find(u => u.id === fromUser._id)
      const toUpdate = updates.find(u => u.id === toUser._id)
      expect(fromUpdate.args.data.daily_quota).toEqual({ _inc: 5 })
      expect(toUpdate).toBeUndefined()
    })

    it('system_config 自定义 bonus 为 10 时双方 +10', async () => {
      installWhereCapture()
      const updates: any[] = []
      const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 1 }
      const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 2, received_share_reward_at: null }

      collection.add = async (args: any) => ({ _id: args.data._id })
      collection.get = createConfigGet(10, [fromUser, toUser])
      collection.doc = makeDocUpdater(updates)

      const result = await mod.main({
        action: 'claim',
        shareId: 'customBonus1234567890',
        fromOpenid: fromUser._openid,
        toOpenid: toUser._openid,
        prompt: 'custom bonus',
        voiceUri: null
      }, {})

      expect(result.code).toBe(0)
      expect(result.fromAdded).toBe(10)
      expect(result.toAdded).toBe(10)

      const fromUpdate = updates.find(u => u.id === fromUser._id)
      const toUpdate = updates.find(u => u.id === toUser._id)
      expect(fromUpdate.args.data.daily_quota).toEqual({ _inc: 10 })
      expect(toUpdate.args.data.daily_quota).toEqual({ _inc: 10 })
    })

    it('claim 接受 voiceId 时应写入 share_records.voice_id', async () => {
      let addedRecord: any = null
      const updates: any[] = []
      const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 0 }
      const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 0, received_share_reward_at: null }

      collection.add = async (args: any) => { addedRecord = args.data; return { _id: args.data._id } }
      collection.get = async () => ({ data: [fromUser, toUser] })
      collection.doc = makeDocUpdater(updates)

      const result = await mod.main({
        action: 'claim',
        shareId: 'withVoiceId1234567890ab',
        fromOpenid: fromUser._openid,
        toOpenid: toUser._openid,
        prompt: 'p',
        voiceUri: 'speech:test:uri',
        voiceId: 'a1b2c3d4e5f6a7b8c9d0e1f2'
      }, {})

      expect(result.code).toBe(0)
      expect(addedRecord.voice_id).toBe('a1b2c3d4e5f6a7b8c9d0e1f2')
      expect(addedRecord.voice_uri).toBe('speech:test:uri')
    })

    it('claim 缺 voiceId 时 voice_id 应为 null（向后兼容）', async () => {
      let addedRecord: any = null
      const updates: any[] = []
      const fromUser = { _id: 'from-1', _openid: 'fromOpenid12345678901234', daily_quota: 0 }
      const toUser = { _id: 'to-1', _openid: ctxOpenid, daily_quota: 0, received_share_reward_at: null }

      collection.add = async (args: any) => { addedRecord = args.data; return { _id: args.data._id } }
      collection.get = async () => ({ data: [fromUser, toUser] })
      collection.doc = makeDocUpdater(updates)

      const result = await mod.main({
        action: 'claim',
        shareId: 'noVoiceId1234567890abcd',
        fromOpenid: fromUser._openid,
        toOpenid: toUser._openid,
        prompt: 'p',
        voiceUri: null
      }, {})

      expect(result.code).toBe(0)
      expect(addedRecord.voice_id).toBe(null)
    })
  })

  describe('claim - 重复领取 (shareId 已存在)', () => {
    it('应返回 -2 已领取, 不修改任何 user', async () => {
      const updates: any[] = []

      collection.add = async (args: any) => {
        const err: any = new Error('duplicate key')
        err.errCode = -501001
        throw err
      }
      collection.get = async () => ({ data: [] })
      collection.doc = makeDocUpdater(updates)

      const result = await mod.main({
        action: 'claim',
        shareId: 'duplicateClaim1234567890',
        fromOpenid: 'fromOpenid12345678901234',
        toOpenid: ctxOpenid,
        prompt: 'dup test',
        voiceUri: null
      }, {})

      expect(result.code).toBe(-2)
      expect(result.error).toBe('已领取')
      expect(updates.length).toBe(0)
    })
  })
})
