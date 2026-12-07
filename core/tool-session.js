const log = require('./log')

function runSafely(fn, toolId) {
  try {
    fn()
  } catch (err) {
    log.error('tool.session.cleanup.fail', {
      toolId,
      error: err && err.stack ? err.stack : String(err)
    })
  }
}

function createToolSession(toolId) {
  const disposers = []
  const timers = new Set()
  let disposed = false

  function track(fn) {
    if (typeof fn !== 'function') return fn
    if (disposed) {
      runSafely(fn, toolId)
      return fn
    }
    disposers.push(fn)
    return fn
  }

  function later(fn, ms) {
    if (disposed) return null
    const id = setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
    return id
  }

  function every(fn, ms) {
    if (disposed) return null
    const id = setInterval(fn, ms)
    timers.add(id)
    return id
  }

  function clear(id) {
    if (id === null || id === undefined) return
    clearTimeout(id)
    clearInterval(id)
    timers.delete(id)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    timers.forEach((id) => {
      clearTimeout(id)
      clearInterval(id)
    })
    timers.clear()
    while (disposers.length) runSafely(disposers.pop(), toolId)
    log.info('tool.session.dispose', { toolId })
  }

  log.info('tool.session.create', { toolId })
  return {
    toolId,
    track,
    later,
    every,
    clear,
    isDisposed: () => disposed,
    dispose
  }
}

module.exports = { createToolSession }
