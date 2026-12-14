import { computed, effectScope, readonly, ref, shallowRef } from 'vue'
import { isAbortError, isApiError } from '../../api/ApiError.js'
import { describeApiError } from '../../api/errorPresentation.js'
import { useCursorList } from '../../composables/useCursorList.js'

/**
 * N-2 폴링 기본 간격(ms). 35 API v2 §6의 "연속 3회 실패 후 60초 간격 폴링"은 W37 검증값(가안)이며 확정값이 아니다.
 * SSE(N-5) 연동 전·연결 장애 시 같은 N-2를 주기적으로 부르는 대체 경로로만 쓴다. W37 합의에 따라 바꾼다.
 */
export const UNREAD_POLL_INTERVAL_MS = 60_000

/**
 * 사용자 알림 상태 (E1 종 아이콘·알림 목록, N-1~N-4). 브라우저 탭마다 하나.
 *
 * 계정 경계
 * - 로그인 세션이 바뀌는 순간(로그아웃·세션 종료·다른 탭 로그인으로 교체·로그인 시작)마다 세션 순번을 올리고
 *   목록·미읽음 수·읽음 표시·오류를 모두 비운다. 진행 중인 요청은 취소하고, 늦게 도착한 응답은 순번이 달라 버린다.
 *   (같은 탭에서 A → B로 바뀌어도 A의 응답이 B 화면에 되살아나지 않는다.)
 * - 로그인 상태가 아니면 API를 호출하지 않는다.
 *
 * 동시성
 * - 미읽음 수(N-2): 마지막으로 시작한 요청의 응답만 반영한다(이전 요청은 취소).
 * - 단건 읽음(N-3): 같은 알림의 중복 클릭은 진행 중인 요청을 공유한다.
 * - 전체 읽음(N-4): 진행 중이면 같은 요청을 공유한다. N-4는 "처리 시점까지의 미읽음" 가안이고 204에는 처리 범위를 알려 주는 값이 없다.
 *   BE는 알림을 원천 쓰기 트랜잭션 안에서 저장하므로(createdAt은 커밋 전 시각) createdAt이 더 이른 알림이 전체 읽음 처리 뒤에
 *   커밋될 수 있고, createdAt은 마이크로초 단위라 ms로 비교할 수도 없다. 그래서 시각·ID로 처리 범위를 추정하지 않는다.
 *   - 요청을 보내기 전에 서버에서 받아 화면에 있던 항목만 읽음으로 확정한다.
 *     가정: 이미 응답으로 받은(=커밋된) 알림의 createdAt은 그 뒤에 시작한 N-4의 처리 시각 이하다(BE 서버 시계가 서로 어긋나지 않음).
 *   - 그 밖의 항목은 204 뒤 첫 페이지를 다시 받아(진행 중이던 목록 요청은 취소·폐기) 서버 값을 그대로 쓰고, N-2도 다시 조회한다.
 *     서버가 미읽음으로 돌려준 새 항목은 미읽음으로 남는다.
 * - 읽음은 되돌리지 않는다(명세에 읽지 않음 되돌리기 없음). 단건 읽음 성공·전체 읽음으로 확정한 항목은 늦게 도착한
 *   목록 응답이 "읽지 않음"으로 보내도 읽음으로 덮어쓴다.
 * - 읽음 처리 뒤에는 N-2를 다시 조회한다(명세 §6).
 *
 * 실시간 신호 (N-5 SSE, SCRUM-74. createStream이 있을 때만)
 * - 로그인 상태가 되면 연결하고, 세션 경계(reset)·dispose에서 연결과 재연결 타이머를 정리한다.
 * - 신호는 "다시 조회하라"는 뜻뿐이다: N-2를 다시 부르고, 알림 화면의 목록이 첫 페이지뿐이면 N-1 첫 페이지도 다시 받는다.
 *   '더 보기'로 더 받았거나 받는 중인 목록은 접히지 않게 두며 화면에 다시 들어오면 새로 받는다.
 * - 연결돼 있는 동안 폴링을 끄고 끊기면 다시 켠다. 연결 중에 N-2가 실패하면 신호가 다시 오지 않을 수 있어 성공할 때까지는 폴링 주기로 다시 부른다.
 * - 인증 실패로 멈춘 스트림은 access token이 새로 바뀐 때(state.expiresAt 변경)에만 다시 시작한다.
 *
 * 미읽음 수 폴링 (SSE를 쓰지 않거나 연결되지 않은 동안의 대체)
 * - 로그인 상태(active)에서만 N-2를 주기적으로 다시 부른다. setInterval이 아니라 매 N-2 시작·완료 때 타이머 하나를 다시 건다.
 *   그래서 읽음 직후 등 다른 경로로 N-2를 부르면 다음 폴링이 그만큼 뒤로 밀린다.
 * - 타이머가 울렸을 때 N-2가 아직 진행 중이면 새 요청을 보내지 않고(중첩·취소 없음) 다음 주기로 넘긴다.
 * - 실패해도 같은 간격으로 계속 시도한다(백오프·전환 수치는 W37 미확정). 세션 종료 오류는 인증 계층이 세션을 끝내고,
 *   그 세션 경계(reset)에서 타이머를 지운다. 계정 교체·dispose도 같다.
 * - 폴링은 목록·읽음 표시·안내 문구를 건드리지 않는다(N-2만 호출).
 * - 탭마다 store가 하나라서 로그인된 탭 수만큼 요청이 생긴다. docs/notification-unread-polling.md 참고.
 * - setUnreadPolling(false)로 멈추고 true로 다시 켠다. SSE 연결 성공 시 끄고 끊기면 켠다. 이미 켜져 있으면 예약을 미루지 않는다.
 *
 * @param {{ api: ReturnType<typeof import('./notificationApi.js').createNotificationApi>,
 *   session: { getState: () => { status: string, busy: string|null }, subscribe: (fn: Function) => Function },
 *   pageSize?: number,
 *   unreadPollMs?: number | null,
 *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout },
 *   createStream?: ((handlers: { onSignal: () => void, onConnectionChange: (connected: boolean) => void, onHalt: () => void }) =>
 *     { start: () => void, stop: () => void }) | null }} options
 *   unreadPollMs: 0·null이면 폴링하지 않는다. timers는 테스트용 주입.
 *   createStream: notificationStream.js의 연결 관리자를 만든다. 없으면 폴링만 한다.
 */
