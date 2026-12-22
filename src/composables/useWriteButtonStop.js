import { onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'

/** 버튼 아래 끝과 쪽 이동 줄 위 끝 사이 */
export const WRITE_STOP_GAP = 8

/**
 * 게시판 글쓰기 버튼의 자리 높이를 정한다(게시판 위 끝 ~ 쪽 이동 줄 위 8px). null이면 지금처럼 화면에 고정한다.
 * 쪽 이동 줄이 (맨 위로 올렸을 때) 버튼 자리보다 아래에서 올라오는 목록에서만 자리를 만든다.
 * 처음부터 버튼 위쪽에 있는 짧은 목록은 닿을 일이 없으므로 평소 자리에 둔다.
 * @param {{ boardTop: number, pagerTop: number, pagerBottom: number, scrollY: number, viewportHeight: number, buttonBottom: number, buttonHeight: number }} m
 *   top·bottom은 화면 좌표, buttonBottom은 버튼의 CSS bottom 값
 */
export function writeButtonStop(m) {
  const usualTop = m.viewportHeight - m.buttonBottom - m.buttonHeight
  if (!(m.pagerBottom + m.scrollY > usualTop)) return null
  return Math.round(m.pagerTop - m.boardTop - WRITE_STOP_GAP)
}

/**
 * 목록·화면 크기가 바뀔 때만 다시 잰다. 스크롤 중의 위치는 CSS sticky가 맡아 떨리지 않는다.
 * @param {import('vue').Ref<HTMLElement | null>} board
 */
export function useWriteButtonStop(board) {
  const stop = ref(null)
  let observer = null

  function measure() {
    const view = globalThis.window
    const pager = board.value?.querySelector?.('.post-pager')
    const button = board.value?.querySelector?.('.board-write')
    if (!pager?.getBoundingClientRect || !button || !view?.getComputedStyle) {
      stop.value = null
      return
    }
    const rect = pager.getBoundingClientRect()
    stop.value = writeButtonStop({
      boardTop: board.value.getBoundingClientRect().top,
      pagerTop: rect.top,
      pagerBottom: rect.bottom,
      scrollY: view.scrollY,
      viewportHeight: view.innerHeight,
      // 768px 이상에서는 bottom이 auto라 NaN → null
      buttonBottom: Number.parseFloat(view.getComputedStyle(button).bottom),
      buttonHeight: button.offsetHeight,
    })
  }

  onMounted(() => {
    if (typeof globalThis.ResizeObserver === 'function' && board.value) {
      observer = new globalThis.ResizeObserver(measure)
      observer.observe(board.value)
      if (globalThis.document?.body) observer.observe(globalThis.document.body)
    }
    globalThis.window?.addEventListener?.('resize', measure)
    measure()
  })
  onUpdated(measure)
  onBeforeUnmount(() => {
    observer?.disconnect()
    globalThis.window?.removeEventListener?.('resize', measure)
  })
  return stop
}
