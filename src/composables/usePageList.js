import { computed, getCurrentScope, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { isAbortError } from '../api/ApiError.js'
import { normalizePageResponse, pageNavigation, toPageNumber } from '../api/pagination.js'

/**
 * 페이지 번호 목록 (게시글 P-1, 댓글 R-1 등).
 *
 * - page는 1부터. 처음/이전/다음/마지막 이동을 제공한다.
 * - 범위를 벗어난 유효 페이지는 status 'empty'와 함께 이동 버튼으로 복귀할 수 있다.
 * - 빠른 연속 이동은 마지막 요청만 반영한다 (이전 요청은 AbortSignal로 취소 + 응답 무시).
 *
 * @param {(params: { page: number, size: number, signal: AbortSignal }) => Promise<unknown>} fetchPage
 * @param {{ size?: number, initialPage?: number, immediate?: boolean }} [options]
 */
export function usePageList(fetchPage, options = {}) {
  const { size = 20, initialPage = 1, immediate = true } = options

  const page = ref(toPageNumber(initialPage) ?? 1)
  const data = shallowRef(null)
  const status = ref('idle') // idle | loading | success | empty | error
  const error = shallowRef(null)
  let requestId = 0
  let controller = null

  async function goTo(target) {
    const nextPage = toPageNumber(target)
    if (nextPage === null) return
    const current = ++requestId
    controller?.abort()
    controller = new AbortController()
    page.value = nextPage
    status.value = 'loading'
    error.value = null
    try {
      const result = normalizePageResponse(await fetchPage({ page: nextPage, size, signal: controller.signal }))
      if (current !== requestId) return
      data.value = result
      status.value = result.content.length === 0 ? 'empty' : 'success'
    } catch (err) {
      if (current !== requestId || isAbortError(err)) return
      error.value = err
      status.value = 'error'
    }
  }

  const nav = computed(() =>
    pageNavigation({ page: page.value, totalPages: data.value?.totalPages ?? 0 }),
  )

  const first = () => goTo(1)
  const prev = () => (nav.value.canPrev ? goTo(nav.value.prevPage) : undefined)
  const next = () => (nav.value.canNext ? goTo(nav.value.nextPage) : undefined)
  const last = () => (nav.value.canLast ? goTo(nav.value.lastPage) : undefined)
  const retry = () => goTo(page.value)

  if (getCurrentScope()) onScopeDispose(() => controller?.abort())
  if (immediate) goTo(page.value)

  return {
    page: readonly(page),
    size,
    data: readonly(data),
    status: readonly(status),
    error: readonly(error),
    nav,
    goTo,
    first,
    prev,
    next,
    last,
    retry,
  }
}
