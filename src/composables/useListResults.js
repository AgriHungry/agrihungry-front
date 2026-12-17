import { computed, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { pageNavigation } from '@/api/pagination'
import { usePageList } from '@/composables/usePageList'
import { POST_LIST_SIZE } from '@/features/posts/postContract'
import { hasContent, isWaiting, useHeldView } from '@/features/ui/heldView'
import { readList, writeList } from '@/features/ui/listCache'

/**
 * 게시판·검색의 글 목록 (P-1). 첫 조회만 불러오는 중이고, 그 뒤로는 응답이 올 때까지 이전 목록을 둔다(heldView).
 * 뒤로·앞으로 가기로 돌아오면 보관한 목록을 바로 그려 보던 자리가 남는다(listCache). 그 뒤 다시 요청해 바꾼다.
 *
 * @param {{ scope: string, source: import('vue').ShallowRef, filters: import('vue').ComputedRef }} options
 *   source는 loadPostSource() 결과(준비 전에는 null)
 */
export function useListResults({ scope, source, filters }) {
  const router = useRouter()
  const keyOf = (value) => `${scope}|${JSON.stringify(value)}`
  /** 이력에 앞 화면이 있으면 뒤로 가기로 온 것이다. 새로 들어온 이동에는 없다. */
  const returning = () => Boolean(router.options.history.state?.forward)
  const cached = returning() ? readList(keyOf(filters.value)) : null

  // shallowRef: 요청한 필터 객체를 그대로 두어야 아래의 "같은 요청인지" 비교가 맞는다
  const requested = shallowRef(filters.value)
  const pager = usePageList(
    ({ page, size, signal }) => source.value.api.list({ filters: { ...requested.value, page }, size, signal }),
    { size: POST_LIST_SIZE, immediate: false },
  )
  const { view, held, refreshing } = useHeldView(
    () => ({ status: pager.status.value, data: pager.data.value, error: pager.error.value, filters: requested.value }),
    {
      pending: (next) => isWaiting(next.status),
      drawable: (shown) => hasContent(shown.status),
    },
    cached,
  )

  async function load() {
    if (!source.value) return
    const next = filters.value
    const key = keyOf(next)
    const stored = returning() ? readList(key) : null
    if (stored) view.value = stored
    requested.value = next
    await pager.goTo(next.page)
    // 그 사이 다른 조건을 요청했으면 그 요청이 보관한다
    if (requested.value === next && hasContent(pager.status.value)) {
      writeList(key, { status: pager.status.value, data: pager.data.value, error: null, filters: next })
    }
  }

  const nav = computed(() =>
    pageNavigation({ page: view.value.filters.page, totalPages: view.value.data?.totalPages ?? 0 }),
  )

  return { view, held, refreshing, nav, load, retry: load }
}
