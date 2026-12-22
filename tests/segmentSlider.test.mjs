import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createSegmentSlider, indicatorBox, slideAllowed } from '../src/features/ui/segmentSlider.js'

/** SCRUM-166: 세그먼트 선택 표시 미끄러짐. 표시 위치 계산, 처음엔 미끄러지지 않음, 움직임 줄이기 분기를 가짜 DOM으로 확인한다. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

function fakeEnv({ reduced = false } = {}) {
  const frames = []
  const env = {
    observers: [],
    frames,
    reduced,
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; env.observers.push(this) }
      observe(t) { this.targets.push(t) }
      disconnect() { this.disconnected = true }
    },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.disconnected = false; env.observers.push(this) }
      observe(t, options) { this.options = options }
      disconnect() { this.disconnected = true }
    },
    requestFrame: (fn) => frames.push(fn),
    cancelFrame: (id) => { frames[id - 1] = null },
    reducedMotion: () => env.reduced,
    fontsReady: null,
    runFrames() {
      while (frames.length) frames.shift()?.()
    },
  }
  return env
}

function fakeSegment({ container = { left: 100, top: 50, width: 300, height: 40 }, item = { left: 104, top: 54, width: 90, height: 32 } } = {}) {
  const style = new Map()
  const state = { item, container }
  const el = {
    dataset: {},
    clientLeft: 0,
    clientTop: 0,
    children: [{}, {}],
    style: { setProperty: (k, v) => style.set(k, v) },
    getBoundingClientRect: () => state.container,
    querySelector: () => (state.item ? { getBoundingClientRect: () => state.item } : null),
  }
  return { el, style, state }
}

describe('표시 위치 계산', () => {
  it('칸의 자리를 묶음의 안쪽 여백 상자 기준으로 바꾼다 (폭이 서로 달라도 칸 자신의 폭을 쓴다)', () => {
    assert.deepEqual(indicatorBox({ left: 100, top: 50 }, { left: 104, top: 54, width: 90, height: 32 }), { x: 4, y: 4, w: 90, h: 32 })
    assert.deepEqual(indicatorBox({ left: 100, top: 50 }, { left: 210.333, top: 54, width: 61.5, height: 32 }), { x: 110.33, y: 4, w: 61.5, h: 32 })
  })
  it('테두리(clientLeft/Top)만큼 안쪽에서 시작한다', () => {
    assert.deepEqual(indicatorBox({ left: 100, top: 50 }, { left: 104, top: 54, width: 10, height: 10 }, { left: 1, top: 1 }), { x: 3, y: 3, w: 10, h: 10 })
  })
  it('움직임 줄이기에서는 미끄러짐을 켜지 않는다', () => {
    assert.equal(slideAllowed(false), true)
    assert.equal(slideAllowed(true), false)
  })
})

describe('createSegmentSlider', () => {
  it('처음 그릴 때는 미끄러지지 않고(data-slide 없음), 두 프레임 뒤에 켠다', () => {
    const env = fakeEnv()
    const { el, style } = fakeSegment()
    createSegmentSlider(el, env)
    assert.equal(el.dataset.slider, 'on')
    assert.equal(el.dataset.slide, undefined)
    assert.deepEqual([...style], [['--seg-x', '4px'], ['--seg-y', '4px'], ['--seg-w', '90px'], ['--seg-h', '32px']])
    env.runFrames()
    assert.equal(el.dataset.slide, 'on')
  })

  it('선택이 바뀌면(class 변화) 바로 미끄러지며 새 칸의 자리를 단다', () => {
    const env = fakeEnv()
    const { el, style, state } = fakeSegment()
    createSegmentSlider(el, env)
    env.runFrames()
    state.item = { left: 194, top: 54, width: 120, height: 32 } // 폭이 다른 칸
    env.observers.find((o) => o.options).cb([{ type: 'attributes' }])
    assert.equal(el.dataset.slide, 'on')
    assert.equal(style.get('--seg-x'), '94px')
    assert.equal(style.get('--seg-w'), '120px')
  })

  it('창 크기·글꼴로 자리만 바뀌면 미끄러지지 않고 값만 맞춘다', () => {
    const env = fakeEnv()
    const { el, style, state } = fakeSegment()
    createSegmentSlider(el, env)
    env.runFrames()
    state.container = { ...state.container, width: 200 }
    state.item = { left: 104, top: 54, width: 60, height: 32 }
    env.observers.find((o) => o.targets).cb()
    assert.equal(el.dataset.slide, undefined)
    assert.equal(style.get('--seg-w'), '60px')
    env.runFrames()
    assert.equal(el.dataset.slide, 'on')
  })

  it('칸을 더하거나 빼는 변화(childList)는 자리 변화로 본다', () => {
    const env = fakeEnv()
    const { el } = fakeSegment()
    createSegmentSlider(el, env)
    env.runFrames()
    env.observers.find((o) => o.options).cb([{ type: 'childList' }])
    assert.equal(el.dataset.slide, undefined)
  })

  it('움직임 줄이기: data-slide를 켜지 않아 바로 바뀐다', () => {
    const env = fakeEnv({ reduced: true })
    const { el, state } = fakeSegment()
    createSegmentSlider(el, env)
    env.runFrames()
    assert.equal(el.dataset.slider, 'on')
    assert.equal(el.dataset.slide, undefined)
    state.item = { left: 194, top: 54, width: 90, height: 32 }
    env.observers.find((o) => o.options).cb([{ type: 'attributes' }])
    assert.equal(el.dataset.slide, undefined)
  })

  it('선택된 칸이 없거나 폭이 0(숨김)이면 표시를 끄고 칸 자신의 바탕이 보이게 한다', () => {
    const env = fakeEnv()
    const { el, state } = fakeSegment()
    createSegmentSlider(el, env)
    state.item = null
    env.observers.find((o) => o.options).cb([{ type: 'attributes' }])
    assert.equal(el.dataset.slider, undefined)
    state.item = { left: 0, top: 0, width: 0, height: 0 }
    env.observers.find((o) => o.options).cb([{ type: 'attributes' }])
    assert.equal(el.dataset.slider, undefined)
    // 다시 보이면 처음처럼 미끄러지지 않고 자리를 잡는다
    state.item = { left: 104, top: 54, width: 90, height: 32 }
    env.observers.find((o) => o.options).cb([{ type: 'attributes' }])
    assert.equal(el.dataset.slider, 'on')
    assert.equal(el.dataset.slide, undefined)
  })

  it('글꼴이 늦게 불려도 다시 잰다', async () => {
    const env = fakeEnv()
    env.fontsReady = Promise.resolve()
    const { el, style, state } = fakeSegment()
    createSegmentSlider(el, env)
    state.item = { left: 104, top: 54, width: 77, height: 32 }
    await env.fontsReady
    await Promise.resolve()
    assert.equal(style.get('--seg-w'), '77px')
  })

  it('destroy는 관찰을 끝내고 표시를 걷는다', () => {
    const env = fakeEnv()
    const { el } = fakeSegment()
    createSegmentSlider(el, env).destroy()
    assert.ok(env.observers.every((o) => o.disconnected))
    assert.equal(el.dataset.slider, undefined)
    env.runFrames()
    assert.equal(el.dataset.slide, undefined)
  })
})

describe('연결과 CSS', () => {
  const css = read('src/styles/base.css')
  const used = {
    'src/views/board/BoardView.vue': 'class="seg board-categories"',
    'src/components/profile/ProfileTabPanel.vue': 'class="seg"',
    'src/components/ai/AiChat.vue': 'class="seg" role="group" aria-label="도우미 기능"',
    'src/views/board/PostFormView.vue': 'class="seg"',
    'src/components/price/PriceExplorer.vue': 'class="period-group"',
  }
  it('.seg를 쓰는 네 곳과 가격 기간이 같은 지시어를 쓴다(구현은 한 곳)', () => {
    for (const [file, cls] of Object.entries(used)) {
      const src = read(file)
      assert.ok(src.includes(`v-seg-slider ${cls}`), file)
      assert.match(src, /import \{ vSegSlider \} from '@\/features\/ui\/segmentSlider'/, file)
    }
  })
  it('챌린지 목록 종류(.ch-tabs)·상태(.ch-filters)도 붙인다(SCRUM-167): 모바일 탭은 밑줄, 768px 이상은 알약이 미끄러진다', () => {
    const view = read('src/views/challenges/ChallengesView.vue')
    assert.equal((view.match(/v-seg-slider/g) ?? []).length, 2)
    assert.match(view, /import \{ vSegSlider \} from '@\/features\/ui\/segmentSlider'/)
  })
  it('표시는 data-slider일 때 묶음의 의사 요소가 그리고, data-slide일 때만 0.2초 ease 전환이 있다', () => {
    assert.match(css, /\.seg\[data-slider\]::before \{[^}]*width: var\(--seg-w\);[^}]*transform: translate\(var\(--seg-x\), var\(--seg-y\)\);/)
    const move = 'var\\(--motion-move-duration\\) var\\(--motion-move-ease\\)'
    for (const sel of ['\\.seg\\[data-slide\\]::before', '\\.period-group\\[data-slide\\]::after']) {
      assert.match(css, new RegExp(`${sel} \\{\\s*transition:\\s*transform ${move},\\s*width ${move},\\s*height ${move};`))
    }
    assert.match(css, /--motion-move-duration: 0\.2s;\s*--motion-move-ease: ease;/)
    assert.doesNotMatch(css, /\.seg \{[^}]*transition/)
  })
  it('스크립트가 켜지기 전·재지 못할 때는 칸 자신의 선택 바탕이 그대로다', () => {
    assert.match(css, /\.seg \.seg__item\.is-active \{\s*background: var\(--color-surface\);/)
    assert.match(css, /\.seg\[data-slider\] \.seg__item\.is-active \{\s*background: none;/)
  })
  it('움직임 줄이기에서는 전환이 없다(전역 규칙)', () => {
    assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{[^}]*transition: none !important;/)
  })
})
