import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** SCRUM-173: 터치 기기에서는 호버 모양이 남지 않는다. 모든 :hover는 (hover: hover) 안에 있고 초점 규칙은 밖에 있다. */
const root = new URL('../src/', import.meta.url)
const files = readdirSync(root, { recursive: true }).map(String).filter((f) => /\.(css|vue)$/.test(f))
const read = (file) => readFileSync(new URL(file.replace(/\\/g, '/'), root), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')

/** `@media (hover: hover)` 블록을 모두 잘라 안팎을 나눈다. */
function split(css) {
  let outside = ''
  let inside = ''
  let from = 0
  for (const match of css.matchAll(/@media \(hover: hover\) \{/g)) {
    let depth = 1
    let i = match.index + match[0].length
    for (; depth; i += 1) {
      if (css[i] === '{') depth += 1
      else if (css[i] === '}') depth -= 1
    }
    outside += css.slice(from, match.index)
    inside += css.slice(match.index, i)
    from = i
  }
  return { outside: outside + css.slice(from), inside }
}

describe('터치 기기 호버 정리', () => {
  it('CSS·Vue의 :hover 규칙은 모두 (hover: hover) 안에 있다', () => {
    let total = 0
    for (const file of files) {
      const { outside, inside } = split(read(file))
      assert.doesNotMatch(outside, /:hover/, file)
      total += inside.match(/:hover/g)?.length ?? 0
    }
    assert.equal(total, 13)
  })

  it('함께 묶였던 초점·펼침 상태는 조건 없이 남는다', () => {
    const { outside, inside } = split(read('styles/base.css'))
    assert.doesNotMatch(inside, /:focus|aria-expanded/)
    for (const rule of [
      /\.account-menu__button\[aria-expanded='true'\] \{\s*background: var\(--color-primary-tint\);/,
      /\.post-comment a\.post-comment__mention:focus-visible \{\s*text-decoration: underline;/,
      /\.mention-options button:focus-visible \{\s*background: var\(--color-primary-tint\);/,
    ]) assert.match(outside, rule)
  })
})
