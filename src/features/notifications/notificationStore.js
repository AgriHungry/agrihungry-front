import { computed, effectScope, readonly, ref, shallowRef } from 'vue'
import { isAbortError, isApiError } from '../../api/ApiError.js'
import { describeApiError } from '../../api/errorPresentation.js'
import { useCursorList } from '../../composables/useCursorList.js'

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
 * - 읽음 처리 뒤에는 N-2를 다시 조회한다(명세 §6). SSE(N-5)는 W37 범위로 연결하지 않는다.
 *
 * @param {{ api: ReturnType<typeof import('./notificationApi.js').createNotificationApi>,
 *   session: { getState: () => { status: string, busy: string|null }, subscribe: (fn: Function) => Function },
 *   pageSize?: number }} options
 */
export function createNotificationStore({ api, session, pageSize = 20 }) {
  const active = ref(false)
  let sessionSeq = 0
  let sessionController = new AbortController()

  const unread = shallowRef({ status: 'idle', count: null, error: null })
  let unreadSeq = 0
  let unreadController = null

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

  /** 세션 경계: 모든 상태를 비우고 진행 중 요청을 취소한다. */
  function reset() {
    sessionSeq += 1
    sessionController.abort()
    sessionController = new AbortController()
    unreadSeq += 1
    unreadController?.abort()
    unreadController = null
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
    if (nowActive === active.value) return
    reset()
    active.value = nowActive
    if (nowActive) {
      refreshUnread()
      if (listWanted) createList()
    }
  }

  /** N-2. 로그인 상태에서만 호출한다. */
  function refreshUnread() {
    if (!active.value) return Promise.resolve()
    const seq = sessionSeq
    const mySeq = ++unreadSeq
    unreadController?.abort()
    const controller = new AbortController()
    unreadController = controller
    if (unread.value.count === null) unread.value = { status: 'loading', count: null, error: null }
    return api.unreadCount({ signal: sessionSignal(controller.signal) }).then(
      (count) => {
        if (!isCurrent(seq) || mySeq !== unreadSeq) return
        unread.value = { status: 'ready', count, error: null }
      },
      (error) => {
        if (!isCurrent(seq) || mySeq !== unreadSeq || isAbortError(error)) return
        // 일시 오류에서는 마지막으로 확인한 수를 유지하고 오류만 기록한다.
        unread.value = { status: 'error', count: unread.value.count, error }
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
  function refreshListAfterReadAll(seq) {
    const current = list.value
    if (!current) return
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
          refreshListAfterReadAll(seq)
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
    openList,
    closeList,
    markRead,
    markAllRead,
    isPending: (id) => pendingIds.value.has(id),
    dispose() {
      unsubscribe?.()
      reset()
      active.value = false
    },
  }
}
