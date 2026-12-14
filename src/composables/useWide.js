import { getCurrentScope, onScopeDispose, ref } from 'vue'

export const WIDE_QUERY = '(min-width: 768px)'

/** 768px 이상인지(query를 주면 그 조건). matchMedia가 없는 환경(서버 렌더링·테스트)에서는 false(모바일)다. */
export function useWide(query = WIDE_QUERY) {
  const media = globalThis.matchMedia?.(query) ?? null
  const wide = ref(media?.matches === true)
  const sync = (event) => (wide.value = event.matches === true)
  media?.addEventListener?.('change', sync)
  if (getCurrentScope()) onScopeDispose(() => media?.removeEventListener?.('change', sync))
  return wide
}
