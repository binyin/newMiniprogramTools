// 微信小程序 wx 全局对象模拟
// 用于 Vitest 单元测试环境

/** 同步分包运行时状态：业务代码改读 runtime/state，不再依赖 getApp */
function seedRuntimeState(): void {
  try {
    const { state } = require('../runtime/state.js')
    state.authToken = 'mock-token'
    state.authReady = false
    state.pendingShareQuery = undefined
    state.entitlement = {
      init: () => {},
      setMembership: () => {},
      getState: () => ({ membership_type: 0, remaining_quota: 10 }),
      canRecord: () => ({ allowed: true }),
      consumeQuota: async () => ({ remaining: 10, success: true })
    } as any
  } catch (e) {
    // 运行时状态不可用时不影响用例继续
  }
}

export function createWxMock() {
  const storage = new Map<string, any>()
  const listeners: Record<string, Function[]> = {}

  const mockBgAudioManager = {
    src: '',
    title: '',
    coverImgUrl: '',
    currentTime: 0,
    duration: 0,
    paused: true,
    _listeners: {} as Record<string, Function[]>,
    onEnded(cb: Function) { this._listeners.ended = this._listeners.ended || []; this._listeners.ended.push(cb) },
    onPlay(cb: Function) { this._listeners.play = this._listeners.play || []; this._listeners.play.push(cb) },
    onPause(cb: Function) { this._listeners.pause = this._listeners.pause || []; this._listeners.pause.push(cb) },
    onStop(cb: Function) { this._listeners.stop = this._listeners.stop || []; this._listeners.stop.push(cb) },
    onTimeUpdate(cb: Function) { this._listeners.timeUpdate = this._listeners.timeUpdate || []; this._listeners.timeUpdate.push(cb) },
    onError(cb: Function) { this._listeners.error = this._listeners.error || []; this._listeners.error.push(cb) },
    offEnded(_cb?: Function) { this._listeners.ended = [] },
    offPlay(_cb?: Function) { this._listeners.play = [] },
    offPause(_cb?: Function) { this._listeners.pause = [] },
    offStop(_cb?: Function) { this._listeners.stop = [] },
    offTimeUpdate(_cb?: Function) { this._listeners.timeUpdate = [] },
    play() { this.paused = false; (this._listeners.play || []).forEach(cb => cb()) },
    pause() { this.paused = true; (this._listeners.pause || []).forEach(cb => cb()) },
    stop() { this.paused = true; this.src = ''; (this._listeners.stop || []).forEach(cb => cb()) },
    _triggerEnded() { (this._listeners.ended || []).forEach(cb => cb()) },
    _triggerTimeUpdate(time: number, duration: number) {
      this.currentTime = time
      this.duration = duration
      ;(this._listeners.timeUpdate || []).forEach(cb => cb())
    },
    _triggerError(err: any) { (this._listeners.error || []).forEach(cb => cb(err)) },
    seek(position: number) { this.currentTime = position },
    _registeredListenerCounts() {
      const c: Record<string, number> = {}
      for (const k of Object.keys(this._listeners)) c[k] = this._listeners[k].length
      return c
    }
  }

  const mockInnerAudioContext = {
    src: '',
    volume: 1,
    _listeners: {} as Record<string, Function[]>,
    onPlay(cb: Function) { this._listeners.play = this._listeners.play || []; this._listeners.play.push(cb) },
    onPause(cb: Function) { this._listeners.pause = this._listeners.pause || []; this._listeners.pause.push(cb) },
    onStop(cb: Function) { this._listeners.stop = this._listeners.stop || []; this._listeners.stop.push(cb) },
    onEnded(cb: Function) { this._listeners.ended = this._listeners.ended || []; this._listeners.ended.push(cb) },
    play() { (this._listeners.play || []).forEach(cb => cb()) },
    pause() { (this._listeners.pause || []).forEach(cb => cb()) },
    stop() { (this._listeners.stop || []).forEach(cb => cb()) },
    destroy() {}
  }

  const mockRecorderManager = {
    _listeners: {} as Record<string, Function[]>,
    onFrameRecorded(cb: Function) { this._listeners.frame = this._listeners.frame || []; this._listeners.frame.push(cb) },
    onStop(cb: Function) { this._listeners.stop = this._listeners.stop || []; this._listeners.stop.push(cb) },
    onError(cb: Function) { this._listeners.error = this._listeners.error || []; this._listeners.error.push(cb) },
    start(_opts: any) {},
    stop() {
      ;(this._listeners.stop || []).forEach(cb => cb({ tempFilePath: '' }))
    }
  }

  const mockFileSystemManager = {
    _pkgFiles: { 'images/icon.jpg': 'mock-icon-data' } as Record<string, any>,
    _userFiles: {} as Record<string, any>,
    mkdir({ dirPath, recursive }: { dirPath: string; recursive: boolean }) {
      return Promise.resolve()
    },
    mkdirSync(dirPath: string, recursive?: boolean) {
      return undefined
    },
    access({ path: accessPath }: { path: string }): Promise<void> {
      return Promise.reject(new Error('dir not exists'))
    },
    accessSync(filePath: string) {
      if (!this._userFiles[filePath] && !this._pkgFiles[filePath]) {
        const err: any = new Error(`file not found: ${filePath}`)
        err.errNo = -1
        throw err
      }
    },
    readFileSync(filePath: string) {
      return this._userFiles[filePath] || this._pkgFiles[filePath] || ''
    },
    writeFileSync(filePath: string, data: any) {
      this._userFiles[filePath] = data
    },
    writeFile({ filePath, data, encoding, success, fail }: any) {
      this._userFiles[filePath] = data
      success?.()
    },
    unlink({ filePath }: { filePath: string }) {},
    unlinkSync(filePath: string) {
      delete this._userFiles[filePath]
    },
  }

  const wxMock = {
    getBackgroundAudioManager: () => mockBgAudioManager,
    createInnerAudioContext: () => mockInnerAudioContext,
    getRecorderManager: () => mockRecorderManager,
    getFileSystemManager: () => mockFileSystemManager,
    getStorageSync: (key: string) => storage.get(key) ?? null,
    setStorageSync: (key: string, value: any) => storage.set(key, value),
    removeStorageSync: (key: string) => storage.delete(key),
    cloud: {
      callFunction: async ({ name, data }: any) => ({
        result: { code: 0, config: {}, encrypted: '', iv: '' }
      }),
      uploadFile: async () => ({ fileID: 'cloud://test.mp3' }),
      getTempFileURL: async ({ fileList }: { fileList: string[] }) => ({
        fileList: fileList.map(fid => ({
          fileID: fid,
          tempFileURL: `https://cdn.example.com/${fid.replace(/[:\/]/g, '_')}`,
          status: 0,
          errMsg: ''
        }))
      })
    },
    env: {
      USER_DATA_PATH: '/tmp/wx-test'
    },
    request: ({ success, fail }: any) => {
      success?.({ data: { access_token: 'mock-token', expires_in: 7200 } })
    },
    showToast: () => {},
    onAppHide: () => {},
    onAppShow: () => {},
    offAppHide: () => {},
    offAppShow: () => {},
    arrayBufferToBase64: (buf: ArrayBuffer) => 'mock-base64',
    // 测试辅助
    _getStorage: () => storage,
    _getBgAudioManager: () => mockBgAudioManager,
    _getRecorderManager: () => mockRecorderManager,
    _getFileSystemManager: () => mockFileSystemManager,
    _clearStorage: () => storage.clear()
  }

  return wxMock
}

// 全局挂载
export function setupWxMock() {
  const wxMock = createWxMock()
  ;(global as any).wx = wxMock
  seedRuntimeState()
  ;(global as any).getApp = () => ({
    globalData: { authToken: 'mock-token' },
    entitlement: {
      canRecord: () => ({ allowed: true }),
      consumeQuota: async () => ({ remaining: 10, success: true })
    }
  })
  return wxMock
}

// 清理
export function teardownWxMock() {
  delete (global as any).wx
  delete (global as any).getApp
}
