// SCRUM-148: 댓글 본문 안의 @닉네임을 링크 조각으로 나누고, 본문에서 못 찾은 언급만 "언급:" 줄에 남긴다.
// 찾는 규칙은 입력 쪽(buildCommentBody)과 같은 모듈(reactionContract.js)의 MENTION_TAIL·닉네임 매칭을 쓴다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { buildCommentBody, splitCommentContent } from '../src/features/posts/reactionContract.js'

const A = { memberId: 1, nickname: '김' }
const B = { memberId: 2, nickname: '김씨' }
const T = (text) => ({ type: 'text', text })
const M = (nick, memberId) => ({ type: 'mention', text: `@${nick}`, memberId })
const join = (parts) => parts.map((p) => p.text).join('')

describe('splitCommentContent', () => {
  it('언급 하나', () => {
    const r = splitCommentContent('안녕 @농부 반가워', [{ memberId: 7, nickname: '농부' }])
    assert.deepEqual(r.parts, [T('안녕 '), M('농부', 7), T(' 반가워')])
    assert.deepEqual(r.unmatched, [])
  })
  it('여러 명', () => {
    const r = splitCommentContent('@가 와 @나', [{ memberId: 1, nickname: '가' }, { memberId: 2, nickname: '나' }])
    assert.deepEqual(r.parts, [M('가', 1), T(' 와 '), M('나', 2)])
  })
  it('같은 회원이 여러 번 나오면 모두 링크', () => {
    const r = splitCommentContent('@가 @가 @가', [{ memberId: 1, nickname: '가' }])
    assert.equal(r.parts.filter((p) => p.type === 'mention').length, 3)
    assert.deepEqual(r.unmatched, [])
  })
  it('앞부분이 겹치는 닉네임은 긴 쪽을 먼저 맞춘다', () => {
    const r = splitCommentContent('@김씨 그리고 @김 님', [A, B])
    assert.deepEqual(r.parts, [M('김씨', 2), T(' 그리고 '), M('김', 1), T(' 님')])
    // 입력 쪽 규칙과 같다: `@김씨`에서 김만 선택했다면 '씨'는 호칭이라 `@김`+'씨'로 본다
    assert.deepEqual(splitCommentContent('@김씨', [A]).parts, [M('김', 1), T('씨')])
  })
  it('토큰 뒤에 닉네임 글자가 이어지면 언급이 아니다', () => {
    const r = splitCommentContent('@김치 먹자', [A])
    assert.deepEqual(r.parts, [T('@김치 먹자')])
    assert.deepEqual(r.unmatched, [A])
  })
  it('mentions에 없는 @글자는 일반 글자', () => {
    const r = splitCommentContent('@없음 과 @가', [{ memberId: 1, nickname: '가' }])
    assert.deepEqual(r.parts, [T('@없음 과 '), M('가', 1)])
  })
  it('탈퇴 회원(memberId null)은 같은 글자 조각이고 링크 대상이 없다', () => {
    const r = splitCommentContent('@탈퇴한 회원 님', [{ memberId: null, nickname: '탈퇴한 회원' }])
    assert.deepEqual(r.parts, [M('탈퇴한 회원', null), T(' 님')])
    assert.deepEqual(r.unmatched, [])
  })
  it('닉네임이 바뀌어 본문에 없는 언급은 남는 목록으로', () => {
    const renamed = { memberId: 9, nickname: '새이름' }
    const r = splitCommentContent('@옛이름 안녕 @가', [{ memberId: 1, nickname: '가' }, renamed])
    assert.deepEqual(r.parts, [T('@옛이름 안녕 '), M('가', 1)])
    assert.deepEqual(r.unmatched, [renamed])
  })
  it('줄바꿈·공백을 그대로 보존한다', () => {
    const content = '첫줄\n\n  @가  \n끝'
    const r = splitCommentContent(content, [{ memberId: 1, nickname: '가' }])
    assert.equal(join(r.parts), content)
    assert.deepEqual(r.parts, [T('첫줄\n\n  '), M('가', 1), T('  \n끝')])
  })
  it('mentions가 비어 있으면 본문 전체가 글자 하나', () => {
    assert.deepEqual(splitCommentContent('@가 안녕', []), { parts: [T('@가 안녕')], unmatched: [] })
    assert.deepEqual(splitCommentContent('', []), { parts: [], unmatched: [] })
  })
  it('HTML처럼 보이는 글자는 글자 그대로 나온다', () => {
    const r = splitCommentContent('<b>@a</b> <script>x</script>', [{ memberId: 3, nickname: 'a' }])
    assert.equal(join(r.parts), '<b>@a</b> <script>x</script>')
    assert.deepEqual(r.parts, [T('<b>'), M('a', 3), T('</b> <script>x</script>')])
    assert.ok(r.parts.every((p) => p.type === 'text' || p.text === '@a'))
  })
  it('조사·호칭은 언급 조각 밖의 글자로 남고, 어떤 경우에도 조각을 이으면 원문과 같다', () => {
    const r = splitCommentContent('@가님께서 보셨나요 @가는', [{ memberId: 1, nickname: '가' }])
    assert.deepEqual(r.parts, [M('가', 1), T('님께서 보셨나요 '), M('가', 1), T('는')])
    for (const c of ['a@가', '@@가', '@', '@가@가', '이메일 x@가.com']) {
      assert.equal(join(splitCommentContent(c, [{ memberId: 1, nickname: '가' }]).parts), c)
    }
  })
  it('입력 쪽 buildCommentBody와 같은 규칙: 언급으로 보내진 회원은 표시에서도 찾는다', () => {
    const selected = [A, B]
    for (const content of ['@김씨', '@김', '@김치', '@김씨는 @김이', 'x@김 y', '@김씨들', '@김.', '@김-']) {
      const sent = new Set(buildCommentBody(content, selected).mentionMemberIds ?? [])
      const shown = new Set(
        splitCommentContent(content, selected).parts.filter((p) => p.type === 'mention').map((p) => p.memberId),
      )
      assert.deepEqual([...shown].sort(), [...sent].sort(), content)
    }
  })
})

