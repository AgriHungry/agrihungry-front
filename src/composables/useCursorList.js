import { computed, getCurrentScope, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { isAbortError } from '../api/ApiError.js'
import { normalizeCursorResponse } from '../api/pagination.js'

/**
 * 커서 목록 (알림 N-1, 팔로워 M-11, 팔로잉 M-10 가안 등에서 공통 사용).
 *
 * - 첫 요청은 cursor를 보내지 않는다.
 * - 다음 요청은 직전 응답의 nextCursor를 해석·가공하지 않고 그대로 보낸다.
 * - nextCursor가 null이면 더 이상 요청하지 않는다 (hasMore=false).
 * - 진행 중인 요청이 있으면 추가 호출은 같은 요청을 공유한다 (빠른 중복 조작 방지).
 * - 실패한 페이지는 기존 항목과 커서를 유지하고, retry는 같은 커서로 다시 요청한다.
 * - reload/scope 종료 시 진행 중 요청을 취소하고 그 응답은 버린다 (다른 목록에 섞이지 않음).
 * - getKey가 있으면 이미 받은 항목과 같은 키는 다시 추가하지 않는다.
 * - refresh는 보이는 항목을 유지한 채 첫 페이지를 다시 받아 통째로 바꾼다(진행 중 요청은 취소·무시).
 *   실패하면 기존 항목·커서·상태를 그대로 두고 'error'로 끝난다.
 * - remove는 목록에서 빠진 항목(예: 팔로우 해제)을 다시 받지 않고 지운다. 커서와 받은 페이지는 그대로다.
 *   보이는 항목이 없어지면 다음 페이지를 받고, 다음 페이지도 없으면 'empty'가 된다.
 *
 * @param {(params: { cursor?: string, size: number, signal: AbortSignal }) => Promise<unknown>} fetchPage
 * @param {{ size?: number, getKey?: (item: any) => unknown, immediate?: boolean }} [options]
 */
export function useCursorList(fetchPage, options = {}) {
  const { size = 20, getKey, immediate = true } = options

  const items = shallowRef([])
  const nextCursor = ref(null)
  const loadedPages = ref(0)
  const status = ref('idle') // 첫 페이지: idle | loading | success | empty | error
  const moreStatus = ref('idle') // 다음 페이지: idle | loading | error
  const error = shallowRef(null)

  let generation = 0
  let controller = null
  let pending = null

  const hasMore = computed(() => loadedPages.value === 0 || nextCursor.value !== null)
  const loading = computed(() => status.value === 'loading' || moreStatus.value === 'loading')

  /** @returns {Promise<'applied' | 'stale' | 'error'>} */
  function request(isFirst, { keepOnError = false } = {}) {
    const gen = generation
    controller = new AbortController()
    const params = { size, signal: controller.signal }
    if (!isFirst) params.cursor = nextCursor.value // 그대로 전달

    // fetchPage가 동기적으로 throw해도 거부된 Promise로 바꿔, pending이 설치된 뒤 비동기로 정리되게 한다.
    let response
    try {
      response = Promise.resolve(fetchPage(params))
    } catch (err) {
      response = Promise.reject(err)
    }

    const run = (async () => {
      try {
        const result = normalizeCursorResponse(await response)
        if (gen !== generation) return 'stale'
        // 첫 페이지는 목록을 통째로 바꾸므로 기존 항목과 비교하지 않는다(refresh 때 기존 항목이 남아 있어도).
        const seen = getKey && !isFirst ? new Set(items.value.map(getKey)) : null
        const added = seen ? result.content.filter((item) => !seen.has(getKey(item))) : result.content
        items.value = isFirst ? added : [...items.value, ...added]
        nextCursor.value = result.nextCursor
        loadedPages.value = isFirst ? 1 : loadedPages.value + 1
        error.value = null
        if (!isFirst) moreStatus.value = 'idle'
        // 다음 페이지는 remove로 비워진 목록이 끝까지 빈 경우에만 상태를 'empty'로 바꾼다.
        if (isFirst || (items.value.length === 0 && result.nextCursor === null)) {
          status.value = items.value.length === 0 ? 'empty' : 'success'
        }
        return 'applied'
      } catch (err) {
        if (gen !== generation || isAbortError(err)) return 'stale'
        if (keepOnError) return 'error' // refresh 실패: 보이던 목록을 그대로 둔다
        error.value = err
        if (isFirst) status.value = 'error'
        else moreStatus.value = 'error'
        return 'error'
      } finally {
        // await가 항상 한 번은 양보하므로 이 시점에는 pending = run 이 이미 설정돼 있다.
        if (pending === run) pending = null
      }
    })()
    pending = run
    return run
  }

  /** 목록을 비우고 첫 페이지부터 다시 불러온다. 진행 중인 요청은 취소·무시한다. */
  function reload() {
    generation += 1
    controller?.abort()
    pending = null
    items.value = []
    nextCursor.value = null
    loadedPages.value = 0
    error.value = null
    moreStatus.value = 'idle'
    status.value = 'loading'
    return request(true)
  }

  /**
   * 보이는 항목을 유지한 채 첫 페이지를 다시 받아 바꾼다. 진행 중인 요청(다음 페이지 포함)은 취소하고 그 응답은 버린다.
   * 아직 받은 페이지가 없으면 reload와 같다. 진행 중에는 loadMore가 이 요청을 공유한다.
   */
  function refresh() {
    if (loadedPages.value === 0) return reload()
    generation += 1
    controller?.abort()
    pending = null
    error.value = null
    moreStatus.value = 'idle'
    return request(true, { keepOnError: true })
  }

  /** 다음 페이지를 불러온다. 진행 중이면 그 요청을 공유하고, 마지막이면 요청하지 않는다. */
  function loadMore() {
    if (pending) return pending
    if (loadedPages.value === 0) return reload()
    if (nextCursor.value === null) return Promise.resolve()
    moreStatus.value = 'loading'
    error.value = null
    return request(false)
  }

  /** 조건에 맞는 항목을 지운다. */
  function remove(predicate) {
    const kept = items.value.filter((item) => !predicate(item))
    if (kept.length === items.value.length) return
    items.value = kept
    if (kept.length > 0) return
    if (nextCursor.value === null) status.value = 'empty'
    else loadMore()
  }

  /** 실패한 페이지를 같은 조건으로 다시 요청한다. */
  function retry() {
    return loadedPages.value === 0 ? reload() : loadMore()
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      generation += 1
      controller?.abort()
      pending = null
      // 진행 중이던 요청은 버렸으므로 로딩 상태로 남기지 않는다.
      if (status.value === 'loading') status.value = 'idle'
      if (moreStatus.value === 'loading') moreStatus.value = 'idle'
    })
  }
  if (immediate) reload()

  return {
    items: readonly(items),
    nextCursor: readonly(nextCursor),
    loadedPages: readonly(loadedPages),
    status: readonly(status),
    moreStatus: readonly(moreStatus),
    error: readonly(error),
    hasMore,
    loading,
    reload,
    refresh,
    loadMore,
    remove,
    retry,
  }
}
