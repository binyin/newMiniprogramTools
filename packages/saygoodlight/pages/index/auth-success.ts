export const AUTH_SUCCESS_DURATION_MS = 1000
export const AUTH_SUCCESS_TEXT = '登录成功'

export function startAuthSuccessFlash(
  page: { setData: (data: any) => void, data?: any, _authSuccessStop?: (() => void) | null },
  durationMs: number = AUTH_SUCCESS_DURATION_MS
): () => void {
  if (page._authSuccessStop) {
    page._authSuccessStop()
  }
  page.setData({ statusText: AUTH_SUCCESS_TEXT })
  const timer = setTimeout(() => {
    if (page.data?.statusText === AUTH_SUCCESS_TEXT) {
      page.setData({ statusText: '' })
    }
    page._authSuccessStop = null
  }, durationMs)
  page._authSuccessStop = () => {
    clearTimeout(timer)
    page._authSuccessStop = null
  }
  return page._authSuccessStop
}
