const { IndexLogic } = require('./index.logic.js')
const { logger, AppState } = require('../../utils/logger.js')
const { Messages } = require('../../utils/messages.js')
const { ToastHandler } = require('../../services/toast-handler.js')
const { ShareQueryBuilder, ShareQueryParser } = require('./share-query.js')
const { consumePendingShareQuery } = require('./share-receiver.js')
const { waitForControllerThenExecute } = require('./controller-ready.js')
const { startAuthLoadingAnimation } = require('./auth-loading.js')
const { startAuthSuccessFlash } = require('./auth-success.js')
const { resolveVoiceConfig } = require('../../services/session-manager.js')
const { state } = require('../../runtime/state.js')
const bootstrap = require('../../runtime/bootstrap.js')

Page({
  data: IndexLogic.getPageData(),

  touchStartY: 0,
  touchStartX: 0,
  touchStartTime: 0,
  longPressTimer: null,
  isRecordingStarted: false,
  isTouchActive: false,
  isAuthChecking: false,
  autoPlayNextEnabled: true,

  onLoad(options) {
    const pageLoadStart = Date.now()
    logger.info('Page', 'PageLoadStart', { timestamp: pageLoadStart })
    wx.showShareMenu({ withShareTicket: true })

    let rawQuery = ''
    let rawQuerySource = 'none'
    if (options?.query) {
      const q = options.query
      if (typeof q === 'string') {
        rawQuery = q
      } else if (q && typeof q === 'object') {
        const parts = []
        for (const [k, v] of Object.entries(q)) {
          if (v == null) continue
          parts.push(k + '=' + (typeof v === 'string' ? v : String(v)))
        }
        rawQuery = parts.join('&')
      } else {
        rawQuery = String(q)
      }
      rawQuerySource = 'options.query'
    } else if (options) {
      const parts = []
      for (const [k, v] of Object.entries(options)) {
        if (k === 'query' || v == null) continue
        parts.push(k + '=' + String(v))
      }
      rawQuery = parts.join('&')
      rawQuerySource = 'options.entries'
    }
    logger.info('Page', 'RawQueryReceived', {
      source: rawQuerySource,
      length: rawQuery.length,
      preview: rawQuery.substring(0, 80)
    })
    const parsed = ShareQueryParser.parse(rawQuery)
    if (parsed.prompt) {
      this._pendingSharedPrompt = parsed.prompt
      this._pendingSharedShare = {
        prompt: parsed.prompt,
        voiceId: parsed.voiceId,
        voiceUri: parsed.voiceUri,
        shareId: parsed.shareId,
        fromOpenid: parsed.fromOpenid
      }
      logger.info('Page', 'SharedPromptReceived', {
        textLength: parsed.prompt.length,
        preview: parsed.prompt.substring(0, 20),
        hasVoiceId: !!parsed.voiceId,
        hasVoice: !!parsed.voiceUri,
        voiceUriPreview: parsed.voiceUri ? parsed.voiceUri.substring(0, 40) : null,
        hasShareId: !!parsed.shareId
      })
    }

    try {
      bootstrap.boot()
      bootstrap.handleLaunchQuery(options)
      this.controller = state.controller
      if (this.controller) {
        this._bindCallbacks()
        logger.info('Page', 'ControllerReady', { duration: Date.now() - pageLoadStart, source: 'immediate' })
      } else {
        logger.warn('Page', 'ControllerNotReady', { action: 'wait_for_init' })
        this._controllerWatcher = setInterval(() => {
          if (state.controller) {
            this.controller = state.controller
            this._bindCallbacks()
            clearInterval(this._controllerWatcher)
            this._controllerWatcher = null
            logger.info('Page', 'ControllerReady', { duration: Date.now() - pageLoadStart, source: 'watcher' })
          }
        }, 50)
      }
      this.setData(IndexLogic.getInitialPageData(this))

      const membership = IndexLogic.getMembershipStatus()
      this.setData(membership)

      IndexLogic.updateSleepDisplay(this)
      this._refreshShareVoiceCache()
    } catch (e) {
      logger.error('Page', 'onLoad error', e)
    }
  },

  _bindCallbacks() {
    this.controller.updateCallbacks(IndexLogic.getCallbackConfig(this))
    if (this._pendingSharedPrompt) {
      const prompt = this._pendingSharedPrompt
      const share = this._pendingSharedShare

      const startShareSession = () => {
        this._pendingSharedPrompt = null
        logger.info('Page', 'ConsumeSharedPrompt', {
          textLength: prompt.length,
          hasVoiceId: !!share?.voiceId,
          hasVoiceUri: !!share?.voiceUri,
          hasShareId: !!share?.shareId
        })
        this._handleShareEntry(share).catch((e) => {
          logger.error('Page', 'HandleShareEntry failed', e)
        })
      }

      if (state.authReady) {
        startShareSession()
      } else {
        logger.info('Page', 'WaitAuthReady', { textLength: prompt.length })
        this._startAuthLoadingAnimation()
        bootstrap.onAuthReady(() => {
    this._stopAuthLoadingAnimation()
    if (this._authSuccessStop) {
      this._authSuccessStop()
    }
          startAuthSuccessFlash(this)
          startShareSession()
        })
      }
    }
  },

  async _handleShareEntry(share) {
    const openid = wx.getStorageSync('openid') || ''
    const authData = wx.getStorageSync('auth_data') || {}
    const token = authData.token || ''

    let voiceUri = share?.voiceUri || null
    if (!voiceUri && share?.voiceId && share?.fromOpenid) {
      const resolved = await this._resolveSharedVoice(share.fromOpenid, share.voiceId)
      if (resolved) {
        voiceUri = resolved
      } else {
        logger.warn('Page', 'ResolveSharedVoice failed, fallback to default voice', {
          voiceId: share.voiceId, fromOpenid: share.fromOpenid
        })
      }
    }

    if (share?.shareId && share?.fromOpenid && openid) {
      this._claimShareReward({
        shareId: share.shareId,
        fromOpenid: share.fromOpenid,
        toOpenid: openid,
        prompt: share.prompt || '',
        voiceUri: voiceUri || '',
        voiceId: share.voiceId || ''
      }).catch((e) => {
        logger.warn('Page', 'ShareRewardClaimFailed', { code: -1, error: e.message })
      })
    }

    if (this.controller) {
      const safeUri = typeof voiceUri === 'string' ? voiceUri : null
      const sharedData = {
        shareId: share?.shareId || '',
        fromOpenid: share?.fromOpenid || '',
        voiceUri: safeUri
      }
      const options = {
        type: 'shared',
        sharedData,
        ...(safeUri ? { customVoiceUri: safeUri } : {})
      }
      logger.info('Page', 'MakeStoryCallStart', {
        hasCustomVoiceUri: !!safeUri,
        hasSharedData: true,
        voiceUriPreview: safeUri ? safeUri.substring(0, 40) : null,
        voiceUriLength: safeUri?.length || 0,
        promptPreview: share?.prompt ? share.prompt.substring(0, 30) : null
      })
      try {
        await this.controller.makeStory(share.prompt, openid, token, options)
        logger.info('Page', 'ShareSessionStarted', { hasCustomVoiceUri: !!voiceUri })
      } catch (e) {
        logger.error('Page', 'MakeStoryFromShare failed', e)
      }
    }
  },

  async _resolveSharedVoice(fromOpenid, voiceId) {
    try {
      const { resolveSharedVoice } = require('../../services/custom-voice.service.js')
      const res = await resolveSharedVoice(fromOpenid, voiceId)
      if (res.code === 0 && res.voiceUri && typeof res.voiceUri === 'string') {
        logger.info('Page', 'ResolveSharedVoice success', { voiceId, voiceUriPreview: res.voiceUri.substring(0, 40) })
        return res.voiceUri
      }
      logger.warn('Page', 'ResolveSharedVoice biz failed', { voiceId, code: res.code, error: res.error })
      return null
    } catch (e) {
      logger.error('Page', 'ResolveSharedVoice exception', e, { voiceId })
      return null
    }
  },

  async _claimShareReward({ shareId, fromOpenid, toOpenid, prompt, voiceUri, voiceId }) {
    try {
      const result = await wx.cloud.callFunction({
        name: 'share-reward',
        data: { action: 'claim', shareId, fromOpenid, toOpenid, prompt, voiceUri, voiceId }
      })
      const res = result.result || {}
      if (res.code === 0) {
        logger.info('Page', 'ShareRewardClaimed', { fromAdded: res.fromAdded, toAdded: res.toAdded, isNewReceiver: res.isNewReceiver })
      } else if (res.code === -2) {
        logger.info('Page', 'ShareRewardAlreadyClaimed', { shareId })
      } else {
        logger.warn('Page', 'ShareRewardClaimFailed', { code: res.code, error: res.error })
      }
    } catch (e) {
      logger.warn('Page', 'ShareRewardClaimFailed', { code: -1, error: e.message })
    }
  },

  noop() {},

  _startAuthLoadingAnimation() {
    this.setData({ isLoading: true, statusText: '登录中' })
    this._authLoadingStop = startAuthLoadingAnimation((blocks) => {
      this.setData({ authLoadingBlocks: blocks })
    })
  },

  _stopAuthLoadingAnimation() {
    if (this._authLoadingStop) {
      this._authLoadingStop()
      this._authLoadingStop = null
    }
    this.setData({ authLoadingBlocks: [] })
  },

  onShow(options) {
    // 透传页面参数：暖启动（分享卡片再次进入）时 runtime 才能拿到新的 query
    bootstrap.handleShow(options).catch((e) => {
      logger.error('Page', 'handleShow error', e)
    })
    const activeSession = this.controller?.getActiveSession?.()
    logger.info('Page', 'OnShowReceived', { activeType: activeSession?.type || 'none' })
    this._processPendingShareQuery()
    this._refreshShareVoiceCache()
  },

  _processPendingShareQuery() {
    if (this._pendingSharedPrompt) {
      logger.debug('Page', 'WarmStartSkipped', { reason: 'onLoadAlreadyProcessed' })
      return
    }
    const parsed = consumePendingShareQuery(state, Date.now())
    if (!parsed) {
      return
    }
    this._pendingSharedPrompt = parsed.prompt
this._pendingSharedShare = {
        prompt: parsed.prompt,
        voiceId: parsed.voiceId,
        voiceUri: parsed.voiceUri,
        shareId: parsed.shareId,
        fromOpenid: parsed.fromOpenid
      }
      logger.info('Page', 'SharedPromptReceivedViaWarmStart', {
      promptLength: parsed.prompt.length,
      hasVoiceId: !!parsed.voiceId,
      hasVoice: !!parsed.voiceUri,
      hasShareId: !!parsed.shareId
    })
    if (this.controller) {
      this._handleShareEntry(this._pendingSharedShare).catch((e) => {
        logger.error('Page', 'HandleShareEntry failed (warm-start)', e)
      })
    } else {
      logger.warn('Page', 'WarmStartControllerNotReady', {
        promptLength: parsed.prompt.length
      })
      const watchStart = Date.now()
      this._warmStartWatcher = waitForControllerThenExecute(this, {
        pollIntervalMs: 100,
        maxWaitMs: 10000,
        onReady: () => {
          logger.info('Page', 'WarmStartControllerLateReady', {
            waitedMs: Date.now() - watchStart,
            promptLength: parsed.prompt.length
          })
          this._handleShareEntry(this._pendingSharedShare).catch((e) => {
            logger.error('Page', 'HandleShareEntry failed (late-ready)', e)
          })
        },
        onTimeout: (waitedMs) => {
          logger.error('Page', 'WarmStartControllerNeverReady', {
            waitedMs,
            promptLength: parsed.prompt.length
          })
        }
      })
    }
  },

  onHide() {
    clearTimeout(this.longPressTimer)
    this.longPressTimer = null
    IndexLogic.handleTouchCleanupOutcome(this, 'hide')
  },

  onUnload() {
    if (this._controllerWatcher) {
      clearInterval(this._controllerWatcher)
      this._controllerWatcher = null
    }
    this._stopAuthLoadingAnimation()
    clearTimeout(this.longPressTimer)
    this.longPressTimer = null
    IndexLogic.handleTouchCleanupOutcome(this, 'unload')
    const activeSession = this.controller?.getActiveSession?.()
    if (activeSession && activeSession.type === 'shared') {
      logger.info('Page', 'ShareSessionReleased', { storyId: activeSession.storyId })
    }
  },

  onTouchStart(e) {

    if (!this.controller) {
      logger.debug('Page', 'TouchStartBlocked', { reason: 'no_controller' })
      logger.warn('Page', 'TouchBeforeReady', { action: 'blocked_touch' })
      const toast = new ToastHandler(this)
      toast.showProgress(Messages.recording.initWait)
      return
    }
    const activeSession = this.controller?.getActiveSession?.()
    if (activeSession && activeSession.type === 'shared' && activeSession.sharedData) {
      logger.info('Page', 'SharePromptModified', { reason: 'user_started_recording' })
    }
    const authStatus = wx.getStorageSync('recordingAuth')
    if (authStatus !== 'authorized') {
      logger.debug('Page', 'TouchStartBlocked', {
        reason: authStatus === 'denied' ? 'auth_denied' : 'auth_unknown'
      })
      if (authStatus === 'denied') {
        wx.showModal({
          title: Messages.recording.permissionTitle,
          content: Messages.recording.permissionContent,
          confirmText: '去设置',
          success: (res) => {
            if (res.confirm) wx.openSetting()
          }
        })
      } else {
        wx.authorize({ scope: 'scope.record', fail: () => wx.setStorageSync('recordingAuth', 'denied') })
      }
      return
    }

    IndexLogic.handleTouchStartOutcome(this, e)
    this.longPressTimer = setTimeout(() => {
      IndexLogic.handleLongPressTrigger(this)
    }, IndexLogic.TOUCH_CONSTANTS.LONG_PRESS_DURATION_MS)
  },

  onTouchEnd(e) {
    if (this.isRecordingStarted) {
      if (this.data.showCancelHint) {
        logger.logUserAction('record_cancel', { preState: AppState.Recording, postState: AppState.Idle, duration: Date.now() - this.touchStartTime })
      } else {
        logger.logUserAction('record_end', { preState: AppState.Recording, postState: AppState.Generating, duration: Date.now() - this.touchStartTime })
      }
    }
    IndexLogic.handleTouchEndOutcome(this, e)
  },

  onTouchMove(e) {
    IndexLogic.handleTouchMoveOutcome(this, e)
  },

  onTouchCancel(e) {
    IndexLogic.handleTouchCancelOutcome(this)
  },

  checkAndRequestRecordingAuth() {
    wx.getSetting({
      success: (res) => {
        const authSetting = res.authSetting || {}
        if (authSetting['scope.record'] === true) {
          wx.setStorageSync('recordingAuth', 'authorized')
          return
        }

        if (authSetting['scope.record'] === false) {
          wx.showModal({
            title: Messages.recording.permissionTitle,
            content: Messages.recording.permissionContent,
            confirmText: '去设置',
            success: (modalRes) => {
              if (modalRes.confirm) {
                wx.openSetting({
                  success: (openRes) => {
                    if (openRes.authSetting['scope.record']) {
                      wx.setStorageSync('recordingAuth', 'authorized')
          wx.showToast({ title: Messages.recording.authSuccess, icon: 'success' })
                    }
                  }
                })
              }
            }
          })
          return
        }

        wx.authorize({
          scope: 'scope.record',
          success: () => {
            wx.setStorageSync('recordingAuth', 'authorized')
          },
          fail: () => {
            wx.setStorageSync('recordingAuth', 'denied')
            wx.showModal({
              title: Messages.recording.permissionTitle,
              content: Messages.recording.permissionContent,
              confirmText: '去设置',
              success: (modalRes) => {
                if (modalRes.confirm) wx.openSetting()
              }
            })
          }
        })
      }
    })
  },

  async _refreshShareVoiceCache() {
    try {
      const roleId = wx.getStorageSync('selectedRoleId')
      if (!roleId) {
        this._shareVoiceCache = null
        return
      }
      const cfg = await resolveVoiceConfig(roleId)
      this._shareVoiceCache = {
        roleId,
        voiceUri: cfg.customVoiceUri || null,
        ttsVoiceId: cfg.ttsVoiceId
      }
      logger.info('Page', 'ShareVoiceCacheRefreshed', {
        roleId,
        hasVoiceUri: !!this._shareVoiceCache.voiceUri,
        ttsVoiceId: this._shareVoiceCache.ttsVoiceId
      })
    } catch (e) {
      logger.warn('Page', 'ShareVoiceCacheRefreshFailed', { error: (e && e.message) || String(e) })
      this._shareVoiceCache = null
    }
  },

  onShareAppMessage() {
    const lastPrompt = this.controller?.getLastPrompt?.() || ''
    const cache = this._shareVoiceCache
    const openid = wx.getStorageSync('openid') || ''
    const voiceUri = (cache && cache.voiceUri) || ''
    const query = ShareQueryBuilder.build({
      prompt: lastPrompt || '',
      voiceUri,
      shareId: '',
      fromOpenid: openid
    })
    return {
      title: Messages.share.title,
      path: '/packages/saygoodlight/pages/index/index' + (query ? '?' + query : ''),
      imageUrl: '/packages/saygoodlight/images/icon.jpg'
    }
  },

  onShareTimeline() {
    return {
      title: 'Panda睡前故事',
      query: '',
      imageUrl: '/packages/saygoodlight/images/icon.jpg'
    }
  },

  togglePlay() {
    const s = this.controller?.getStatus()
    IndexLogic.togglePlay(this)
    if (s === 'idle' || s === 'complete') {
      logger.logUserAction('play_story', { preState: AppState.Idle, postState: AppState.Playing, storyId: this.controller?.getAudioUrls()?.[0] })
    } else if (s === 'playing') {
      logger.logUserAction('pause_story', { preState: AppState.Playing, postState: AppState.Paused, storyId: this.controller?.getAudioUrls()?.[0] })
    } else if (s === 'paused') {
      logger.logUserAction('resume_story', { preState: AppState.Paused, postState: AppState.Playing, storyId: this.controller?.getAudioUrls()?.[0] })
    }
  },

  toggleSettings() {
    logger.logUserAction('open_settings', { preState: AppState.Idle, postState: AppState.Idle })
    wx.navigateTo({ url: '/packages/saygoodlight/pages/settings/settings' })
  },

  onAutoFadeChange(e) {
    const v = IndexLogic.getAutoFadeValue(e.detail.value)
    IndexLogic.saveAutoFadeMinutes(v)
    this.setData({ autoFadeMinutes: v })
    logger.logUserAction('auto_fade_change', { preState: AppState.Idle, postState: AppState.Idle, value: v })
  },

  onSpeedChange(e) {
    const speed = parseFloat(e.detail.value)
    IndexLogic.savePlaybackSpeed(speed)
    this.setData({ playbackSpeed: speed })
    this.controller?.updateSpeed(speed)
    logger.logUserAction('speed_change', { preState: AppState.Idle, postState: AppState.Idle, value: speed })
  },

  onBgmChange(e) {
    const ratio = parseInt(e.detail.value)
    IndexLogic.saveBgmRatio(ratio)
    this.setData({ bgmRatio: ratio })
    this.controller?.updateBgmRatio(ratio)
    logger.logUserAction('bgm_change', { preState: AppState.Idle, postState: AppState.Idle, value: ratio })
  },

  onDarkModeChange(e) {
    IndexLogic.saveDarkMode(e.detail.value)
    this.setData({ darkMode: e.detail.value })
    logger.logUserAction('dark_mode_change', { preState: AppState.Idle, postState: AppState.Idle, value: e.detail.value })
  },

  onRedeemCodeInput(e) {
    this.setData({ redeemCode: e.detail.value.toUpperCase() })
  },

  onRedeemCode() {
    IndexLogic.onRedeemCode(this)
  },

  toggleHistory() {
    IndexLogic.toggleHistory(this)
  },

  closeHistory() {
    this.setData(IndexLogic.buildToggleHistoryData(false))
  },

  playHistoryStory(e) {
    const index = e.currentTarget.dataset.index
    const s = this.data.storyHistory[index]
    IndexLogic.playHistoryStory(this, index)
    logger.logUserAction('play_history', { preState: AppState.Idle, postState: AppState.Playing, historyStoryId: s?.storyId })
  },

  preventScroll() {
  },

  onAutoPlayNext() {
    IndexLogic.onAutoPlayNext(this)
  }
})
