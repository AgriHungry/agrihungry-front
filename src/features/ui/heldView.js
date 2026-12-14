import { ref, shallowRef, watch } from 'vue'

/**
 * 다시 불러오는 동안 이전 내용을 유지하는 규칙 (SCRUM-128).
 * 지역·품목·기간을 바꾸면 구역 상태가 다시 'loading'이 된다. 그때 화면이 그 상태를 그대로 그리면 내용이 사라졌다 나타나므로,
 * 화면은 여기서 돌려주는 view(마지막으로 받아들인 스냅샷)를 그린다. 스냅샷에는 내용과 함께 오는 글자(지역·품목 이름, 기준일)를 함께 담는다.
 *
 * - 새 값이 아직 기다리는 중(pending)이고 지금 view에 그릴 내용이 있으면(drawable) 지금 view를 둔다. held=true
 * - 그 밖에는 새 값을 받는다: 첫 진입(그릴 내용이 아직 없음), 응답 도착, 오류(이전 내용을 남기지 않는다).
 *
 * 늦게 온 응답을 버리는 일은 usePriceExplorer가 그대로 맡는다.
 *
 * @template T
 * @param {() => T} read 지금 상태의 스냅샷
 * @param {{ pending: (value: T) => boolean, drawable: (value: T) => boolean }} rules
 * @param {T | null} [initial] 먼저 그릴 보관한 값(뒤로 가기로 돌아온 목록)
 * @returns {{ view: import('vue').ShallowRef<T>, held: import('vue').Ref<boolean> }}
 */
export function useHeldView(read, { pending, drawable }, initial = null) {
  const view = shallowRef(initial ?? read())
  const held = ref(false)
  watch(read, (next) => {
    held.value = pending(next) && drawable(view.value)
    if (!held.value) view.value = next
  })
  return { view, held }
}

/** 구역 status에 그릴 내용이 있는가 */
export const hasContent = (status) => status === 'success' || status === 'empty'
/** 아직 응답을 기다리는 status인가 */
export const isWaiting = (status) => status === 'loading' || status === 'idle'
