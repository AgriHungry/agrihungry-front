import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { authSession } from '@/auth/appSession'
import { isLoginUnconfirmed } from '@/auth/session'

/**
 * 로그인 상태 저장소 (SCRUM-90). `authSession`(src/auth/session.js)을 **감싸고 비추기만** 한다.
 * 탭 간 공유(BroadcastChannel)·Web Locks·재발급 장벽·비밀번호 변경·탈퇴 로직은 세션 모듈이 그대로 가진다.
 *
 * 상태: status·busy·notice뿐이다(화면이 쓰는 값). access token·refresh 관련 값·비밀번호·만료 시각(expiresAt)은 담지 않는다.
 * 이 저장소의 상태는 개발 도구에 보이고 직렬화될 수 있으므로, 토큰은 세션 모듈의 메모리에만 둔다.
 *
 * 이 setup은 세션을 구독하는 부수 효과가 있다. 저장소 정의 파일은 HMR 경계가 아니다(acceptHMRUpdate를 쓰지 않는다):
 * 바뀌면 페이지가 다시 로드되어 구독이 쌓이지 않는다. 저장소가 해제($dispose)되면 구독도 해제된다.
 */
export const useAuthStore = defineStore('auth', () => {
  const initial = authSession.getState()
  const status = ref(initial.status) // 'initializing' | 'anonymous' | 'authenticated'
  const busy = ref(initial.busy) // null | 'refreshing' | 'logging-out' | 'logging-in' | 'changing-password' | 'withdrawing'
  const notice = shallowRef(initial.notice)

  // 세 값을 한 번에 바꾸는 한 덩어리. 파생 값(아래 computed)은 이것에서 계산한다: status·busy·notice를 하나씩 쓰는 동안
  // 동기 감시자(connectStores의 flush: 'sync' watch)가 세션이 낸 적 없는 중간 조합을 보는 일이 없다.
  // (Pinia의 $patch도 키를 하나씩 쓰므로 동기 감시자에게는 같은 문제다 — 그래서 $patch가 아니라 이 방식을 쓴다.)
  const snapshot = shallowRef({ status: initial.status, busy: initial.busy, notice: initial.notice })

  function mirror(next) {
    // 세션이 바꾼 값만 반영한다 (같은 값이면 의존하는 화면이 다시 계산되지 않는다).
    const s = snapshot.value
    if (s.status !== next.status || s.busy !== next.busy || s.notice !== next.notice) {
      snapshot.value = { status: next.status, busy: next.busy, notice: next.notice }
    }
    if (status.value !== next.status) status.value = next.status
    if (busy.value !== next.busy) busy.value = next.busy
    if (notice.value !== next.notice) notice.value = next.notice
  }
  const unsubscribe = authSession.subscribe(mirror)
  // 저장소를 만들기 전에 이미 바뀌었을 수 있다.
  mirror(authSession.getState())
  onScopeDispose(unsubscribe)

  const isAuthenticated = computed(() => snapshot.value.status === 'authenticated')
  const isInitializing = computed(() => snapshot.value.status === 'initializing')
  const isAnonymous = computed(() => snapshot.value.status === 'anonymous')
  const isBusy = computed(() => snapshot.value.busy !== null)
  /** 토큰이 없는 탭의 재발급이 일시 장애로 끝나 로그인 여부를 확인하지 못한 상태 */
  const loginUnconfirmed = computed(() => isLoginUnconfirmed({ status: snapshot.value.status, notice: snapshot.value.notice }))
  /**
   * 계정 데이터(내 정보·알림)를 보여 줄 수 있는 세션인지. 로그인 요청이 진행 중이면(다른 계정으로 바뀌는 중일 수 있어) 아니다.
   * 알림 저장소가 쓰는 규칙과 같다.
   */
  const hasAccountSession = computed(() => snapshot.value.status === 'authenticated' && snapshot.value.busy !== 'logging-in')

  return {
    status,
    busy,
    notice,
    isAuthenticated,
    isInitializing,
    isAnonymous,
    isBusy,
    loginUnconfirmed,
    hasAccountSession,
    // 아래 동작은 세션 모듈에 그대로 위임한다 (반환값·실패 방식 동일).
    login: (credentials) => authSession.login(credentials),
    logout: () => authSession.logout(),
    refresh: () => authSession.refresh(),
    changePassword: (payload) => authSession.changePassword(payload),
    dismissNotice: () => authSession.dismissNotice(),
    /** 이 브라우저에서 로그인한 적이 있는지. 알 수 없으면 true */
    hasLoginTrace: () => authSession.hasLoginTrace?.() ?? true,
    clearLocalSession: () => authSession.clearLocalSession(),
    isExternalLoginPending: () => authSession.isExternalLoginPending(),
    /** 비동기 결과를 처리하는 중에 지금 세션 상태를 직접 확인한다 (화면 갱신을 기다리지 않는 값) */
    currentState: () => authSession.getState(),
  }
})
