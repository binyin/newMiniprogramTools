const tools = require('../config/tools')
const { createStore } = require('./storage')
const log = require('./log')

const MAX = 10
const KEY = 'tools'
const store = createStore('recent')

function readIds() {
  const value = store.get(KEY, [])
  if (!Array.isArray(value)) return []
  return value.filter((id) => typeof id === 'string')
}

function toolMap() {
  const map = {}
  tools.forEach((tool) => {
    map[tool.id] = tool
  })
  return map
}

function list() {
  const map = toolMap()
  const raw = readIds()
  const valid = raw.filter((id) => map[id])
  if (valid.length !== raw.length) store.set(KEY, valid)
  return valid.map((id) => map[id])
}

function touch(id) {
  if (!toolMap()[id]) {
    log.warn('recent.touch.unknown', { id })
    return
  }
  const next = [id].concat(readIds().filter((item) => item !== id)).slice(0, MAX)
  store.set(KEY, next)
  log.info('recent.touch', { id, size: next.length })
}

module.exports = { list, touch, MAX }
