import { shallowRef } from 'vue'

/**
 * 렌더링 테스트용 '@/auth/appSession' 대역 (tests/loginUnconfirmedRender.test.mjs가 Vite 플러그인으로 바꿔 끼운다).
 * 화면 컴포넌트는 그대로 두고, 앱 전역 세션 자리에 테스트가 만든 실제 createAuthSession 탭(인증 mock HTTP에 연결)을 꽂는다.
 * 그래서 화면이 보는 상태는 실제 session.js가 만든 getState() 결과다. 렌더링 중에는 API를 부르지 않는다.
 */
let target = null
let unsubscribe = null
const listeners = new Set()
const stateRef = shallowRef({ status: 'initializing', busy: null, notice: null, expiresAt: null })

/** 테스트: 화면이 볼 세션(실제 createAuthSession)을 연결한다 */
export function useTestSession(session) {
  unsubscribe?.()
  target = session
  stateRef.value = session.getState()
  unsubscribe = session.subscribe((next) => {
    stateRef.value = next
    for (const fn of listeners) fn(next)
  })
}

function current() {
  if (!target) throw new Error('testAppSession: useTestSession()으로 세션을 먼저 연결해야 한다')
  return target
}

export const authSession = new Proxy(
  {
    getState: () => stateRef.value,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  },
  {
    get(base, key) {
      if (key in base) return base[key]
      const value = current()[key]
      return typeof value === 'function' ? value.bind(target) : value
    },
  },
)

/** 테스트: 지금 이 대역의 상태 구독자 수 (Pinia 저장소의 세션 구독이 쌓이지 않는지 확인한다) */
export function listenerCount() {
  return listeners.size
}

/** apiClient(src/api/client.js)가 가져가지만 SSR 렌더링에서는 호출되지 않는다 */
export function authInterceptors(instance) {
  instance.interceptors.request.use(() => Promise.reject(new Error('testAppSession: 렌더링 테스트에서는 API를 호출하지 않는다')))
}
