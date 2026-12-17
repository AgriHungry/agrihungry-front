import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { effectScope, nextTick, reactive, ref } from 'vue'
import { REFRESH_INDICATOR_DELAY_MS as DELAY, REFRESH_INDICATOR_MIN_SHOW_MS as MIN, hasContent, useHeldView, useRefreshIndicator } from '../src/features/ui/heldView.js'

/** SCRUM-150: 다시 불러오는 중 표시는 0.3초 늦게 뜨고, 한번 뜨면 최소 0.3초 유지한다. 내용·aria-busy(held)는 늦추지 않는다. */
const setup = () => {
  const active = ref(false)
  const scope = effectScope()
  const visible = scope.run(() => useRefreshIndicator(active))
  return { active, visible, scope }
}

describe('다시 불러오는 중 표시 (useRefreshIndicator)', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
  afterEach(() => mock.timers.reset())

  it('(가) 0.3초 안에 끝나면 표시가 한 번도 뜨지 않는다', () => {
    const { active, visible, scope } = setup()
    active.value = true
    mock.timers.tick(DELAY - 1)
    assert.equal(visible.value, false)
    active.value = false
    mock.timers.tick(5000)
    assert.equal(visible.value, false)
    scope.stop()
  })

  it('(나) 0.3초를 넘기면 표시가 뜨고, 끝나면 꺼진다', () => {
    const { active, visible, scope } = setup()
    active.value = true
    mock.timers.tick(DELAY)
    assert.equal(visible.value, true)
    mock.timers.tick(MIN + 100) // 최소 유지가 지난 뒤에 끝남
    active.value = false
    assert.equal(visible.value, false)
    scope.stop()
  })

  it('(다) 뜬 직후 끝나면 최소 시간이 찰 때까지 유지한 뒤 꺼진다', () => {
    const { active, visible, scope } = setup()
    active.value = true
    mock.timers.tick(DELAY)
    mock.timers.tick(50)
    active.value = false
    assert.equal(visible.value, true)
    mock.timers.tick(MIN - 50 - 1)
    assert.equal(visible.value, true)
    mock.timers.tick(1)
    assert.equal(visible.value, false)
    scope.stop()
  })

  it('(라) 연속 전환: 뜬 표시는 껐다 켜도 다시 깜빡이지 않고, 짧은 전환의 반복은 한 번도 뜨지 않는다', () => {
    const quick = setup()
    for (let i = 0; i < 5; i++) {
      quick.active.value = true
      mock.timers.tick(DELAY - 100)
      quick.active.value = false
    }
    mock.timers.tick(5000)
    assert.equal(quick.visible.value, false)
    quick.scope.stop()

    const { active, visible, scope } = setup()
    const seen = []
    active.value = true
    mock.timers.tick(DELAY)
    for (let i = 0; i < 4; i++) {
      active.value = false
      mock.timers.tick(50)
      active.value = true
      seen.push(visible.value)
    }
    assert.deepEqual(seen, [true, true, true, true])
    mock.timers.tick(MIN * 3)
    assert.equal(visible.value, true, '아직 불러오는 중이면 계속 보인다')
    active.value = false
    assert.equal(visible.value, false)
    scope.stop()
  })

  it('(마) 정리(unmount) 뒤에는 남는 타이머가 없다', () => {
    const waiting = setup()
    waiting.active.value = true
    waiting.scope.stop()
    mock.timers.tick(DELAY * 3)
    assert.equal(waiting.visible.value, false)

    const holding = setup()
    holding.active.value = true
    mock.timers.tick(DELAY)
    holding.active.value = false
    holding.scope.stop() // 최소 유지 중에 화면을 떠남
    mock.timers.tick(MIN * 2)
    assert.equal(holding.visible.value, true, '정리 뒤에는 타이머가 돌지 않는다(화면이 이미 없다)')
  })

  it('useHeldView: held(aria-busy)는 바로 따라가고 refreshing(표시)만 늦다. 내용은 응답 즉시 바뀐다', async () => {
    const section = reactive({ status: 'success', data: '가' })
    const scope = effectScope()
    const h = scope.run(() =>
      useHeldView(() => ({ status: section.status, data: section.data }), {
        pending: (v) => v.status === 'loading',
        drawable: (v) => hasContent(v.status),
      }),
    )
    section.status = 'loading'
    await nextTick()
    assert.deepEqual([h.held.value, h.refreshing.value], [true, false])
    mock.timers.tick(DELAY)
    assert.equal(h.refreshing.value, true)
    section.status = 'success'
    section.data = '나'
    await nextTick()
    assert.deepEqual([h.held.value, h.view.value.data, h.refreshing.value], [false, '나', true])
    mock.timers.tick(MIN)
    assert.equal(h.refreshing.value, false)
    scope.stop()
  })
})

describe('CSS·사용처', () => {
  it('reduced-motion 처리는 그대로: 윗선은 항상, 흐림은 no-preference에서만', () => {
    const css = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    assert.match(css, /\.held\.is-refreshing::before \{/)
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.held > \* \{[^}]*\}\s*\.held\.is-refreshing > \* \{\s*opacity: 0\.6;/)
  })

  it('모든 사용처의 is-refreshing은 지연된 refreshing을, aria-busy는 실제 상태를 따른다', () => {
    const files = [
      'src/components/price/PriceExplorer.vue',
      'src/components/profile/ProfilePostList.vue',
      'src/views/board/BoardView.vue',
      'src/views/board/PostDetailView.vue',
      'src/views/challenges/ChallengesView.vue',
      'src/views/search/SearchView.vue',
    ]
    for (const f of files) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
      const bindings = [...src.matchAll(/'is-refreshing': ([\w.]+)/g)].map((m) => m[1])
      assert.ok(bindings.length > 0, f)
      for (const b of bindings) assert.match(b, /refreshing/, `${f}: ${b}`)
      assert.doesNotMatch(src, /setTimeout/, `${f}: 타이머는 heldView.js 한 곳에서만`)
    }
  })
})
