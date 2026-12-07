const log = require('./log')

const PREFIX = 'beta'

function fullKey(namespace, key) {
  return `${PREFIX}:${namespace}:${key}`
}

function createStore(namespace) {
  if (!namespace) throw new Error('storage namespace is required')

  return {
    get(key, fallback) {
      try {
        const value = wx.getStorageSync(fullKey(namespace, key))
        if (value === '' || value === undefined || value === null) return fallback
        return value
      } catch (err) {
        log.error('storage.get.fail', { namespace, key, error: String(err) })
        return fallback
      }
    },

    set(key, value) {
      try {
        wx.setStorageSync(fullKey(namespace, key), value)
        return true
      } catch (err) {
        log.error('storage.set.fail', { namespace, key, error: String(err) })
        return false
      }
    },

    remove(key) {
      try {
        wx.removeStorageSync(fullKey(namespace, key))
        return true
      } catch (err) {
        log.error('storage.remove.fail', { namespace, key, error: String(err) })
        return false
      }
    }
  }
}

module.exports = { createStore }
