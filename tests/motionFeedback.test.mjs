import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** SCRUM-173: 좋아요 반응은 눌러 켜질 때만, 알림 흐려짐은 동작 결과를 알리는 안내에만. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/motion-feedback.css').replace(/\/\*[\s\S]*?\*\//g, '')
const motion = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'))
const detail = read('src/views/board/PostDetailView.vue')

describe('좋아요 반응', () => {
  it('하트만 0.85에서 제자리로, 0.16초 안팎이며 튕기지 않는다', () => {
    assert.match(motion, /\.post-like\.is-popping \.ui-icon \{\s*animation: like-pop var\(--motion-pop-duration\) var\(--motion-pop-ease\);/)
    assert.match(css, /@keyframes like-pop \{\s*from \{\s*transform: scale\(0\.85\);\s*\}\s*\}/)
    const duration = Number(css.match(/--motion-pop-duration: ([\d.]+)s/)[1])
    assert.ok(duration >= 0.1 && duration <= 0.2)
  })

  it('사용자가 눌러 켜졌을 때만 붙고, 다시 조회하면 지운다', () => {
    assert.match(detail, /popped\.value = !before\.isLiked && post\.value\?\.isLiked === true/)
    assert.equal(detail.match(/popped\.value = !/g).length, 1, '켜는 곳은 누름 처리 하나다')
    assert.doesNotMatch(detail, /popped\.value = true/)
    assert.match(detail, /@click="onLike"/)
    assert.match(detail, /likes\.reset\(\)[^\n]*\n\s*popped\.value = false/)
    assert.match(detail, /@animationend="popped = false"/)
    assert.match(detail, /:aria-pressed="p\.isLiked \? 'true' : 'false'"/)
  })
})

describe('결과 알림', () => {
  const views = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map(String).filter((f) => f.endsWith('.vue'))
  const tags = views.flatMap((f) => [...read(`src/${f.replace(/\\/g, '/')}`).matchAll(/<\w+[^<>]*notice--result[^<>]*>/g)].map((m) => [f, m[0]]))

  it('role="status"이고 조건부로 나타나는 안내에만 붙는다', () => {
    assert.equal(tags.length, 11)
    for (const [file, tag] of tags) {
      assert.match(tag, /role="status"/, file)
      assert.doesNotMatch(tag, /notice--sample|role="(note|alert)"/, file)
    }
  })

  it('흐려짐만 쓰고 움직임 줄이기에서는 바로 나타난다', () => {
    assert.match(motion, /\.notice--result \{\s*animation: notice-in var\(--motion-fade-duration\) var\(--motion-fade-ease\);/)
    assert.match(css, /@keyframes notice-in \{\s*from \{\s*opacity: 0;/)
    assert.doesNotMatch(css.replace(motion, ''), /animation:/)
    assert.match(read('src/main.js'), /import '\.\/styles\/motion-feedback\.css'/)
  })
})
