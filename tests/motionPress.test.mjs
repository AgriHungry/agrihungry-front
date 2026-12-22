import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** SCRUM-173: 누름 반응. 작은 조작 요소는 살짝 눌리고, 넓은 줄·카드는 바탕색만 바뀌며, 움직임 줄이기에서는 크기가 변하지 않는다. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/motion-press.css').replace(/\/\*[\s\S]*?\*\//g, '')

/** 여는 중괄호 뒤부터 짝이 맞는 닫는 중괄호까지 */
function blockAfter(source, marker) {
  const at = source.indexOf(marker)
  assert.notEqual(at, -1, `${marker} 블록이 있다`)
  const open = source.indexOf('{', at)
  let depth = 1
  let i = open + 1
  for (; depth; i += 1) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') depth -= 1
  }
  return source.slice(open + 1, i - 1)
}
const moving = blockAfter(css, '@media (prefers-reduced-motion: no-preference)')
const reduced = blockAfter(css, '@media (prefers-reduced-motion: reduce)')
const wideRows = css.slice(css.indexOf(reduced) + reduced.length)
const has = (source, selector) => new RegExp(`${selector.replace(/[.[\]()]/g, '\\$&')}(?![\\w-])`).test(source)

const SMALL = [
  '.button', '.ai-fab', '.main-nav .nav-link', '.seg__item', '.period-chip', '.ch-chip', '.ch-tab', '.icon-button',
  'button.post-reaction', '.post-pager__button', '.post-pager__number', '.form-sheet__close', '.item-sheet__close',
]
const WIDE = [
  '.latest-row', '.post-card', '.home-shortcut', '.ch-card--linked', '.watch-group__link', '.post-sheet__option',
  '.item-option', '.profile-menu__row',
]

describe('누름 반응', () => {
  it('작은 조작 요소는 0.95~0.98로 눌리고 길이는 0.1~0.16초다', () => {
    for (const sel of SMALL) assert.ok(has(moving, sel), `${sel}이 눌림 대상이다`)
    assert.match(moving, /:active:not\(:disabled, \[aria-disabled='true'\], :has\(:disabled\)\) \{\s*transform: scale\(var\(--motion-press-scale\)\);/)
    for (const name of ['--motion-press-scale', '--motion-press-scale-wide']) {
      const value = Number(css.match(new RegExp(`${name}: ([\\d.]+)`))[1])
      assert.ok(value >= 0.95 && value <= 0.98, `${name}=${value}`)
    }
    const duration = Number(css.match(/--motion-press-duration: ([\d.]+)s/)[1])
    assert.ok(duration >= 0.1 && duration <= 0.16)
    assert.doesNotMatch(css, /ease-in(?!-out)/)
  })

  it('전환은 :active 안에만 있어 떼면 바로 원래 크기다(선택 표시가 줄어든 크기를 재지 않는다)', () => {
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*transition:[^{}]*)\}/g)) {
      assert.match(selector, /:active/, `${selector.trim()}: ${body.trim()}`)
    }
  })

  it('넓은 줄·카드는 크기를 줄이지 않고 바탕색만 바꾼다', () => {
    for (const sel of WIDE) {
      assert.ok(has(wideRows, sel), `${sel}은 바탕색으로 알린다`)
      assert.ok(!has(moving, sel), `${sel}은 줄이지 않는다`)
    }
    assert.match(wideRows, /background-color: var\(--color-press\)/)
    assert.doesNotMatch(wideRows, /transform|scale|transition/)
  })

  it('움직임 줄이기에서는 크기·위치 변화 없이 옅어지기만 한다', () => {
    assert.doesNotMatch(reduced, /transform|scale\(|translate|transition|animation/)
    assert.match(reduced, /opacity: var\(--motion-press-opacity\)/)
    for (const sel of SMALL) assert.ok(has(reduced, sel), `${sel}`)
    assert.doesNotMatch(css.replace(moving, ''), /transform:/, '크기 변화는 no-preference 안에만 있다')
  })

  it('입력 칸·문장 속 링크는 대상이 아니다', () => {
    assert.doesNotMatch(css, /\b(input|textarea|select)\b[^,{]*:active|post-comment__mention|agreement-link|(^|[\s,(])a:active(?!\))/)
  })

  it('iOS Safari용 passive touchstart 듣기와 기본 눌림 표시 끄기', () => {
    const main = read('src/main.js')
    assert.match(main, /import '\.\/styles\/motion-press\.css'/)
    assert.match(main, /document\.addEventListener\('touchstart', \(\) => \{\}, \{ passive: true \}\)/)
    assert.match(css, /-webkit-tap-highlight-color: transparent/)
  })
})
