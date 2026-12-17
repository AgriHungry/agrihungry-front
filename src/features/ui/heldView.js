import { onScopeDispose, ref, shallowRef, watch } from 'vue'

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
 * @returns {{ view: import('vue').ShallowRef<T>, held: import('vue').Ref<boolean>, refreshing: import('vue').Ref<boolean> }}
 *   held는 실제 상태(aria-busy), refreshing은 늦게 뜨고 최소 유지하는 표시(is-refreshing)
 */
/** 다시 불러오는 표시를 띄우기 전에 기다리는 시간(ms). 이 안에 끝나면 표시는 한 번도 보이지 않는다 (SCRUM-150). */
export const REFRESH_INDICATOR_DELAY_MS = 300
/** 한 번 뜬 표시를 최소로 유지하는 시간(ms). 뜨자마자 사라지는 번쩍임을 막는다 (SCRUM-150). */
export const REFRESH_INDICATOR_MIN_SHOW_MS = 300

/**
 * 다시 불러오는 중 표시(윗선·흐림, `.held.is-refreshing`)를 늦게 띄우고 한번 뜨면 최소 시간 유지한다 (SCRUM-150).
 * 표시만 늦춘다: 내용은 active가 꺼지는 즉시 바뀌고, aria-busy는 active를 그대로 따른다(이 값과 묶지 않는다).
 * 연속 전환(active가 껐다 켜짐)에서는 이미 뜬 표시를 그대로 두어 다시 깜빡이지 않는다.
 * 타이머는 스코프(컴포넌트)가 끝날 때 모두 걷는다.
 *
 * @param {import('vue').Ref<boolean>} active 실제로 다시 불러오는 중인가
 * @returns {import('vue').Ref<boolean>} 표시를 보일지
 */
export function useRefreshIndicator(active, delay = REFRESH_INDICATOR_DELAY_MS, minShow = REFRESH_INDICATOR_MIN_SHOW_MS) {
  const visible = ref(false)
  let showTimer = null
  let holdTimer = null
  let holding = false // 표시가 뜬 뒤 최소 유지 시간이 아직 안 지났다

  const clearShow = () => {
    if (showTimer !== null) clearTimeout(showTimer)
    showTimer = null
  }
  const clearHold = () => {
    if (holdTimer !== null) clearTimeout(holdTimer)
    holdTimer = null
  }
  function show() {
    showTimer = null
    visible.value = true
    holding = true
    holdTimer = setTimeout(() => {
      holdTimer = null
      holding = false
      if (!active.value) visible.value = false
    }, minShow)
  }
  watch(
    active,
    (on) => {
      if (on) {
        if (!visible.value && showTimer === null) showTimer = setTimeout(show, delay)
        return
      }
      clearShow() // delay 안에 끝났다: 한 번도 뜨지 않는다
      if (!holding) visible.value = false // 최소 유지 시간이 남았으면 그 타이머가 끈다
    },
    { immediate: true, flush: 'sync' },
  )
  onScopeDispose(() => {
    clearShow()
    clearHold()
  })
  return visible
}

export function useHeldView(read, { pending, drawable }, initial = null) {
  const view = shallowRef(initial ?? read())
  const held = ref(false)
  watch(read, (next) => {
    held.value = pending(next) && drawable(view.value)
    if (!held.value) view.value = next
  })
  return { view, held, refreshing: useRefreshIndicator(held) }
}

/** 구역 status에 그릴 내용이 있는가 */
export const hasContent = (status) => status === 'success' || status === 'empty'
/** 아직 응답을 기다리는 status인가 */
export const isWaiting = (status) => status === 'loading' || status === 'idle'
