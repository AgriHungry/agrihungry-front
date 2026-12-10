import { onBeforeUnmount, onMounted, ref } from 'vue'

/** 고정 헤더가 본문 위에 겹치기 시작하는 만큼 내려갔는지 (SCRUM-120). 서버 렌더링과 window가 없는 환경에서는 항상 false다. */
const THRESHOLD = 8

export function useScrolled() {
  const scrolled = ref(false)
  const sync = () => (scrolled.value = globalThis.window.scrollY > THRESHOLD)
  onMounted(() => {
    if (!globalThis.window?.addEventListener) return
    sync()
    globalThis.window.addEventListener('scroll', sync, { passive: true })
  })
  onBeforeUnmount(() => globalThis.window?.removeEventListener?.('scroll', sync))
  return scrolled
}
