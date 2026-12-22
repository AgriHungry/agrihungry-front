import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/**
 * SCRUM-86 3단계(나): 게시판 화면 회귀 테스트 (소스 확인). 실제 폭별 측정은 브라우저로 따로 한다(인수 기록).
 */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
const rows = read('src/components/board/PostRows.vue')
const detail = read('src/views/board/PostDetailView.vue')
const block = css.slice(css.indexOf('/* C 게시판 (SCRUM-31'), css.indexOf('/* D 프로필'))

describe('게시판 글 카드', () => {
  const card = rows.slice(rows.indexOf('<li v-for="post in posts"'), rows.indexOf('</li>', rows.indexOf('<li v-for="post in posts"')))

  it('카드 안의 링크는 제목 하나뿐이고 이름은 글 제목이다 (버튼·다른 링크 중첩 없음)', () => {
    assert.equal((card.match(/<RouterLink/g) ?? []).length, 1)
    assert.doesNotMatch(card, /<a[\s>]|<button/)
    assert.match(card, /class="post-card__title"[\s\S]*?>\s*\{\{ post\.title \}\}\s*<\/RouterLink>/)
  })

  it('제목 링크를 카드 크기로 늘리고 링크 자체도 52px 이상이다', () => {
    assert.match(block, /\.board \.post-list \.post-card \{[^}]*position: relative/)
    assert.match(block, /\.post-card__title::after \{[^}]*position: absolute;[^}]*inset: 0/)
    assert.match(block, /\.board \.post-list \.post-card__title \{[^}]*min-height: var\(--touch-min\)/)
  })

  it('프로필 글 목록과 공유하는 클래스는 게시판 안으로 한정해 덧씌운다', () => {
    for (const sel of ['.post-card__title::after', '.post-card:hover', '.post-card__foot', '.post-card__photo']) {
      const rule = block.split('\n').find((line) => line.includes(sel) && line.includes('{'))
      assert.ok(rule?.trimStart().startsWith('.board '), sel) // 호버 규칙은 @media (hover: hover) 안이라 들여쓴다
    }
  })
})

describe('삭제 확인은 가운데 확인 창을 쓴다 (SCRUM-100, 시안 C5)', () => {
  it('window.confirm 없이 alertdialog를 쓰고, 취소가 삭제하기보다 앞에 있다', () => {
    const dialog = read('src/components/common/ConfirmDialog.vue')
    assert.doesNotMatch(detail + dialog, /window\.confirm/)
    assert.match(detail, /<ConfirmDialog\s+v-if="confirming"[\s\S]*?@cancel="cancelDelete"\s+@confirm="onDelete"/)
    assert.match(dialog, /role="alertdialog"/)
    assert.ok(dialog.indexOf('@click="cancel"') < dialog.indexOf('@click="confirm"'))
  })
})

describe('색은 base.css 변수만 쓴다', () => {
  it('게시판 CSS 블록에는 #hex·rgb 색이 없다', () => {
    assert.ok(block.length > 3000, '블록을 찾지 못함')
    assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
  })
})
