import { nextTick, onBeforeUnmount, onMounted } from 'vue'

/**
 * 부모가 v-if로 열고 닫는 모달 <dialog>의 공통 동작 (품목 선택 시트·내 글 관리 시트·삭제 확인 창).
 * 열 때 showModal(뒤 화면은 조작 불가) + 뒤 스크롤 잠금 + 첫 초점, 닫힐 때 원래대로 돌린다.
 * Tab은 대화상자 안의 처음과 끝을 잇는다. Esc·"닫기"·바깥 누름은 각 템플릿이 onClose로 연결한다.
 * 닫힌 뒤 연 버튼으로 초점을 돌려놓는 일은 부모가 한다.
 *
 * @param {{
 *   dialog: import('vue').Ref,
 *   initialFocus: () => any,
 *   edges: () => [any, any],
 *   onClose?: () => void,
 *   closeOnWide?: boolean,
 * }} options closeOnWide: 767px 이하 전용 시트는 768px 이상으로 넓어지면(회전·창 크기 변경) 닫는다.
 */
export function useModalDialog({ dialog, initialFocus, edges, onClose, closeOnWide = false }) {
  let wide = null
  const onWide = (event) => event.matches && onClose?.()
  let overflowBefore = ''

  onMounted(async () => {
    const root = document.documentElement
    overflowBefore = root.style.overflow
    root.style.overflow = 'hidden'
    if (closeOnWide) {
      wide = globalThis.matchMedia?.('(min-width: 768px)') ?? null
      wide?.addEventListener('change', onWide)
    }
    dialog.value.showModal()
    await nextTick()
    initialFocus()?.focus()
  })
  onBeforeUnmount(() => {
    wide?.removeEventListener('change', onWide)
    document.documentElement.style.overflow = overflowBefore
    // DOM에서 빠지기 전에 닫아야 뒤 화면의 inert가 풀리고 연 버튼에 초점을 줄 수 있다.
    dialog.value?.close()
  })

  /** Tab이 대화상자 밖(주소창 포함)으로 나가지 않게 처음과 끝을 잇는다. */
  function onTab(event) {
    const [first, last] = edges()
    const [edge, next] = event.shiftKey ? [first, last] : [last, first]
    if (event.target !== edge && event.target !== dialog.value) return
    event.preventDefault()
    next?.focus()
  }

  return { onTab }
}
