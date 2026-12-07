const AppState = {
  Idle: 'idle',
  Recording: 'recording',
  Generating: 'generating',
  Playing: 'playing',
  Paused: 'paused'
}

const MAX_RETRIES = 3
const MAX_BATCH_SIZE = 20

const ERROR_RATE_KEY = {}

const LOG_CONFIG = {
  log_enabled: true,
  log_batch_count: 10,
  log_batch_interval_ms: 30000,
  log_error_rate_limit_seconds: 60,
  log_level_upload: 'WARN' // INFO, WARN, ERROR - 只上传该级别及以上的日志到云端
}

let BATCH_BUFFER = []
let BATCH_FIRST_TIME = 0
let BATCH_TIMER = null

let _rtLoggerInstance = null
let _rtLoggerInitialized = false

function getRealtimeLogger() {
  if (_rtLoggerInstance) return _rtLoggerInstance
  if (typeof wx !== 'undefined' && wx.getRealtimeLogManager) {
    _rtLoggerInstance = wx.getRealtimeLogManager()
    return _rtLoggerInstance
  }
  return null
}

function initRealtimeLog(filterMsg) {
  const rtLogger = getRealtimeLogger()
  if (!rtLogger || _rtLoggerInitialized) return
  _rtLoggerInitialized = true
  if (filterMsg && typeof filterMsg === 'string') {
    try { rtLogger.setFilterMsg(filterMsg) } catch (e) {}
  }
}

function isRateLimited(module, action) {
  const key = `${module}:${action}`
  const now = Date.now()
  const lastTime = ERROR_RATE_KEY[key] || 0
  const windowMs = (LOG_CONFIG.log_error_rate_limit_seconds || 60) * 1000
  if (now - lastTime < windowMs) {
    return true
  }
  ERROR_RATE_KEY[key] = now
  return false
}

const LOG_LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 }

function shouldUpload(level) {
  const configLevel = LOG_LEVELS[LOG_CONFIG.log_level_upload] ?? LOG_LEVELS.WARN
  const currentLevel = LOG_LEVELS[level] ?? LOG_LEVELS.INFO
  return currentLevel >= configLevel
}

const MODULE_CATEGORY = {
  SessionManager: 'pipeline',
  ASR: 'recording',
  StorySession: 'pipeline',
  StoryGenerator: 'pipeline',
  StoryPipeline: 'pipeline',
  AudioQueueManager: 'pipeline',
  LLMStream: 'llm',
  LLMService: 'llm',
  TTS: 'tts',
  TtsQueue: 'tts',
  TtsSynthesizer: 'tts',
  CustomVoice: 'tts',
  Settings: 'settings',
  App: 'app',
  Page: 'app',
  CloudRecovery: 'app',
  Entitlement: 'app',
  ApiKey: 'app',
  CacheManager: 'app',
  Share: 'app',
  IndexLogic: 'app',
  UserAction: 'useraction'
}

function formatLog(level, tag, action, data, category) {
  const timestamp = new Date().toLocaleTimeString()
  const cat = category || MODULE_CATEGORY[tag] || tag.toLowerCase()
  let logMessage = `[${level}] [${cat}] ${timestamp} [${tag}] [${action}]`
  if (data !== undefined) {
    logMessage += ` | ${typeof data === 'object' ? JSON.stringify(data) : data}`
  }
  return logMessage
}

function buildLogEntry(level, module, action, context, error = null) {
  let clientInfo = {}
  if (typeof wx !== 'undefined') {
    try {
      const appInfo = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {}
      const deviceInfo = wx.getDeviceInfo ? wx.getDeviceInfo() : {}
      clientInfo = {
        sdkVersion: appInfo.SDKVersion || '',
        platform: deviceInfo.platform || '',
        system: appInfo.system || deviceInfo.system || ''
      }
    } catch (e) {}
  }
  const entry = {
    level,
    module,
    action,
    context: context || {},
    timestamp: new Date().toISOString(),
    client_info: clientInfo
  }
  if (error) {
    entry.error = {
      message: error.errMsg || error.message || 'Unknown Error',
      detail: error
    }
  }
  return entry
}

let _configLoadStarted = false

async function ensureConfigLoaded() {
  if (_configLoadStarted) return
  _configLoadStarted = true
  try {
    const keys = ['log_enabled', 'log_batch_count', 'log_batch_interval_ms', 'log_error_rate_limit_seconds', 'log_level_upload']
    const res = await wx.cloud.callFunction({
      name: 'getConfig',
      data: { keys }
    })
    const config = res.result?.config || {}
    if (config.log_enabled !== undefined) LOG_CONFIG.log_enabled = !!config.log_enabled
    if (config.log_batch_count !== undefined) LOG_CONFIG.log_batch_count = parseInt(config.log_batch_count) || 10
    if (config.log_batch_interval_ms !== undefined) LOG_CONFIG.log_batch_interval_ms = parseInt(config.log_batch_interval_ms) || 30000
    if (config.log_error_rate_limit_seconds !== undefined) LOG_CONFIG.log_error_rate_limit_seconds = parseInt(config.log_error_rate_limit_seconds) || 60
    if (config.log_level_upload !== undefined) LOG_CONFIG.log_level_upload = config.log_level_upload
  } catch (e) {
    console.warn('[Logger] failed to load config, using defaults:', e.message)
  }
}

