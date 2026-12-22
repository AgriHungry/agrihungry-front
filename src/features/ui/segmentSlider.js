/**
 * 세그먼트(알약 모양 선택 칸 묶음)의 선택 표시를 이전 칸에서 새 칸으로 미끄러뜨린다 (SCRUM-166).
 * 선택된 칸(.is-active)의 자리·크기를 재서 묶음 요소에 CSS 변수(--seg-x/y/w/h)와 data-slider를 달고,
 * 실제 그림(표시 바탕)은 CSS가 묶음의 의사 요소로 그린다(base.css). 칸의 마크업·키보드 조작·초점·읽는 순서는 그대로다.
 * - 처음 그릴 때와 창·글꼴 때문에 칸의 자리가 바뀔 때는 미끄러지지 않고(data-slide 없음), 선택이 바뀔 때만 미끄러진다.
 * - 움직임 줄이기(prefers-reduced-motion: reduce)에서는 data-slide를 달지 않아 바로 바뀐다(CSS 전역 규칙도 전환을 끈다).
 * - 재지 못하면(숨김·칸 없음) data-slider를 떼어 칸 자신의 선택 바탕이 보이게 한다.
 * - fade(SCRUM-172, 상단 메뉴 밑줄): 묶음은 보이는데 선택된 칸이 없으면 data-slider와 마지막 자리를 남기고 data-current="none"을 단다
 *   (CSS가 그 자리에서 흐리게 지운다). 다시 선택이 생기면 미끄러지지 않고 새 자리에서 나타난다.
 * - 지시어 값이 false인 동안은 붙이지 않는다(첫 화면이 정해지기 전의 선택에서 미끄러져 오지 않게).
 */

export const ACTIVE_SELECTOR = '.is-active'
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

/** 칸의 자리를 묶음 요소의 안쪽 여백 상자 기준(절대 위치 기준)으로 바꾼다. */
export function indicatorBox(container, item, inset = { left: 0, top: 0 }) {
  const round = (n) => Math.round(n * 100) / 100
  return {
    x: round(item.left - container.left - inset.left),
    y: round(item.top - container.top - inset.top),
    w: round(item.width),
    h: round(item.height),
  }
}

/** 미끄러짐을 켤지: 움직임 줄이기면 켜지 않는다. */
export function slideAllowed(reducedMotion) {
  return reducedMotion !== true
}

/**
 * 한 묶음에 붙는 제어기. env는 테스트에서 바꿔 끼운다.
 * @param {{ fade?: boolean }} [options]
 * @returns {{ destroy: Function }}
 */
export function createSegmentSlider(el, env = browserEnv(), { fade = false } = {}) {
  let destroyed = false
  let measured = false // 처음 잰 뒤에는 true
  let applied = '' // 마지막으로 단 자리
  let frames = []
  const pending = () => {
    frames.forEach((id) => env.cancelFrame(id))
    frames = []
  }

  /** 두 프레임 뒤에 미끄러짐을 켠다(방금 자리 잡은 값이 전환 없이 먼저 그려지게). */
  function enableSlideLater() {
    pending()
    frames.push(
      env.requestFrame(() => {
        frames.push(
          env.requestFrame(() => {
            if (!destroyed && el.dataset.slider === 'on' && slideAllowed(env.reducedMotion())) el.dataset.slide = 'on'
          }),
        )
      }),
    )
  }

  /**
   * @param {boolean} animate 선택이 바뀌어 다시 재는 것이면 true, 처음·자리 변화면 false
   * @param {boolean} [keepSame] 크기·글꼴 알림: 자리가 그대로면 아무것도 바꾸지 않는다.
   *   선택 칸의 글자가 굵어지면 선택이 바뀐 직후에도 크기 알림이 오므로, 진행 중인 미끄러짐을 끊지 않아야 한다.
   */
  function measure(animate, keepSame = false) {
    if (destroyed) return
    const item = el.querySelector(ACTIVE_SELECTOR)
    const box = item ? indicatorBox(el.getBoundingClientRect(), item.getBoundingClientRect(), { left: el.clientLeft ?? 0, top: el.clientTop ?? 0 }) : null
    if (!box || box.w <= 0 || box.h <= 0) {
      pending()
      measured = false
      if (fade && !item && el.getBoundingClientRect().width > 0) {
        el.dataset.current = 'none'
        el.dataset.slider = 'on'
      } else {
        delete el.dataset.slider
        delete el.dataset.current
      }
      delete el.dataset.slide
      return
    }
    const key = `${box.x} ${box.y} ${box.w} ${box.h}`
    if (keepSame && measured && key === applied) return
    const slide = animate && measured && slideAllowed(env.reducedMotion())
    if (!slide) delete el.dataset.slide
    el.style.setProperty('--seg-x', `${box.x}px`)
    el.style.setProperty('--seg-y', `${box.y}px`)
    el.style.setProperty('--seg-w', `${box.w}px`)
    el.style.setProperty('--seg-h', `${box.h}px`)
    delete el.dataset.current
    el.dataset.slider = 'on'
    if (slide) el.dataset.slide = 'on'
    else enableSlideLater()
    measured = true
    applied = key
  }

  const observers = []
  if (env.ResizeObserver) {
    const resize = new env.ResizeObserver(() => measure(false, true))
    resize.observe(el)
    for (const child of el.children ?? []) resize.observe(child)
    observers.push(resize)
  }
  if (env.MutationObserver) {
    const mutation = new env.MutationObserver((records) => {
      // 칸을 더하거나 뺀 것(childList)은 자리 변화이고, 선택(class) 변화만 미끄러진다.
      measure(records.some((r) => r.type === 'attributes'))
    })
    mutation.observe(el, { attributes: true, attributeFilter: ['class', 'aria-pressed', 'aria-current'], subtree: true, childList: true })
    observers.push(mutation)
  }
  // 웹 글꼴이 늦게 불려 칸의 폭이 바뀌어도 어긋나지 않게 한다.
  env.fontsReady?.then(() => measure(false, true))
  measure(false)

  return {
    destroy() {
      destroyed = true
      pending()
      observers.forEach((o) => o.disconnect())
      delete el.dataset.slider
      delete el.dataset.slide
      delete el.dataset.current
    },
  }
}

function browserEnv() {
  const g = globalThis
  return {
    ResizeObserver: g.ResizeObserver,
    MutationObserver: g.MutationObserver,
    requestFrame: (fn) => (g.requestAnimationFrame ? g.requestAnimationFrame(fn) : g.setTimeout(fn, 16)),
    cancelFrame: (id) => (g.cancelAnimationFrame ? g.cancelAnimationFrame(id) : g.clearTimeout(id)),
    reducedMotion: () => g.matchMedia?.(REDUCED_QUERY).matches === true,
    fontsReady: g.document?.fonts?.ready,
  }
}

const sliders = new WeakMap()

/** v-seg-slider: 묶음 요소에 단다. 서버 렌더링·테스트처럼 브라우저가 아니면 아무것도 하지 않는다. */
function attach(el, binding) {
  if (binding?.value === false || sliders.has(el)) return
  if (typeof globalThis.document === 'undefined' || typeof el?.getBoundingClientRect !== 'function') return
  sliders.set(el, createSegmentSlider(el, browserEnv(), { fade: binding?.modifiers?.fade === true }))
}

export const vSegSlider = {
  mounted: attach,
  updated: attach,
  unmounted(el) {
    sliders.get(el)?.destroy()
    sliders.delete(el)
  },
}
