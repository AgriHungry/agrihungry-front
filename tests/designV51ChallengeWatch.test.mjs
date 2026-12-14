import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/**
 * SCRUM-133: 챌린지·출하 지켜보기의 v5.1 화면 규칙. 소스 글자를 읽어 확인한다.
 * 실제 위치·크기, 초점 이동, 화면 흐름은 브라우저로 따로 확인한다.
 */
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const exists = (rel) => existsSync(new URL(`../${rel}`, import.meta.url))

/** `@media (query) {` 블록들의 글 */
const media = (css, query) =>
  css
    .split(`@media (${query}) {`)
    .slice(1)
    .map((s) => s.slice(0, s.indexOf('\n}')))
    .join('\n')
/** 선택자 하나의 선언 글(가장 앞의 것) */
const block = (css, selector) => {
  const start = css.indexOf(`${selector} {`)
  assert.ok(start >= 0, `${selector} 규칙이 없다`)
  return css.slice(start, css.indexOf('}', start))
}

const SHEETS = [
  'src/components/challenges/CheckinEditPanel.vue',
  'src/components/watch/WatchAddFromPriceSheet.vue',
  'src/components/watch/WatchGroupManageSheet.vue',
  'src/components/watch/WatchGroupNameSheet.vue',
  'src/components/watch/WatchItemAddSheet.vue',
  'src/components/watch/WatchItemEditSheet.vue',
  'src/components/watch/WatchItemMenuSheet.vue',
  'src/views/challenges/ChallengeDetailView.vue',
]

describe('시트와 대화상자', () => {
  const css = read('src/styles/sheet.css')

  it('좁은 화면은 아래 시트다', () => {
    const base = block(css, '.form-sheet')
    assert.match(base, /top: auto;/)
    assert.match(base, /bottom: 0;/)
    assert.match(base, /border-radius: 20px 20px 0 0;/)
  })

  it('768px 이상은 같은 부품이 가운데 대화상자가 된다', () => {
    const wide = media(css, 'min-width: 768px')
    const sheet = block(wide, '.form-sheet')
    assert.match(sheet, /top: 0;/)
    assert.match(sheet, /width: min\(560px, calc\(100% - 48px\)\);/)
    assert.match(sheet, /margin: auto;/)
    assert.match(sheet, /border-radius: 20px;/)
    assert.match(block(wide, '.form-sheet--narrow'), /width: min\(420px,/)
    assert.match(block(wide, '.form-sheet__body::before'), /display: none;/)
  })

  it('포커스 가둠·Esc·바깥 누름은 useModalDialog와 함께 한 부품에 있다', () => {
    const sheet = read('src/components/common/FormSheet.vue')
    assert.match(sheet, /useModalDialog\(/)
    assert.match(sheet, /@keydown\.esc\.prevent="close"/)
    assert.match(sheet, /@keydown\.tab="onTab"/)
    assert.match(sheet, /@click\.self="close"/)
    assert.match(sheet, /if \(!props\.busy\) emit\('close'\)/)
  })

  it('챌린지와 출하 지켜보기의 시트는 모두 FormSheet를 쓴다', () => {
    for (const rel of SHEETS) assert.match(read(rel), /<FormSheet[\s>]/, rel)
    assert.equal(exists('src/components/watch/WatchSheet.vue'), false)
  })
})

describe('첫 진입 스켈레톤과 내용 유지', () => {
  it('대상 화면은 카드 모양 스켈레톤을 쓰고 불러오는 중 글자 화면을 쓰지 않는다', () => {
    const screens = {
      'src/views/challenges/ChallengesView.vue': 'ch-list',
      'src/views/challenges/ChallengeDetailView.vue': 'ch-detail',
      'src/views/challenges/ChallengeFormView.vue': 'ch-form',
      'src/views/watch/WatchGroupsView.vue': 'watch-groups',
      'src/views/watch/WatchGroupDetailView.vue': 'watch-items',
    }
    for (const [rel, variant] of Object.entries(screens)) {
      assert.match(read(rel), new RegExp(`<SkeletonBlock[^>]*variant="${variant}"`), rel)
    }
    const styles = read('src/styles/challenge.css') + read('src/styles/watch.css')
    for (const variant of Object.values(screens)) assert.ok(styles.includes(`.skeleton-block--${variant}`), variant)
  })

  it('챌린지 목록은 다시 불러오는 동안 이전 목록을 둔다', () => {
    const view = read('src/views/challenges/ChallengesView.vue')
    assert.match(view, /useHeldView\(/)
    assert.match(view, /held/)
  })

  it('인증 저장은 조용히 다시 읽어 그 자리에서 바뀌고, 저장 중에 안내를 지워 카드를 줄이지 않는다', () => {
    const view = read('src/views/challenges/ChallengeDetailView.vue')
    const checkIn = view.slice(view.indexOf('async function checkIn('), view.indexOf('async function doQuit'))
    assert.match(checkIn, /load\(\{ silent: true \}\)/)
    assert.doesNotMatch(checkIn, /notice\.value = ''/)
  })
})

describe('상세 화면의 구역 순서', () => {
  it('안내 카드, 참여·진행 카드, 인증 기록 순서다', () => {
    const view = read('src/views/challenges/ChallengeDetailView.vue')
    const at = ['class="ch-hero"', 'ch-panel--invite', 'ch-panel--mine', 'class="ch-records-card"'].map((s) => view.indexOf(s))
    assert.ok(at.every((i) => i > 0), String(at))
    assert.deepEqual([...at].sort((a, b) => a - b), at)
  })
})

describe('스위치와 글자 크기', () => {
  it('새 공통 부품은 챌린지·지켜보기 코드만 불러온다(스위치가 꺼진 화면에 섞이지 않는다)', () => {
    for (const rel of ['src/App.vue', 'src/main.js', 'src/router/index.js']) {
      assert.doesNotMatch(read(rel), /FormSheet|PageBar|sheet\.css/, rel)
    }
  })

  it('바뀐 스타일에 12px보다 작은 글자가 없다', () => {
    for (const rel of ['src/styles/sheet.css', 'src/styles/watch.css', 'src/styles/challenge.css']) {
      for (const [, value, unit] of read(rel).matchAll(/font-size: ([\d.]+)(px|rem);/g)) {
        assert.ok(Number(value) * (unit === 'rem' ? 16 : 1) >= 12, `${rel}: ${value}${unit}`)
      }
    }
  })

  it('새 화면 코드에 이모지가 없다', () => {
    for (const rel of ['src/components/common/FormSheet.vue', 'src/components/common/PageBar.vue', 'src/styles/sheet.css', ...SHEETS]) {
      assert.doesNotMatch(read(rel), /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u, rel)
    }
  })
})