function getAuthToken() {
  try {
    const { state } = require('../runtime/state.js')
    return state.authToken || wx.getStorageSync('auth_token') || ''
  } catch (e) {
    return ''
  }
}

async function flushBatch() {
  await ensureConfigLoaded()
  if (BATCH_BUFFER.length === 0) return

  const batch = BATCH_BUFFER.splice(0, MAX_BATCH_SIZE)
  BATCH_FIRST_TIME = 0

  if (BATCH_TIMER) {
    clearTimeout(BATCH_TIMER)
    BATCH_TIMER = null
  }

  if (!LOG_CONFIG.log_enabled) return

  const token = getAuthToken()
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      await wx.cloud.callFunction({
        name: 'uploadLog',
        data: { logs: batch, token }
      })
      return
    } catch (e) {
      if (attempt < MAX_RETRIES - 1) {
        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)))
      } else {
        console.error('[Logger] batch upload failed after retries:', e.message)
      }
    }
  }
}

function enqueueBatch(entry) {
  BATCH_BUFFER.push(entry)

  if (BATCH_FIRST_TIME === 0) {
    BATCH_FIRST_TIME = Date.now()
  }

  if (BATCH_BUFFER.length >= (LOG_CONFIG.log_batch_count || 10)) {
    flushBatch()
  } else if (!BATCH_TIMER) {
    const interval = LOG_CONFIG.log_batch_interval_ms || 30000
    BATCH_TIMER = setTimeout(() => {
      BATCH_TIMER = null
      flushBatch()
    }, interval)
  }
}

async function uploadError(entry) {
  await ensureConfigLoaded()
  if (!LOG_CONFIG.log_enabled) return

  const token = getAuthToken()
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      await wx.cloud.callFunction({
        name: 'uploadLog',
        data: { ...entry, token }
      })
      return
    } catch (e) {
      if (attempt < MAX_RETRIES - 1) {
        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)))
      } else {
        console.error('[Logger] error upload failed after retries:', e.message)
      }
    }
  }
}

if (typeof wx !== 'undefined') {
  wx.onAppHide(() => {
    flushBatch()
  })
}

const logger = {
  debug(module, action, context = {}) {
    const formatted = formatLog('DEBUG', module, action, context)
    console.debug(formatted)
  },

  info(module, action, context = {}) {
    const formatted = formatLog('INFO', module, action, context)
    console.log(formatted)
    const rtLogger = getRealtimeLogger()
    if (rtLogger) rtLogger.info(formatted)
    if (shouldUpload('INFO') && LOG_CONFIG.log_enabled) {
      enqueueBatch(buildLogEntry('INFO', module, action, context))
    }
  },

  warn(module, action, context = {}) {
    const formatted = formatLog('WARN', module, action, context)
    console.warn(formatted)
    const rtLogger = getRealtimeLogger()
    if (rtLogger) rtLogger.warn(formatted)
    if (shouldUpload('WARN') && LOG_CONFIG.log_enabled) {
      enqueueBatch(buildLogEntry('WARN', module, action, context))
    }
  },

  error(module, action, error, context = {}) {
    const errorMsg = error?.errMsg || error?.message || 'Unknown Error'

    const logPayload = {
      timestamp: new Date().toISOString(),
      level: 'ERROR',
      module,
      action,
      context,
      error: {
        message: errorMsg,
        detail: error
      }
    }

    if (isRateLimited(module, action)) {
      const formatted = formatLog('ERROR', module, action, { message: errorMsg, ...context, suppressed: 'rate_limited' })
      console.warn(formatted)
    } else {
      const formatted = formatLog('ERROR', module, action, { message: errorMsg, ...context })
      console.error(formatted)
      const rtLogger = getRealtimeLogger()
      if (rtLogger) rtLogger.error(JSON.stringify(logPayload))
    }

    if (LOG_CONFIG.log_enabled) {
      uploadError(buildLogEntry('ERROR', module, action, context, error))
    }
  },

  logUserAction(action, context = {}) {
    const ctx = { ...context }
    const entry = buildLogEntry('INFO', 'UserAction', action, ctx)
    const formatted = formatLog('INFO', 'UserAction', action, ctx)
    console.log(formatted)
    const rtLogger = getRealtimeLogger()
    if (rtLogger) rtLogger.info(formatted)
    if (LOG_CONFIG.log_enabled) {
      enqueueBatch(entry)
    }
  },

  addFilterMsg(tag) {
    const rtLogger = getRealtimeLogger()
    if (rtLogger && tag && typeof tag === 'string') {
      try { rtLogger.addFilterMsg(tag) } catch (e) {}
    }
  },

  flush() {
    flushBatch()
  }
}

module.exports = { logger, AppState, initRealtimeLog }
