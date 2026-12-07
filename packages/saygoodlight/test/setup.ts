import { beforeEach, afterEach } from 'vitest'
import { setupWxMock, teardownWxMock } from './wx-mock'

// =============================================================================
// 全局 wx-server-sdk mock (CJS require 兼容)
// =============================================================================
// vitest 的 vi.mock 只对 ESM import 生效，云函数使用 CJS require('wx-server-sdk')
// 用 Module._resolveFilename 劫持 + require.cache 注入
//
// 设计：稳定单例 + 方法重置
// - 一次创建 cloud/db/collection 对象，永不替换
// - 云函数 require 时获取稳定引用，跨测试不变
// - beforeEach 只重置方法实现，不重建对象
// - 测试通过 getMock() 访问当前 mock，可直接赋值 .get / .add 等
// =============================================================================

function createDefaults() {
  return {
    doc: function (this: any) {
      // doc(id).get() 应返回 { data: singleObject }，与真实 wx-server-sdk 一致
      // where(cond).get() 返回 { data: [...] } 数组
      const parent = this
      const docProxy = Object.create(parent)
      docProxy.get = async function () {
        // 清空 _lastWhere，避免 doc().get() 被 where() 的条件拦截
        const saved = parent._lastWhere
        parent._lastWhere = undefined
        const result = await parent.get()
        parent._lastWhere = saved
        if (result && Array.isArray(result.data)) {
          return { data: result.data[0] || null }
        }
        return result
      }
      return docProxy
    },
    where: function (this: any) { return this },
    get: async () => ({ data: [] }),
    update: async () => ({}),
    add: async () => ({}),
    count: async () => ({ total: 0 }),
    remove: async () => ({}),
    orderBy: function (this: any) { return this },
    skip: function (this: any) { return this },
    limit: function (this: any) { return this },
    set: async () => ({ created: 0, updated: 1 })
  }
}

const collection: any = createDefaults()

const db: any = {
  collection: () => collection,
  command: {
    gt: (v: any) => ({ _gt: v }),
    neq: (v: any) => ({ _neq: v }),
    inc: (v: any) => ({ _inc: v }),
    in: (v: any) => ({ _in: v }),
    exists: (v: any) => ({ _exists: v }),
    push: (v: any) => ({ _push: v })
  },
  serverDate: () => new Date(),
  runTransaction: async (cb: any) => {
    const tx: any = {
      collection: () => collection,
      rollback: () => {}
    }
    return await cb(tx)
  }
}

const openApi: any = { request: async () => ({ result: {} }) }

const cloud: any = {
  init: () => {},
  database: () => db,
  getWXContext: () => ({ OPENID: 'test-openid', CLIENTIP: '10.0.0.1' }),
  openapi: openApi,
  DYNAMIC_CURRENT_ENV: 'test-env',
  downloadFile: async () => ({ fileContent: Buffer.from('fake-mp3-bytes') }),
  deleteFile: async () => ({ fileList: [] })
}

export function getMock() {
  return { cloud, db, collection, openApi, fetch: fetchMock }
}

function installHijack() {
  const Module = require('module')
  const originalResolve = Module._resolveFilename
  Module._resolveFilename = function (request: string, ...args: any[]) {
    if (request === 'wx-server-sdk') {
      return '__wx_server_sdk_global_mock__'
    }
    return originalResolve.call(this, request, ...args)
  }
}

// fetch mock (云函数用 fetch 调硅基流动API)
// 测试可通过 getMock().fetch = async () => {...} 覆盖
const fetchMock: any = async () => ({ ok: false, status: 500, text: async () => 'mock', json: async () => ({}) })

function installCache() {
  require.cache['__wx_server_sdk_global_mock__'] = {
    id: '__wx_server_sdk_global_mock__',
    filename: '__wx_server_sdk_global_mock__',
    loaded: true,
    exports: cloud,
    children: [],
    paths: []
  } as any
}

function resetMock() {
  const defaults = createDefaults()
  collection.doc = defaults.doc
  collection.where = defaults.where
  collection.get = defaults.get
  collection.update = defaults.update
  collection.add = defaults.add
  collection.count = defaults.count
  collection.remove = defaults.remove
  collection.orderBy = defaults.orderBy
  collection.skip = defaults.skip
  collection.limit = defaults.limit
  collection.set = defaults.set
  for (const k of Object.keys(collection)) {
    if (!(k in defaults)) {
      delete collection[k]
    }
  }
  cloud.init = () => {}
  cloud.getWXContext = () => ({ OPENID: 'test-openid', CLIENTIP: '10.0.0.1' })
  cloud.database = () => db
  // fetch 默认实现；测试可重新赋值覆盖
  globalThis.fetch = fetchMock
}

installHijack()
installCache()

beforeEach(() => {
  resetMock()
  setupWxMock()
})

afterEach(() => {
  teardownWxMock()
})