describe('댓글 화면 연결', () => {
  const comments = readFileSync(new URL('../src/components/board/PostComments.vue', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8')
  it('v-html을 쓰지 않고 삭제·수정 화면은 그대로다', () => {
    assert.doesNotMatch(comments, /v-html/)
    assert.match(comments, /<template v-if="c\.deleted">\s*<p class="muted">삭제된 댓글입니다\.<\/p>/)
  })
  it('언급 링크: 브랜드 초록, 밑줄 없음, hover·focus에 밑줄, 색은 토큰', () => {
    const rule = css.slice(css.indexOf('.post-comment .post-comment__mention {'))
    const block = rule.slice(0, rule.indexOf('}'))
    assert.match(block, /color: var\(--color-primary\)/)
    assert.match(block, /text-decoration: none/)
    assert.match(rule, /@media \(hover: hover\) \{\s*\.post-comment a\.post-comment__mention:hover \{\s*text-decoration: underline/)
    assert.match(rule, /\}\s*\.post-comment a\.post-comment__mention:focus-visible \{\s*text-decoration: underline/)
    assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
  })

  // 언급·닉네임·수정하기의 영역은 줄 사이 간격을 나눠 쓴다. 값이 바뀌면 겹치지 않는지 다시 계산한다(SCRUM-170).
  it('누르는 영역: 닉네임·언급·수정하기가 각각 32px이고 서로 겹치지 않는다', () => {
    const text = css.replace(/\r\n/g, '\n')
    const block = (selector) => {
      const at = text.indexOf(`\n${selector} {`)
      assert.ok(at >= 0, selector)
      return text.slice(at, text.indexOf('\n}', at))
    }
    const px = (selector, pattern) => block(selector).match(pattern).slice(1).map(Number)

    const [up, down] = px('.post-comments .post-comment__author', /padding-block: (\d+)px (\d+)px/)
    const [bodyGap] = px('.post-comment .post-comment__body', /margin-top: (\d+)px/)
    const [actionGap] = px('.post-comment__actions', /margin-top: (\d+)px/)
    const [actionUp, , actionDown] = px('.post-comment__action::after', /inset: -(\d+)px -(\d+)px -(\d+)px/)
    const [mention] = px('.post-comment a.post-comment__mention::after,\n.post-comment__mentions a::after', /height: (\d+)px/)
    const [lineGap] = px('.post-comment .post-comment__mentions', /margin-top: (\d+)px/)
    const [line] = px('.post-comment .post-comment__mentions', /line-height: (\d+)px/)
    const [metaLine] = px('.post-comment .post-comment__meta', /line-height: (\d+)px/)
    const [actionLine] = px('.post-comment__actions .post-comment__action', /line-height: (\d+)px/)
    const [padding] = px('.post-comment', /padding-bottom: (\d+)px/)
    const [between] = px('.post-comment-list', /gap: (\d+)px/)
    const BODY_LINE = 14 * 1.4
    const overBody = (mention - BODY_LINE) / 2
    const overLine = (mention - line) / 2

    assert.ok(up + metaLine + down >= 32, '닉네임 높이')
    assert.ok(actionUp + actionLine + actionDown >= 32, '수정하기 높이')
    assert.ok(mention >= 32, '언급 높이')
    assert.ok(down + overBody <= bodyGap, '닉네임과 본문 언급')
    assert.ok(overBody + actionUp <= actionGap, '본문 언급과 수정하기')
    assert.ok(overLine + actionUp <= actionGap, '"언급:" 줄과 수정하기')
    assert.ok(overBody + overLine <= lineGap, '본문 언급과 "언급:" 줄')
    assert.ok(actionDown + up <= padding + 1 + between, '위 댓글의 수정하기와 아래 닉네임')
  })
})
