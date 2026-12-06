import { watch } from 'vue'
import { useAuthStore } from './auth'
import { useNotificationStore } from './notification'
import { useUserStore } from './user'

const connected = new WeakMap()

/**
 * 저장소 사이의 연결을 맺는 단 한 곳 (SCRUM-90). main.js가 앱을 만든 직후 한 번 부른다.
 *
 * - auth의 hasAccountSession이 바뀌는 순간(로그아웃·만료·다른 탭의 종료·교체·로그인 시작·탈퇴) user 저장소를 **즉시**(flush: 'sync') 비운다.
 *   다음 화면 갱신을 기다리지 않으므로 이전 계정의 정보가 한 번도 그려지지 않는다.
 * - notification은 스스로 세션 경계를 따르므로(팩토리가 세션을 구독) 연결이 필요 없다. 앱 시작부터 N-2 폴링·SSE가 돌도록 여기서 만들어 둔다.
 * - 같은 pinia에 여러 번 불러도 연결은 하나다(두 번째 호출은 같은 해제 함수를 돌려준다). 해제하면 watch가 멈춘다.
 *
 * @param {import('pinia').Pinia} pinia
 * @param {{ auth?: ReturnType<typeof useAuthStore>, user?: ReturnType<typeof useUserStore>, notification?: ReturnType<typeof useNotificationStore> }} [stores] 테스트용 주입
 * @returns {() => void} 해제
 */
export function connectStores(pinia, stores = {}) {
  const existing = connected.get(pinia)
  if (existing) return existing
  const auth = stores.auth ?? useAuthStore(pinia)
  const user = stores.user ?? useUserStore(pinia)
  stores.notification ?? useNotificationStore(pinia)

  const stop = watch(
    () => auth.hasAccountSession,
    () => user.reset(),
    { flush: 'sync' },
  )
  const disconnect = () => {
    stop()
    if (connected.get(pinia) === disconnect) connected.delete(pinia)
  }
  connected.set(pinia, disconnect)
  return disconnect
}
