import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** SCRUM-173: 시트·확인 창 등장. 열릴 때만, 0.3초 이하, 움직임 줄이기에서는 바로. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/motion-dialog.css').replace(/\/\*[\s\S]*?\*\//g, '')
const motion = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'))
const narrow = motion.slice(motion.indexOf('@media (max-width: 767px)'))

describe('시트·확인 창 등장', () => {
  it('길이는 0.3초 이하이고 시트 곡선은 처음이 느리지 않고 튕기지 않는다', () => {
    const sheet = Number(css.match(/--motion-sheet-duration: ([\d.]+)s/)[1])
    const fade = Number(read('src/styles/base.css').match(/--motion-fade-duration: ([\d.]+)s/)[1])
    assert.ok(sheet >= 0.25 && sheet <= 0.3)
    assert.ok(fade <= 0.3)
    assert.match(css, /--motion-sheet-ease: cubic-bezier\(0\.32, 0\.72, 0, 1\)/)
    assert.doesNotMatch(css, /ease-in(?!-out)/)
  })

  it('767px 이하의 아래 시트만 올라오고, 가운데 창과 배경은 흐려진다', () => {
    assert.match(narrow, /:is\(\.form-sheet:not\(\.form-sheet--fade\), \.item-sheet\)\[open\] \{\s*animation: sheet-up var\(--motion-sheet-duration\) var\(--motion-sheet-ease\);/)
    assert.match(motion, /:is\(\.form-sheet, \.item-sheet, \.confirm-dialog, \.lightbox\)\[open\] \{\s*animation: dialog-fade var\(--motion-fade-duration\)/)
    assert.match(motion, /:is\(\.form-sheet, \.item-sheet, \.confirm-dialog, \.lightbox\)::backdrop \{\s*animation: dialog-fade/)
  })

  it('키프레임은 transform·opacity의 시작 값만 적어 끝난 뒤 자리가 그대로다', () => {
    assert.match(css, /@keyframes sheet-up \{\s*from \{\s*transform: translateY\(100%\);\s*\}\s*\}/)
    assert.match(css, /@keyframes dialog-fade \{\s*from \{\s*opacity: 0;\s*\}\s*\}/)
    assert.doesNotMatch(css, /forwards|backwards|\bboth\b|animation-fill-mode/)
  })

  it('움직임 줄이기: 애니메이션은 no-preference 안에만 있다', () => {
    assert.doesNotMatch(css.replace(motion, ''), /animation:/)
  })

  it('글 입력 칸에 바로 초점이 가는 시트는 흐려짐만 쓴다', () => {
    assert.match(read('src/components/common/FormSheet.vue'), /'form-sheet--fade': fade/)
    for (const file of ['src/components/watch/WatchGroupNameSheet.vue', 'src/components/challenges/CheckinEditPanel.vue']) {
      assert.match(read(file), /<FormSheet [^\n]* fade @close=/, file)
    }
    assert.match(read('src/main.js'), /import '\.\/styles\/motion-dialog\.css'/)
  })
})
