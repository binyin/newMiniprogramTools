const { logger, AppState } = require('../../utils/logger.js')
const { Messages } = require('../../utils/messages.js')
const { VOICE_ROLES, DEFAULT_ROLE_ID } = require('../../services/voice-role.config.js')
const { loadCustomVoicesWithLimit, deleteCustomVoice, uploadCustomVoice, preheatVoice } = require('../../services/custom-voice.service.js')
const { validateRoleName, truncateRoleNameForDisplay } = require('../../services/voice-name-validator.js')
const { toDateOnly } = require('../../services/date.util.js')
const { state } = require('../../runtime/state.js')
const bootstrap = require('../../runtime/bootstrap.js')

const VOICE_CLONE_TEXT = '在一无所知中，梦里的一天结束了。一个新的轮回便会开始，让我们走进故事世界。'

Page({
  data: {
    playbackSpeed: 0.9,
    bgmRatio: 30,
    darkMode: true,
    autoFadeMinutes: 30,
    membershipType: 0,
    membershipLevel: 'none',
    expireDate: null,
    showFadeOut: false,
    redeemCode: '',
    redeemLoading: false,
    redeemMessage: '',
    roles: VOICE_ROLES,
    customRoles: [],
    allRoles: VOICE_ROLES.map(r => ({
      id: r.id,
      name: r.name,
      style: r.style,
      icon: r.icon,
      isBuiltIn: true
    })),
    selectedRoleId: DEFAULT_ROLE_ID,
    isVip: false,
    defaultRoleId: DEFAULT_ROLE_ID,
    customRoleLimit: 0,
    customRoleCount: 0,

    showAddRoleModal: false,
    showConsentModal: false,
    consentChecked: false,
    newRoleName: '',
    isRecording: false,
    recordingDuration: 0,
    recordedFilePath: null,
    isPlayingPreview: false
  },

  onLoad() {
    this._isFirstShow = true
    try {
      bootstrap.boot()
      this.loadSettings()
      this.loadMembershipInfo()
      this.loadRoleSettings()
      this.loadCustomRoles()
      this.setData({ showFadeOut: true })
    } catch (e) {
      logger.error('Settings', 'onLoad error', e)
    }
  },

  onShow() {
    if (this._isFirstShow) {
      this._isFirstShow = false
      return
    }
    this.loadMembershipInfo()
    this.loadCustomRoles()
  },

  onHide() {
    this._cleanupRecorder()
  },

  onUnload() {
    this._cleanupRecorder()
  },

  loadSettings() {
    try {
      const playbackSpeed = parseFloat((wx.getStorageSync('playbackSpeed') || 1.0).toFixed(1))
      this.setData({
        playbackSpeed,
        bgmRatio: wx.getStorageSync('bgmRatio') || 30,
        darkMode: wx.getStorageSync('darkMode'),
        autoFadeMinutes: wx.getStorageSync('autoFadeMinutes') || 30
      })
    } catch (e) {
      logger.error('Settings', 'loadSettings error', e)
    }
  },

  loadMembershipInfo() {
    const entitlement = bootstrap.getEntitlement()
    const cached = entitlement && entitlement.getMembership()
    if (cached) {
      this.setData({
        membershipType: cached.membershipType,
        expireDate: cached.expireDate,
        showFadeOut: cached.membershipType === 1 && !!cached.expireDate,
        isVip: cached.membershipType === 1 && !!cached.expireDate
      })
    }
    this._refreshMembershipFromCloud()
  },

  async _refreshMembershipFromCloud() {
    const openid = wx.getStorageSync('openid')
    const authData = wx.getStorageSync('auth_data')
    const token = authData?.token
    if (!openid || !token) return

    try {
      const result = await wx.cloud.callFunction({
        name: 'checkMembership',
        data: { openid, token }
      })
      const res = result.result || {}
      const expireDateRaw = res.expire_date || res.standard_expire_date || res.max_expire_date || null
      const expireDate = toDateOnly(expireDateRaw)
      if (res.code === 0) {
        const entitlement = bootstrap.getEntitlement()
        entitlement && entitlement.setMembership({
          membershipType: res.membership_type || 0,
          expireDate,
          dailyQuota: res.daily_quota || 0,
          remainingQuota: res.remaining_quota || 0
        })
        const membershipType = res.membership_type || 0
        const isVip = membershipType === 1 && !!expireDate

        this.setData({
          membershipType,
          expireDate,
          showFadeOut: isVip,
          isVip
        })

        logger.info('Settings', 'refreshMembership done', {
          membershipType,
          expireDate,
          isVip
        })
      }
    } catch (e) {
      logger.error('Settings', '_refreshMembershipFromCloud error', e)
    }
  },

  async loadCustomRoles() {
    try {
      logger.debug('Settings', 'loadCustomRoles start')
      const { voices } = await loadCustomVoicesWithLimit()
      const displayRoles = voices.map(r => ({
        ...r,
        displayName: truncateRoleNameForDisplay(r.name)
      }))

      const customDisplayRoles = voices.map(r => ({
        id: 'custom_' + r.id,
        rawId: r.id,
        name: truncateRoleNameForDisplay(r.name),
        style: '',
        icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0OCIgaGVpZ2h0PSI0OCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSIjRjVENzZFIj48cGF0aCBkPSJNMTIgMTRhMyAzIDAgMCAwIDMtM1Y1YTMgMyAwIDAgMC02IDB2NmEzIDMgMCAwIDAgMyAzeiIvPjxwYXRoIGQ9Ik0xOSAxMWExIDEgMCAxIDAtMiAwIDUgNSAwIDAgMS0xMCAwIDEgMSAwIDEgMC0yIDAgNyA3IDAgMCAwIDYgNi45MlYyMWExIDEgMCAxIDAgMiAwdi0zLjA4QTcgNyAwIDAgMCAxOSAxMXoiLz48L3N2Zz4=',
        isBuiltIn: false
      }))

      const builtInRoles = VOICE_ROLES.map(r => ({
        id: r.id,
        name: r.name,
        style: r.style,
        icon: r.icon,
        isBuiltIn: true
      }))

      // 从本地缓存读取角色数量上限（登录时已缓存）
      const DEFAULT_CUSTOM_ROLE_LIMIT = 5
      const authData = wx.getStorageSync('auth_data') || {}
      const limit = authData.custom_role_limit || DEFAULT_CUSTOM_ROLE_LIMIT

      logger.debug('Settings', 'loadCustomRoles success', { count: displayRoles.length, limit })
      this.setData({
        customRoles: displayRoles,
        allRoles: [...builtInRoles, ...customDisplayRoles],
        customRoleCount: displayRoles.length,
        customRoleLimit: limit
      })
    } catch (e) {
      logger.error('Settings', 'loadCustomRoles', e, { })
    }
  },

  loadRoleSettings() {
    try {
      const selectedRoleId = wx.getStorageSync('selectedRoleId') || DEFAULT_ROLE_ID
      this.setData({ selectedRoleId })
    } catch (e) {
      logger.error('Settings', 'loadRoleSettings error', e)
    }
  },

  onRoleSelect(e) {
    try {
      const roleId = e.currentTarget.dataset.id
      const { defaultRoleId } = this.data

      wx.setStorageSync('selectedRoleId', roleId)
      this.setData({ selectedRoleId: roleId })

      const controller = state.controller
      const hasActiveStory = controller && controller.getStatus &&
        (controller.getStatus() === 'playing' || controller.getStatus() === 'paused')

      if (controller && typeof controller.applyVoiceConfig === 'function') {
        controller.applyVoiceConfig(roleId)
          .then(() => {
            const msg = hasActiveStory
              ? '已切换，新声音将从当前段落开始'
              : '已切换'
            wx.showToast({ title: msg, icon: 'success', duration: 2000 })
          })
          .catch((err) => {
            logger.error('Settings', 'applyVoiceConfig failed', err, { roleId })
            wx.showToast({ title: '切换失败，请重试', icon: 'none' })
          })
      } else {
        wx.showToast({ title: '已切换', icon: 'success', duration: 2000 })
      }

      logger.logUserAction('role_change', { preState: AppState.Idle, postState: AppState.Idle, roleId, hasActiveStory })
    } catch (e) {
      logger.error('Settings', 'onRoleSelect error', e)
    }
  },

  onSpeedChange(e) {
    try {
      const value = parseFloat(e.detail.value.toFixed(1))
      wx.setStorageSync('playbackSpeed', value)
      this.setData({ playbackSpeed: value })
      logger.logUserAction('speed_change', { preState: AppState.Idle, postState: AppState.Idle, value })
    } catch (e) {
      logger.error('Settings', 'onSpeedChange error', e)
    }
  },

  onBgmChange(e) {
    try {
      const value = e.detail.value
      wx.setStorageSync('bgmRatio', value)
      this.setData({ bgmRatio: value })
      logger.logUserAction('bgm_change', { preState: AppState.Idle, postState: AppState.Idle, value })
    } catch (e) {
      logger.error('Settings', 'onBgmChange error', e)
    }
  },

  onDarkModeChange(e) {
    try {
      const value = e.detail.value
      wx.setStorageSync('darkMode', value)
      this.setData({ darkMode: value })
    } catch (e) {
      logger.error('Settings', 'onDarkModeChange error', e)
    }
  },

  onAutoFadeChange(e) {
    try {
      const value = [15, 30, 45, 60][e.detail.value]
      wx.setStorageSync('autoFadeMinutes', value)
      this.setData({ autoFadeMinutes: value })
      logger.logUserAction('auto_fade_change', { preState: AppState.Idle, postState: AppState.Idle, value })
    } catch (e) {
      logger.error('Settings', 'onAutoFadeChange error', e)
    }
  },

  onRedeemCodeInput(e) {
    this.setData({ redeemCode: e.detail.value.toUpperCase(), redeemMessage: '' })
  },

  onRedeemCodeBlur(e) {
    const code = e.detail.value.trim()
    if (!code) return
    
    const valid = this._verifyCheckDigit(code)
    logger.logUserAction('redeem_check', { preState: AppState.Idle, postState: AppState.Idle, valid })
    if (!valid) {
      this.setData({ redeemMessage: '兑换码格式错误' })
    }
  },

  _verifyCheckDigit(code) {
    if (!code || code.length !== 12) return false
    const instanceId = code.slice(0, 2)
    const payload = code.slice(2, 10)
    const providedCheck = code.slice(10, 12)
    
    let sum = 0
    for (let i = 0; i < instanceId.length + payload.length; i++) {
      sum += code.charCodeAt(i)
    }
    const calculatedCheck = String(sum % 100).padStart(2, '0')
    
    return calculatedCheck === providedCheck
  },

  async onRedeemSubmit() {
const code = this.data.redeemCode.trim()

      if (!code) {
        this.setData({ redeemMessage: Messages.redeem.emptyInput })
        return
      }

      if (!this._verifyCheckDigit(code)) {
      this.setData({ redeemMessage: Messages.redeem.formatError })
        return
      }

      this.setData({ redeemLoading: true, redeemMessage: '' })

      const maskedCode = code.substring(0, 3) + '****'

    try {
      const openid = wx.getStorageSync('openid')
      const authData = wx.getStorageSync('auth_data') || {}
      const token = authData.token
      const result = await wx.cloud.callFunction({
        name: 'redeemCode',
        data: { code, openid, token }
      })

      const res = result.result || {}
      if (res.code === 429) {
        wx.showToast({ title: `操作太频繁，请${res.retry_after || 30}秒后再试`, icon: 'none', duration: 3000 })
        this.setData({ redeemLoading: false })
        return
      }
      if (res.code === 0) {
        const expireDateRaw = res.expire_date || res.standard_expire_date || res.max_expire_date || null
        const expireDate = toDateOnly(expireDateRaw)
        this.setData({
          redeemMessage: Messages.redeem.success,
          membershipType: 1,
          membershipLevel: res.active_membership_level || 'standard',
          expireDate,
          showFadeOut: true,
          redeemCode: ''
        })

        const authData = wx.getStorageSync('auth_data') || {}
        authData.membership = {
          ...authData.membership,
          membership_type: 1,
          expire_date: expireDate,
          active_membership_level: res.active_membership_level,
          standard_expire_date: res.standard_expire_date,
          max_expire_date: res.max_expire_date
        }
        wx.setStorageSync('auth_data', authData)

        const entitlement = bootstrap.getEntitlement()
        entitlement && entitlement.setMembership({
          membershipType: 1,
          level: res.active_membership_level || 'standard',
          standardExpireDate: res.standard_expire_date || null,
          maxExpireDate: res.max_expire_date || null,
          expireDate
        })

        logger.logUserAction('redeem_submit', { preState: AppState.Idle, postState: AppState.Idle, code: maskedCode, result: 'success', level: res.active_membership_level, expireDate })
      } else {
        logger.logUserAction('redeem_submit', { preState: AppState.Idle, postState: AppState.Idle, code: maskedCode, result: 'failed', reason: res.error })
        this.setData({ redeemMessage: res.error || Messages.redeem.failed })
      }
    } catch (e) {
      logger.logUserAction('redeem_submit', { preState: AppState.Idle, postState: AppState.Idle, code: maskedCode, result: 'failed', reason: 'exception' })
      logger.error('Settings', 'redeem error', e)
      this.setData({ redeemMessage: Messages.redeem.retry })
    } finally {
      this.setData({ redeemLoading: false })
    }
  },

  // 显示声纹使用同意弹窗
  onShowConsentModal() {
    this.setData({ showConsentModal: true, consentChecked: false })
  },

  // 隐藏声纹使用同意弹窗
  onHideConsentModal() {
    this.setData({ showConsentModal: false })
  },

  // 同意框状态改变
  onConsentCheckChange() {
    this.setData({ consentChecked: !this.data.consentChecked })
  },

  // 确认同意（每次都需勾选，不保存）
  onConsentConfirm() {
    if (!this.data.consentChecked) {
      wx.showToast({ title: '请先勾选同意', icon: 'none' })
      return
    }
    this.setData({ showConsentModal: false, showAddRoleModal: true, newRoleName: '', recordedFilePath: null })
  },

  // 显示添加角色弹窗
  onShowAddRoleModal() {
    const { customRoleLimit, customRoleCount } = this.data

    if (customRoleLimit > 0 && customRoleCount >= customRoleLimit) {
      logger.warn('Settings', 'onShowAddRoleModal blocked', { customRoleCount, customRoleLimit })
      wx.showToast({ title: `最多添加${customRoleLimit}个角色`, icon: 'none' })
      return
    }

    logger.debug('Settings', 'onShowAddRoleModal proceed', { customRoleCount, customRoleLimit })
    // 每次添加角色都需勾选同意
    this.onShowConsentModal()
  },

  // 隐藏添加角色弹窗
  onHideAddRoleModal() {
    this.setData({ showAddRoleModal: false })
  },

  // 新角色名称输入
  onNewRoleNameInput(e) {
    this.setData({ newRoleName: e.detail.value })
  },

  // 开始录音
  onStartRecording() {
    if (this.data.isRecording) {
      logger.warn('Settings', 'onStartRecording already recording, skip', { duration: this.data.recordingDuration })
      return
    }
    logger.info('Settings', 'onStartRecording ENTER', { isRecording: this.data.isRecording })
    preheatVoice()
    this._disposeOldRecordingFile()
    const recorderManager = wx.getRecorderManager()
    this._registerRecorderListeners(recorderManager)
    this._startRecorder(recorderManager)
  },

  // 释放旧录音临时文件（unlink 异步，失败忽略）
  _disposeOldRecordingFile() {
    const oldPath = this.data.recordedFilePath
    if (!oldPath) return
    try {
      wx.getFileSystemManager().unlink({ filePath: oldPath })
      logger.info('Settings', 'disposeOldRecordingFile unlinked', { oldPath })
    } catch (e) {
      logger.warn('Settings', 'disposeOldRecordingFile unlink failed', e, { oldPath })
    }
    this.setData({ recordedFilePath: null })
  },

  // 注册 recorder 监听器（只注册一次，避免重复绑定）
  _registerRecorderListeners(recorderManager) {
    if (this._recorderListenersBound) return
    recorderManager.onStart(() => {
      logger.info('Settings', 'recorder onStart FIRED', { hasTimer: !!this._recordingTimer })
      this.setData({ isRecording: true, recordingDuration: 0 })
      this._recordingTimer = setInterval(() => {
        this.setData({ recordingDuration: this.data.recordingDuration + 1 })
        if (this.data.recordingDuration >= 15) {
          this.onStopRecording()
        }
      }, 1000)
    })
    recorderManager.onStop((res) => {
      clearInterval(this._recordingTimer)
      this._recordingTimer = null
      logger.info('Settings', 'recorder onStop', { filePath: res.tempFilePath, duration: this.data.recordingDuration, isRecording: this.data.isRecording, hasTimer: !!this._recordingTimer })
      this.setData({ isRecording: false, recordedFilePath: res.tempFilePath })
    })
    recorderManager.onError((err) => {
      clearInterval(this._recordingTimer)
      this._recordingTimer = null
      logger.error('Settings', 'recorder onError', err, { sampleRate: 16000, format: 'mp3', duration: 15000 })
      this.setData({ isRecording: false })
      wx.showToast({ title: '录音启动失败，请确保已授权麦克风权限后重试', icon: 'none', duration: 2500 })
    })
    this._recorderListenersBound = true
  },

  // 启动 recorder（mp3 录音：InnerAudioContext 直接播放，云函数 base64 接收体积小）
  _startRecorder(recorderManager) {
    logger.info('Settings', 'recorder.start CALLING', { duration: 15000, sampleRate: 16000, format: 'mp3' })
    recorderManager.start({
      duration: 15000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 96000,
      format: 'mp3'
    })
    logger.info('Settings', 'recorder.start CALLED', {})
  },

  // 停止录音（幂等：非录音状态直接返回；主动清 timer 防泄漏）
  onStopRecording() {
    if (!this.data.isRecording) {
      logger.debug('Settings', 'onStopRecording not recording, skip', { isRecording: this.data.isRecording })
      return
    }
    logger.info('Settings', 'onStopRecording MANUAL', { isRecording: this.data.isRecording })
    clearInterval(this._recordingTimer)
    this._recordingTimer = null
    this.setData({ isRecording: false })
    const recorderManager = wx.getRecorderManager()
    recorderManager.stop()
  },

  // 清理录音资源（onHide/onUnload 调用，防页面离开后 timer 泄漏）
  _cleanupRecorder() {
    if (this._recordingTimer) {
      clearInterval(this._recordingTimer)
      this._recordingTimer = null
      logger.info('Settings', 'cleanup recording timer on hide/unload', {})
    }
    if (this._previewAudio) {
      try { this._previewAudio.destroy() } catch (e) { /* ignore */ }
      this._previewAudio = null
    }
    if (this.data.isRecording) {
      const recorderManager = wx.getRecorderManager()
      recorderManager.stop()
      this.setData({ isRecording: false })
    }
  },

  // 试听录音
  onPreviewRecording() {
    const { recordedFilePath } = this.data
    if (!recordedFilePath) {
      logger.warn('Settings', 'onPreviewRecording no file')
      return
    }

    // 销毁旧 audio 上下文（防多实例并发）
    if (this._previewAudio) {
      try { this._previewAudio.destroy() } catch (e) { /* 销毁已释放实例，忽略 */ }
      this._previewAudio = null
    }

    logger.debug('Settings', 'onPreviewRecording play', { filePath: recordedFilePath })
    const audio = wx.createInnerAudioContext()
    audio.obeyMuteSwitch = false
    audio.src = recordedFilePath
    audio.onEnded(() => {
      logger.debug('Settings', 'preview ended')
      this.setData({ isPlayingPreview: false })
    })
    audio.onError((err) => {
      logger.error('Settings', 'preview audio error', err, { filePath: recordedFilePath, errMsg: err?.errMsg, errCode: err?.errCode })
      this.setData({ isPlayingPreview: false })
      wx.showToast({ title: '试听播放失败，请检查网络后重试', icon: 'none', duration: 2500 })
    })
    audio.play()
    this._previewAudio = audio
    this.setData({ isPlayingPreview: true })
  },

  // 删除自定义角色
  async onDeleteCustomRole(e) {
    const voiceId = e.currentTarget.dataset.id
    const voiceName = e.currentTarget.dataset.name
    
    wx.showModal({
      title: '删除角色',
      content: `确定要删除"${voiceName}"吗？`,
      success: async (res) => {
        if (res.confirm) {
          logger.info('Settings', 'onDeleteCustomRole start', { voiceId, voiceName })
          logger.debug('Settings', 'calling deleteCustomVoice', { voiceId })
          const result = await deleteCustomVoice(voiceId)
          if (result.success) {
            logger.info('Settings', 'onDeleteCustomRole success', { voiceId, voiceName })
            wx.showToast({ title: '删除成功', icon: 'success' })
            this.loadCustomRoles()
          } else {
            logger.warn('Settings', 'onDeleteCustomRole failed', { voiceId, voiceName, error: result.error })
            wx.showToast({ title: '删除失败，请重试', icon: 'none' })
          }
        }
      }
    })
  },

  // 提交新角色
  async onSubmitNewRole() {
    const { newRoleName, recordedFilePath } = this.data

    if (!newRoleName.trim()) {
      logger.warn('Settings', 'onSubmitNewRole empty name')
      wx.showToast({ title: '请输入角色名称', icon: 'none' })
      return
    }

    const nameCheck = validateRoleName(newRoleName)
    if (!nameCheck.valid) {
      logger.warn('Settings', 'onSubmitNewRole invalid name', { name: newRoleName, error: nameCheck.error })
      wx.showToast({ title: nameCheck.error, icon: 'none' })
      return
    }

    if (!recordedFilePath) {
      logger.warn('Settings', 'onSubmitNewRole no recording')
      wx.showToast({ title: '请先录音', icon: 'none' })
      return
    }

    const name = newRoleName.trim()
    const submitStart = Date.now()
    logger.info('Settings', 'onSubmitNewRole start', { name, hasRecording: !!recordedFilePath })
    logger.logUserAction('upload_role_start', { name, hasRecording: !!recordedFilePath })

    try {
      wx.showLoading({ title: '上传中...' })

      const bufferStart = Date.now()
      logger.debug('Settings', 'reading file as binary', { filePath: recordedFilePath })
      const audioBuffer = await this._fileToBuffer(recordedFilePath)
      const bufferMs = Date.now() - bufferStart
      logger.logUserAction('upload_role_phase', { phase: 'fileToBuffer', durationMs: bufferMs, bytes: audioBuffer?.byteLength })

      logger.debug('Settings', 'calling uploadCustomVoice', { name, textLength: VOICE_CLONE_TEXT.length })
      const result = await uploadCustomVoice(
        name,
        audioBuffer,
        VOICE_CLONE_TEXT
      )

      wx.hideLoading()

      const submitMs = Date.now() - submitStart
      if (result.success) {
        logger.info('Settings', 'onSubmitNewRole success', { name, voiceUri: result.voiceUri, durationMs: submitMs, phases: result.phases })
        logger.logUserAction('upload_role_success', { name, voiceUri: result.voiceUri, durationMs: submitMs, phases: result.phases })
        wx.showToast({ title: '添加成功', icon: 'success' })
        this.setData({ showAddRoleModal: false, newRoleName: '', recordedFilePath: null })
        this.loadCustomRoles()
        this._refreshMembershipFromCloud()
      } else {
        // 透传云函数错误（产品决策：让用户看到具体原因）
        logger.warn('Settings', 'onSubmitNewRole biz failed', { name, error: result.error, durationMs: submitMs })
        logger.logUserAction('upload_role_failed', { name, error: result.error, durationMs: submitMs })
        wx.showToast({ title: result.error || '添加时遇到问题，请稍后再试', icon: 'none', duration: 2500 })
      }
    } catch (e) {
      wx.hideLoading()
      const submitMs = Date.now() - submitStart
      logger.error('Settings', 'onSubmitNewRole', e, { name, filePath: recordedFilePath, durationMs: submitMs })
      logger.logUserAction('upload_role_error', { name, error: e?.errMsg || e?.message, durationMs: submitMs })
      wx.showToast({ title: '添加时遇到问题，请稍后再试', icon: 'none', duration: 2500 })
    }
  },

  // 文件读取为二进制（避免 base64 +33% 开销，wx.cloud.callFunction 二进制传输）
  _fileToBuffer(filePath) {
    const startTs = Date.now()
    return new Promise((resolve, reject) => {
      wx.getFileSystemManager().readFile({
        filePath: filePath,
        success: (res) => {
          const durationMs = Date.now() - startTs
          logger.debug('Settings', '_fileToBuffer success', { filePath, byteLength: res.data?.byteLength, durationMs })
          resolve(res.data)
        },
        fail: (err) => {
          const durationMs = Date.now() - startTs
          logger.error('Settings', '_fileToBuffer failed', err, { filePath, durationMs })
          reject(err)
        }
      })
    })
  },


})
