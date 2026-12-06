import { leaveForLogin, loginLocation } from './routeGuard.js'

/**
 * 자기 요청의 결과를 화면이 직접 처리하는 화면(비밀번호 변경·탈퇴)의 결과 뒤 이동 (SCRUM-90).
 * 요청이 진행 중인 동안 가드는 세션 종료로 옮기지 않는다(registerPendingResult). 결과 처리가 끝나면 이 함수들이 한 번만 옮긴다:
 * 이력 항목을 로그인으로 바꾸고(push하지 않는다), 원래 주소는 redirect로 넘긴다. 화면(SFC)이 그대로 부르고 테스트가 같은 함수를 실행한다.
 */

/** 진행 중인 요청 수를 세는 표시. isPending을 registerPendingResult에 넣는다. */
export function createPendingTracker() {
  let count = 0
  return {
    isPending: () => count > 0,
    async track(work) {
      count += 1
      try {
        return await work()
      } finally {
        count -= 1
      }
    },
  }
}

/**
 * 비밀번호 변경 결과(describePasswordResult의 view)에 따른 이동.
 * - login · reauth-required(이 탭에서 비밀번호를 바꿈): redirect 없이 로그인으로. 새 비밀번호로 로그인한 뒤 홈으로 간다.
 * - login · uncertain(결과 불명): 원래 주소를 redirect로 붙여 로그인으로.
 * - session: 세션이 끝났으면(거절된 세션 등) 원래 주소를 붙여 로그인으로, 세션이 남았으면(결과 불명 등) 이동하지 않고 이 화면의 세션 안내만 보인다.
 * @returns {Promise<'login' | 'left' | 'stay'>}
 */
export async function navigateAfterPasswordResult(router, result, view, state) {
  if (view.kind === 'login') {
    const to = result.outcome === 'reauth-required' ? { name: 'login' } : loginLocation(router.currentRoute.value.fullPath)
    await router.replace(to).catch(() => {})
    return 'login'
  }
  if (view.kind === 'session') return (await leaveForLogin(router, state)) === null ? 'stay' : 'left'
  return 'stay'
}

/**
 * 탈퇴 요청을 감싼다. 탈퇴가 끝난 경우(completion이 홈으로 보낸다) 말고 세션이 끝난 결과(대기 중 401·세션 소실)는 결과 처리 뒤 로그인으로 옮긴다.
 * 기다리지 않는다: 화면이 결과(입력 비움)를 먼저 처리한다.
 * @param {{ completion: { withdraw: Function }, router: object, getState: () => object, tracker: ReturnType<typeof createPendingTracker> }} options
 */
export function createGuardedWithdraw({ completion, router, getState, tracker }) {
  return (input) =>
    tracker.track(async () => {
      const result = await completion.withdraw(input)
      if (result?.outcome !== 'withdrawn') leaveForLogin(router, getState())
      return result
    })
}
