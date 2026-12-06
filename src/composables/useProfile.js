import { getCurrentScope, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { isAbortError } from '../api/ApiError.js'

/**
 * 프로필 한 건(M-1·M-7). load는 화면을 비우고 새로 받고, refresh는 보이는 값을 둔 채 통계 등을 다시 받는다.
 * refresh 실패는 값을 유지하고 refreshError에만 남긴다. 단 401·404는 더 보여 줄 수 없으므로 오류 화면으로 바꾼다.
 * 늦게 도착한 이전 응답과 scope 종료 뒤 응답은 버린다.
 *
 * @param {(params: { signal: AbortSignal }) => Promise<object>} fetchProfile
 */
export function useProfile(fetchProfile) {
  const status = ref('idle') // idle | loading | success | error
  const profile = shallowRef(null)
  const error = shallowRef(null)
  const refreshError = shallowRef(null)
  let requestId = 0
  let controller = null

  async function request(keep) {
    const current = ++requestId
    controller?.abort()
    controller = new AbortController()
    refreshError.value = null
    if (!keep) {
      status.value = 'loading'
      profile.value = null
      error.value = null
    }
    try {
      const result = await fetchProfile({ signal: controller.signal })
      if (current !== requestId) return
      profile.value = result
      error.value = null
      status.value = 'success'
    } catch (err) {
      if (current !== requestId || isAbortError(err)) return
      if (keep && err?.status !== 401 && err?.status !== 404) {
        refreshError.value = err
        return
      }
      profile.value = null
      error.value = err
      status.value = 'error'
    }
  }

  const load = () => request(false)
  const refresh = () => request(profile.value !== null)

  /** 서버가 돌려준 최신 값(M-2 응답)으로 바꾼다. 진행 중인 이전 조회는 버린다. */
  function replace(next) {
    requestId += 1
    controller?.abort()
    profile.value = next
    error.value = null
    refreshError.value = null
    status.value = 'success'
  }

  /** 값·오류·진행 중 요청을 모두 비우고 처음 상태(idle)로 돌린다. 이후에 도착하는 이전 응답은 버린다. */
  function reset() {
    requestId += 1
    controller?.abort()
    controller = null
    profile.value = null
    error.value = null
    refreshError.value = null
    status.value = 'idle'
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      requestId += 1
      controller?.abort()
    })
  }

  return {
    status: readonly(status),
    profile: readonly(profile),
    error: readonly(error),
    refreshError: readonly(refreshError),
    load,
    refresh,
    replace,
    reset,
  }
}