export function createNotificationStore({
  api,
  session,
  pageSize = 20,
  unreadPollMs = UNREAD_POLL_INTERVAL_MS,
  timers = globalThis,
  createStream = null,
}) {
  const active = ref(false)
  let sessionSeq = 0
  let sessionController = new AbortController()

  const unread = shallowRef({ status: 'idle', count: null, error: null })
  let unreadSeq = 0
  let unreadController = null
  let unreadInflight = false
  let pollTimer = null
  let pollingEnabled = true
  const pollMs = Number.isFinite(unreadPollMs) && unreadPollMs > 0 ? unreadPollMs : 0
  /** 인증 실패로 스트림이 멈췄을 때의 state.expiresAt. 멈추지 않았으면 undefined */
  let streamHaltedAt

  const list = shallowRef(null)
  let listScope = null
  let listWanted = false

  /** 서버에서 읽음으로 확정된 알림 ID(단건 읽음 성공, 전체 읽음 요청 전에 받아 둔 항목) */
  const readIds = shallowRef(new Set())
  const pendingReads = new Map()
  const pendingIds = shallowRef(new Set())
  /** notificationId → { kind: 'gone' | 'error', title, message } */
  const itemErrors = shallowRef(new Map())
  const readAllState = shallowRef({ status: 'idle', error: null })
  let readAllInflight = null
  /** 스크린리더·화면 공통 안내 (role=status) */
  const feedback = ref('')

  function sessionSignal(extra) {
    if (!extra) return sessionController.signal
    return typeof AbortSignal.any === 'function' ? AbortSignal.any([sessionController.signal, extra]) : extra
  }

  function isCurrent(seq) {
    return active.value && seq === sessionSeq
  }

  function disposeList() {
    listScope?.stop() // useCursorList가 진행 중 요청을 취소하고 이후 응답을 버린다
    listScope = null
    list.value = null
  }

  function createList() {
    disposeList()
    const scope = effectScope(true)
    const signal = sessionController.signal
    list.value = scope.run(() =>
      useCursorList(
        ({ cursor, size, signal: listSignal }) =>
          api.list({ cursor, size, signal: typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, listSignal]) : listSignal }),
        { size: pageSize, getKey: (item) => item.notificationId },
      ),
    )
    listScope = scope
  }

  function clearPoll() {
    if (pollTimer !== null) timers.clearTimeout(pollTimer)
    pollTimer = null
  }

  /** 폴링이 켜져 있거나, 꺼져 있어도(SSE 연결 중) 마지막 N-2가 실패해 값을 다시 받아야 하는지 */
  function pollWanted() {
    return active.value && (pollingEnabled || unread.value.status === 'error')
  }

  /** 다음 폴링을 지금부터 한 주기 뒤로 다시 건다(타이머는 항상 하나). */
  function schedulePoll() {
    clearPoll()
    if (!pollWanted() || !pollMs) return
    pollTimer = timers.setTimeout(onPollTick, pollMs)
  }

  function onPollTick() {
    pollTimer = null
    if (!pollWanted()) return
    // 이전 N-2가 아직 응답하지 않았으면 겹쳐 보내거나 취소하지 않고 다음 주기로 넘긴다.
    if (unreadInflight) schedulePoll()
    else refreshUnread()
  }

  /** 세션 경계: 모든 상태를 비우고 진행 중 요청을 취소한다. */
  function reset() {
    // 연결을 먼저 끊는다. 연결돼 있었다면 여기서 폴링 설정이 켜짐으로 돌아온 뒤 아래에서 타이머가 지워진다.
    stream?.stop()
    streamHaltedAt = undefined
    sessionSeq += 1
    sessionController.abort()
    sessionController = new AbortController()
    unreadSeq += 1
    unreadController?.abort()
    unreadController = null
    unreadInflight = false
    clearPoll()
    disposeList()
    unread.value = { status: 'idle', count: null, error: null }
    readIds.value = new Set()
    pendingReads.clear()
    pendingIds.value = new Set()
    itemErrors.value = new Map()
    readAllState.value = { status: 'idle', error: null }
    readAllInflight = null
    feedback.value = ''
  }

  function onSessionState(state) {
    const nowActive = state.status === 'authenticated' && state.busy !== 'logging-in'
    if (nowActive === active.value) {
      if (nowActive && streamHaltedAt !== undefined && state.expiresAt !== streamHaltedAt) {
        streamHaltedAt = undefined
        stream.start()
      }
      return
    }
    reset()
    active.value = nowActive
    if (nowActive) {
      refreshUnread()
      if (listWanted) createList()
      stream?.start()
    }
  }

  /** N-5 신호: 값은 신호가 아니라 N-2·N-1 응답에서만 가져온다. */
  function onStreamSignal() {
    if (!active.value) return
    refreshUnread()
    const current = list.value
    if (current && current.loadedPages.value <= 1 && current.moreStatus.value !== 'loading') current.refresh()
  }

  function setUnreadPolling(enabled) {
    const next = Boolean(enabled)
    const changed = next !== pollingEnabled
    pollingEnabled = next
    if (!pollWanted()) clearPoll()
    else if (!unreadInflight && (changed || pollTimer === null)) schedulePoll()
  }

  /** N-2. 로그인 상태에서만 호출한다. */
  function refreshUnread() {
    if (!active.value) return Promise.resolve()
    const seq = sessionSeq
    const mySeq = ++unreadSeq
    unreadController?.abort()
    const controller = new AbortController()
    unreadController = controller
    unreadInflight = true
    if (unread.value.count === null) unread.value = { status: 'loading', count: null, error: null }
    schedulePoll()
    const settled = (next) => {
      unreadInflight = false
      if (next) unread.value = next
      schedulePoll()
    }
    return api.unreadCount({ signal: sessionSignal(controller.signal) }).then(
      (count) => {
        if (!isCurrent(seq) || mySeq !== unreadSeq) return
        settled({ status: 'ready', count, error: null })
      },
      (error) => {
        if (!isCurrent(seq) || mySeq !== unreadSeq) return
        if (isAbortError(error)) return settled()
        // 일시 오류에서는 마지막으로 확인한 수를 유지하고 오류만 기록한다. 폴링은 같은 간격으로 계속한다.
        settled({ status: 'error', count: unread.value.count, error })
      },
    )
  }

  /** 알림 화면 진입: 첫 페이지부터 새로 불러온다(로그인 상태에서만). */
  function openList() {
    listWanted = true
    if (active.value) {
      createList()
      refreshUnread()
    }
  }

  /** 알림 화면 이탈: 목록을 버린다(미읽음 수는 유지). */
  function closeList() {
    listWanted = false
    disposeList()
  }

  function isReadLocally(item) {
    return item.read || readIds.value.has(item.notificationId)
  }

  const items = computed(() => {
    const raw = list.value?.items.value ?? []
    return raw.map((item) => {
      const read = isReadLocally(item)
      return read === item.read ? item : { ...item, read }
    })
  })

  function setItemError(id, value) {
    const next = new Map(itemErrors.value)
    if (value) next.set(id, value)
    else next.delete(id)
    itemErrors.value = next
  }

  function setPending(id, on) {
    const next = new Set(pendingIds.value)
    if (on) next.add(id)
    else next.delete(id)
    pendingIds.value = next
  }

  /**
   * N-3 단건 읽음. 이미 읽었거나 대상이 없으면 요청하지 않는다. 같은 알림 중복 호출은 진행 중 요청을 공유한다.
   * @returns {Promise<{ ok: boolean, reason?: string }>}
   */
  function markRead(item) {
    const id = item?.notificationId
    if (!active.value || !Number.isSafeInteger(id)) return Promise.resolve({ ok: false, reason: 'inactive' })
    if (pendingReads.has(id)) return pendingReads.get(id)
    if (itemErrors.value.get(id)?.kind === 'gone') return Promise.resolve({ ok: false, reason: 'gone' })
    if (isReadLocally(item)) return Promise.resolve({ ok: true, reason: 'already-read' })
    const seq = sessionSeq
    setItemError(id, null)
    setPending(id, true)
    const run = api
      .markRead(id, { signal: sessionController.signal })
      .then(
        () => {
          if (!isCurrent(seq)) return { ok: false, reason: 'stale' }
          readIds.value = new Set(readIds.value).add(id)
          refreshUnread()
          return { ok: true }
        },
        (error) => {
          if (!isCurrent(seq) || isAbortError(error)) return { ok: false, reason: 'stale' }
          if (isApiError(error) && error.status === 404) {
            // 없는·타인 알림은 같은 404(NOTIFICATION_NOT_FOUND). 목록에서 지우지 않고 안내만 한다.
            setItemError(id, { kind: 'gone', title: '알림을 찾을 수 없습니다', message: '이미 삭제되었거나 확인할 수 없는 알림이에요.' })
            refreshUnread()
            return { ok: false, reason: 'gone' }
          }
          const info = describeApiError(error)
          setItemError(id, { kind: 'error', title: info.title, message: `읽음 처리에 실패했습니다. ${info.message}` })
          feedback.value = `읽음 처리에 실패했습니다. ${info.message}`
          return { ok: false, reason: info.kind }
        },
      )
      .finally(() => {
        if (seq === sessionSeq) {
          pendingReads.delete(id)
          setPending(id, false)
        }
      })
    pendingReads.set(id, run)
    return run
  }

  /**
   * 전체 읽음 뒤 서버 기준으로 목록을 다시 맞춘다. 보이는 항목은 유지한 채 첫 페이지를 다시 받고,
   * 그 전에 보낸 목록 요청(첫 페이지·다음 페이지)의 응답은 버린다. 실패하면 기존 목록을 두고 안내만 한다.
   */
  function refreshListAfterReadAll(seq, covered) {
    const current = list.value
    if (!current) return
    // "더 보기"로 펼친 목록은 첫 페이지로 줄이지 않는다. 다만 요청 뒤에 도착한 줄이 있으면 서버에 다시 물어 확정한다.
    if (current.loadedPages.value > 1 && current.items.value.every((item) => covered.has(item.notificationId))) return
    current.refresh().then((result) => {
      if (result === 'error' && isCurrent(seq) && list.value === current) {
        feedback.value = '모든 알림을 읽음으로 표시했습니다. 목록을 새로 고치지 못했어요. 잠시 후 다시 열어 주세요.'
      }
    })
  }

  /** N-4 전체 읽음. 진행 중이면 같은 요청을 공유한다. */
  function markAllRead() {
    if (!active.value) return Promise.resolve({ ok: false, reason: 'inactive' })
    if (readAllInflight) return readAllInflight
    const seq = sessionSeq
    // 요청을 보내기 전에 이미 받은 항목만 처리 범위로 확정한다(시각 비교 없음). 요청 뒤 도착하는 목록 응답은 포함하지 않는다.
    const covered = (list.value?.items.value ?? []).map((item) => item.notificationId)
    readAllState.value = { status: 'pending', error: null }
    feedback.value = ''
    const run = api
      .readAll({ signal: sessionController.signal })
      .then(
        () => {
          if (!isCurrent(seq)) return { ok: false, reason: 'stale' }
          if (covered.length) {
            const next = new Set(readIds.value)
            for (const id of covered) next.add(id)
            readIds.value = next
          }
          // 확정한 항목의 이전 단건 읽음 실패 안내는 더 이상 맞지 않으므로 지운다(없는 알림 안내는 유지).
          const coveredSet = new Set(covered)
          itemErrors.value = new Map([...itemErrors.value].filter(([id, value]) => value.kind === 'gone' || !coveredSet.has(id)))
          readAllState.value = { status: 'idle', error: null }
          feedback.value = '모든 알림을 읽음으로 표시했습니다.'
          refreshUnread()
          refreshListAfterReadAll(seq, coveredSet)
          return { ok: true }
        },
        (error) => {
          if (!isCurrent(seq) || isAbortError(error)) return { ok: false, reason: 'stale' }
          const info = describeApiError(error)
          readAllState.value = { status: 'error', error }
          feedback.value = `모두 읽음 처리에 실패했습니다. ${info.message}`
          return { ok: false, reason: info.kind }
        },
      )
      .finally(() => {
        if (seq === sessionSeq) readAllInflight = null
      })
    readAllInflight = run
    return run
  }

  const stream =
    createStream?.({
      onSignal: onStreamSignal,
      onConnectionChange: (connected) => setUnreadPolling(!connected),
      onHalt: () => {
        streamHaltedAt = session.getState().expiresAt
      },
    }) ?? null

  const unsubscribe = session.subscribe(onSessionState)
  onSessionState(session.getState())

  return {
    active: readonly(active),
    unread: readonly(unread),
    /** 목록 첫 페이지 상태: idle | loading | success | empty | error (useCursorList와 같음) */
    listStatus: computed(() => list.value?.status.value ?? 'idle'),
    moreStatus: computed(() => list.value?.moreStatus.value ?? 'idle'),
    listError: computed(() => list.value?.error.value ?? null),
    hasMore: computed(() => Boolean(list.value && list.value.loadedPages.value > 0 && list.value.nextCursor.value !== null)),
    loadMore: () => list.value?.loadMore() ?? Promise.resolve(),
    retryList: () => list.value?.retry() ?? Promise.resolve(),
    items,
    pendingIds: readonly(pendingIds),
    itemErrors: readonly(itemErrors),
    readAllState: readonly(readAllState),
    feedback: readonly(feedback),
    hasUnreadLoaded: computed(() => items.value.some((item) => !item.read)),
    refreshUnread,
    /** N-2 폴링 켜기/끄기(기본 켬). 켤 때는 즉시 요청하지 않고 한 주기 뒤부터 시작한다. */
    setUnreadPolling,
    openList,
    closeList,
    markRead,
    markAllRead,
    isPending: (id) => pendingIds.value.has(id),
    dispose() {
      unsubscribe?.()
      stream?.stop()
      reset()
      active.value = false
      pollingEnabled = false
    },
  }
}
