import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/**
 * SCRUM-158(추가) 중 SCRUM-159 이후에도 남는 규칙: 그래프 카드의 "관측 N일 / 기준일" 줄 여백과 모바일 카드 아래 여백.
 * (출처 줄은 SCRUM-159에서 화면에서 뺐다. 그 확인은 sourceLineRemoved.test.mjs.)
 */
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')

describe('그래프 카드 아래 줄', () => {
  it('관측 줄은 위 여백 10px, 12px·보조 글자색', () => {
    assert.match(css, /\.chart-card__count \{\s*margin-top: 10px;/)
    assert.match(css, /\.price-source \{[^}]*font-size: 0\.75rem;[^}]*color: var\(--color-muted\);/)
  })

  it('모바일 그래프 카드는 마지막 줄 아래 15px', () => {
    assert.match(css, /\.price-explorer--prices \.chart-card \{\s*padding-bottom: 15px;/)
  })
})
