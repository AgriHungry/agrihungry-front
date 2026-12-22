import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createSegmentSlider, vSegSlider } from '../src/features/ui/segmentSlider.js'

/** SCRUM-172: PC 상단 메뉴의 현재 위치 밑줄 미끄러짐. 부품의 fade 동작은 가짜 DOM으로, 모양·범위는 CSS 글자로 확인한다. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

function setup({ reduced = false, item = { left: 110, top: 0, width: 60, height: 71 } } = {}) {
  const frames = []
  const style = new Map()
  const state = { item, list: { left: 100, top: 0, width: 400, height: 71 } }
  const el = {
    dataset: {},
    children: [],
    style: { setProperty: (k, v) => style.set(k, v) },
    getBoundingClientRect: () => state.list,
    querySelector: () => (state.item ? { getBoundingClientRect: () => state.item } : null),
  }
  const observers = {}
  const env = {
    ResizeObserver: class {
      constructor(cb) { observers.resize = cb }
      observe() {}
      disconnect() {}
    },
    MutationObserver: class {
      constructor(cb) { observers.select = () => cb([{ type: 'attributes' }]) }
      observe() {}
      disconnect() {}
    },
    requestFrame: (fn) => frames.push(fn),
    cancelFrame: (id) => { frames[id - 1] = null },
    reducedMotion: () => reduced,
  }
  const slider = createSegmentSlider(el, env, { fade: true })
  const run = () => { while (frames.length) frames.shift()?.() }
  const select = (next) => { state.item = next; observers.select() }
  return { el, style, state, slider, run, select, resize: () => observers.resize() }
}

const other = { left: 190, top: 0, width: 90, height: 71 }

describe('상단 메뉴 밑줄: segmentSlider fade', () => {
  it('메뉴에서 메뉴로 옮기면 미끄러지고, 굵은 글자 때문에 온 크기 알림은 전환을 끊지 않는다', () => {
    const t = setup()
    t.run()
    t.select(other)
    t.resize()
    assert.equal(t.el.dataset.slide, 'on')
    assert.equal(t.style.get('--seg-x'), '90px')
    assert.equal(t.style.get('--seg-w'), '90px')
  })
  it('창 크기로 자리가 바뀌면 미끄러지지 않는다', () => {
    const t = setup()
    t.run()
    t.state.item = other
    t.resize()
    assert.equal(t.el.dataset.slide, undefined)
    assert.equal(t.style.get('--seg-x'), '90px')
  })
  it('현재 위치가 없으면 자리를 남긴 채 data-current="none", 다시 생기면 새 자리에서 미끄러지지 않고 나타난다', () => {
    const t = setup()
    t.run()
    t.select(null)
    assert.equal(t.el.dataset.slider, 'on')
    assert.equal(t.el.dataset.current, 'none')
    assert.equal(t.style.get('--seg-x'), '10px')
    t.resize()
    t.select(other)
    assert.equal(t.el.dataset.current, undefined)
    assert.equal(t.el.dataset.slide, undefined)
    assert.equal(t.style.get('--seg-x'), '90px')
  })
  it('현재 위치 없이 열어도(로그인 화면) 첫 메뉴는 그 자리에서 나타난다', () => {
    const t = setup({ item: null })
    assert.equal(t.el.dataset.current, 'none')
    t.run()
    t.select(other)
    assert.equal(t.el.dataset.slide, undefined)
    assert.equal(t.el.dataset.current, undefined)
  })
  it('목록이 숨겨져 잴 수 없으면 표시를 끈다(링크 자신의 밑줄)', () => {
    const t = setup()
    t.state.list = { left: 0, top: 0, width: 0, height: 0 }
    t.select(null)
    assert.equal(t.el.dataset.slider, undefined)
    assert.equal(t.el.dataset.current, undefined)
  })
  it('움직임 줄이기에서는 data-slide가 없다', () => {
    const t = setup({ reduced: true })
    t.run()
    t.select(other)
    assert.equal(t.el.dataset.slide, undefined)
  })
  it('destroy는 data-current도 걷는다', () => {
    const t = setup({ item: null })
    t.slider.destroy()
    assert.deepEqual(t.el.dataset, {})
  })
  it('지시어 값이 false인 동안(첫 화면 전)에는 붙이지 않는다', () => {
    const before = globalThis.document
    globalThis.document = {}
    try {
      let reads = 0
      const el = { dataset: {}, style: { setProperty() {} }, getBoundingClientRect: () => (reads++, { left: 0, top: 0, width: 0, height: 0 }), querySelector: () => null }
      vSegSlider.mounted(el, { value: false, modifiers: { fade: true } })
      assert.equal(reads, 0)
      assert.deepEqual(el.dataset, {})
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 71 })
      vSegSlider.updated(el, { value: true, modifiers: { fade: true } })
      assert.equal(el.dataset.current, 'none')
      vSegSlider.unmounted(el)
    } finally {
      globalThis.document = before
    }
  })
})

describe('상단 메뉴 밑줄: 연결과 CSS', () => {
  const css = read('src/styles/base.css')
  const app = read('src/App.vue')
  /** 최상위 @media 블록들의 [조건, 내용] */
  const blocks = [...css.matchAll(/^@media ([^{]+?) \{\n([\s\S]*?)^\}/gm)].map((m) => [m[1], m[2]])

  it('주요 메뉴 목록에 붙고 첫 화면이 정해진 뒤에 잰다', () => {
    assert.match(app, /<ul v-seg-slider\.fade="route\.matched\.length > 0" class="nav-list">/)
    assert.equal((app.match(/v-seg-slider/g) ?? []).length, 1)
  })
  it('새 표시는 768px 이상에서만 그린다(767px 이하 하단 탭에는 규칙이 없다)', () => {
    const uses = blocks.filter(([, body]) => /\.main-nav \.nav-list\[data-/.test(body))
    assert.ok(uses.length > 0)
    for (const [query] of uses) assert.equal(query, '(min-width: 768px)')
    const outside = css.replace(/^@media [^{]+\{\n[\s\S]*?^\}/gm, '')
    assert.doesNotMatch(outside, /\.main-nav \.nav-list\[data-/)
  })
  it('모양은 링크 밑줄과 같고(좌우 4px, 아래 -1px, 3px), 재지 못할 때의 링크 밑줄은 남는다', () => {
    assert.match(css, /\.main-nav \.nav-list\[data-slider\]::after \{[^}]*width: calc\(var\(--seg-w\) - 8px\);\s*height: 3px;\s*background: var\(--color-primary\);[^}]*transform: translate\(calc\(var\(--seg-x\) \+ 4px\), calc\(var\(--seg-y\) \+ var\(--seg-h\) - 2px\)\);/)
    assert.match(css, /\.main-nav \.nav-link\.is-active::after \{[^}]*bottom: -1px;/)
    assert.match(css, /\.main-nav \.nav-list\[data-slider\] \.nav-link\.is-active::after \{\s*content: none;/)
    assert.match(css, /\.app-header--hero \.main-nav \.nav-list\[data-slider\]::after \{\s*background: var\(--color-primary-contrast\);/)
  })
  it('이동은 transform·width 0.2초 ease, 흐려짐은 opacity 0.15초 ease-out', () => {
    assert.match(css, /--motion-fade-duration: 0\.15s;\s*--motion-fade-ease: ease-out;/)
    assert.match(css, /\.nav-list\[data-slider\]::after \{[^}]*transition: opacity var\(--motion-fade-duration\) var\(--motion-fade-ease\);/)
    assert.match(css, /\.nav-list\[data-slide\]::after \{\s*transition:\s*transform var\(--motion-move-duration\) var\(--motion-move-ease\),\s*width var\(--motion-move-duration\)[^;]*opacity var\(--motion-fade-duration\)/)
    assert.match(css, /\.nav-list\[data-current='none'\]::after \{\s*opacity: 0;/)
  })
})
