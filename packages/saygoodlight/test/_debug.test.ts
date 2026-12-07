import { describe, it, expect, vi } from 'vitest'

vi.mock('wx-server-sdk')

describe('debug3 - __mocks__ + vi.mock', () => {
  it('require 应该拿到 __mocks__ 里的', () => {
    const cloud = require('wx-server-sdk')
    expect(cloud).toBeDefined()
    expect(cloud.database).toBeDefined()
    expect(typeof cloud.init).toBe('function')
    expect(typeof cloud.getWXContext).toBe('function')
  })
  it('database 链能调通', async () => {
    const cloud = require('wx-server-sdk')
    const db = cloud.database()
    const coll = db.collection('test')
    const res = await coll.get()
    expect(res).toEqual({ data: [] })
  })
})
