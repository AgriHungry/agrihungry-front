import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** SCRUM-166: 가격 화면 관련 글이 없을 때의 카드 모양 (소스 확인) */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')

describe('관련 글 없음 카드', () => {
  it('모바일: 안내 13px 보조색, 버튼은 폭을 채우고 높이 48px·모서리 12px·15px 굵게', () => {
    assert.match(css, /\.post-empty__text \{[^}]*color: var\(--color-sub\);\s*font-size: 0\.8125rem;[^}]*text-align: center;/)
    assert.match(css, /\.post-empty__write \{\s*display: flex;[^}]*height: 48px;[^}]*border-radius: 12px;\s*background: var\(--color-primary\);\s*color: var\(--color-primary-contrast\);\s*font-size: 0\.9375rem;\s*font-weight: 700;/)
  })

  it('PC: 흰 카드, 제목 20px, 안내 15px, 버튼 높이 52px·최대 532px·16px·가운데', () => {
    const pc = css.slice(css.indexOf('  .post-preview.post-preview--write {'))
    assert.match(pc, /^  \.post-preview\.post-preview--write \{[^}]*background: var\(--color-surface\);/)
    assert.match(pc, /\.post-empty \.section-title \{[^}]*font-size: 1\.25rem;/)
    assert.match(pc, /\.post-empty__text \{[^}]*font-size: 0\.9375rem;/)
    assert.match(pc, /\.post-empty__write \{\s*height: 52px;\s*max-width: 532px;\s*margin: 0 auto;\s*font-size: 1rem;/)
  })

  it('버튼은 글쓰기 화면으로 가며 품목을 주소 query로 넘긴다', () => {
    const src = read('src/components/price/PriceExplorer.vue')
    assert.match(src, /path: '\/board\/new', query: \{ itemId: String\(posts\.view\.value\.itemId\) \}/)
  })
})
