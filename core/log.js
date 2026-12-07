const PREFIX = '[beta]'

function emit(level, event, detail) {
  const context = detail || {}
  try {
    const manager = wx.getRealtimeLogManager ? wx.getRealtimeLogManager() : null
    if (manager && typeof manager[level] === 'function') {
      manager[level](event, context)
    }
  } catch (err) {
    // 实时日志不可用时不能影响业务
  }
  const args = [PREFIX, event]
  if (detail !== undefined) args.push(context)
  console[level === 'info' ? 'info' : level].apply(console, args)
}

module.exports = {
  info(event, detail) {
    emit('info', event, detail)
  },
  warn(event, detail) {
    emit('warn', event, detail)
  },
  error(event, detail) {
    emit('error', event, detail)
  }
}
