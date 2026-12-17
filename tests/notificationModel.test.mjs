import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { isApiError } from '../src/api/ApiError.js'
import {
  LINK_MESSAGES,
  badgeText,
  formatNotificationTime,
  normalizeNotification,
  normalizeNotificationPage,
  normalizeTarget,
  parseUnreadCount,
  resolveNotificationLink,
} from '../src/features/notifications/notificationModel.js'

/** SCRUM-50 알림 응답 해석·표시 규칙 (API v2 §6, BE dev 7da2e6e 형태) */
const base = {
  notificationId: 900,
  type: 'MENTION',
  actor: { memberId: 5, nickname: '초보농부', profileImageUrl: null, withdrawn: false },
  target: { type: 'POST', postId: 101, commentId: 501 },
  message: '초보농부님이 댓글에서 회원님을 언급했어요.',
  read: false,
  createdAt: '2026-11-20T15:01:00+09:00',
}

describe('normalizeNotification', () => {
  it('명세 예시를 그대로 받는다', () => {
    const item = normalizeNotification(base)
    assert.equal(item.notificationId, 900)
    assert.deepEqual(item.target, { type: 'POST', postId: 101, commentId: 501, commentDeleted: false })
    assert.equal(item.message, base.message)
    assert.equal(item.read, false)
  })

  it('식별자·읽음·시각이 계약과 다르면 제외(null)', () => {
    assert.equal(normalizeNotification({ ...base, notificationId: '900' }), null)
    assert.equal(normalizeNotification({ ...base, notificationId: 0 }), null)
    assert.equal(normalizeNotification({ ...base, read: 'false' }), null)
    assert.equal(normalizeNotification({ ...base, createdAt: 'yesterday' }), null)
    assert.equal(normalizeNotification(null), null)
  })

  it('서버 문구가 없으면 종류별 문구, 탈퇴 actor는 "탈퇴한 회원"', () => {
    const withdrawn = normalizeNotification({
      ...base,
      type: 'FOLLOW',
      message: '',
      actor: { memberId: null, nickname: '탈퇴한 회원', profileImageUrl: null, withdrawn: true },
      target: { type: 'MEMBER', memberId: null },
    })
    assert.equal(withdrawn.message, '탈퇴한 회원님이 회원님을 팔로우했어요.')
    assert.equal(withdrawn.target, null, '탈퇴 회원 FOLLOW의 memberId:null → 대상 없음')
    assert.equal(normalizeNotification({ ...base, type: 'NEW_KIND', message: null }).message, '새 알림이 있어요.')
  })

  it('target 형식 검증: null·알 수 없는 종류·ID 누락은 null', () => {
    assert.equal(normalizeTarget(null), null)
    assert.equal(normalizeTarget({ type: 'POST', postId: null }), null)
    assert.equal(normalizeTarget({ type: 'URL', href: 'https://evil.example' }), null)
    assert.deepEqual(normalizeTarget({ type: 'POST', postId: 3 }), { type: 'POST', postId: 3, commentId: null, commentDeleted: false })
  })
  it('commentDeleted는 true일 때만 보존하고, 키 없음(옛 응답)·그 밖의 값은 false', () => {
    const live = { type: 'POST', postId: 3, commentId: 9, commentDeleted: false }
    assert.deepEqual(normalizeTarget(live), live)
    assert.deepEqual(normalizeTarget({ type: 'POST', postId: 3, commentId: null, commentDeleted: true }), {
      type: 'POST', postId: 3, commentId: null, commentDeleted: true,
    })
    for (const odd of ['true', 1, null, undefined]) {
      assert.equal(normalizeTarget({ type: 'POST', postId: 3, commentId: 9, commentDeleted: odd }).commentDeleted, false, String(odd))
    }
    assert.equal(normalizeTarget({ type: 'POST', postId: 3, commentId: 9 }).commentDeleted, false)
  })
})

describe('응답 형식', () => {
  it('N-1 content가 배열이 아니면 parse 오류, 잘못된 항목은 걸러낸다', () => {
    assert.throws(() => normalizeNotificationPage({ items: [] }), (e) => isApiError(e) && e.kind === 'parse')
    const page = normalizeNotificationPage({ content: [base, { bad: true }], nextCursor: null })
    assert.equal(page.content.length, 1)
  })
  it('N-2 count는 0 이상 정수만', () => {
    assert.equal(parseUnreadCount({ count: 0 }), 0)
    for (const bad of [{ count: -1 }, { count: 1.5 }, { count: '3' }, null]) {
      assert.throws(() => parseUnreadCount(bad), (e) => isApiError(e) && e.kind === 'parse')
    }
  })
})

describe('이동 대상 (앱 안 라우트만 만든다)', () => {
  const linkOf = (type, target) => resolveNotificationLink(normalizeNotification({ ...base, type, target }))

  it('게시글 대상(댓글·언급·새 글)은 게시글 상세로 간다. commentId는 위치에 싣지 않는다', () => {
    for (const [type, target] of [
      ['COMMENT', { type: 'POST', postId: 101, commentId: 501 }],
      ['MENTION', { type: 'POST', postId: 101, commentId: 501 }],
      ['FOLLOWING_POST', { type: 'POST', postId: 101 }],
    ]) {
      assert.deepEqual(linkOf(type, target), { status: 'available', to: { name: 'post-detail', params: { postId: 101 } } }, type)
    }
  })
  it('팔로우 대상은 회원 프로필로 간다', () => {
    assert.deepEqual(linkOf('FOLLOW', { type: 'MEMBER', memberId: 5 }), {
      status: 'available',
      to: { name: 'member-profile', params: { memberId: 5 } },
    })
  })
  it('형식에 맞지 않는 ID는 연결하지 않는다', () => {
    for (const bad of [null, 0, -1, 1.5, '101', 'https://evil.example', Number.MAX_SAFE_INTEGER + 2]) {
      for (const link of [linkOf('COMMENT', { type: 'POST', postId: bad }), linkOf('FOLLOW', { type: 'MEMBER', memberId: bad })]) {
        assert.equal(link.status, 'missing', String(bad))
        assert.equal('to' in link, false)
      }
    }
    // 안전한 정수지만 라우트 형식(15자리)을 넘는 값
    for (const link of [linkOf('COMMENT', { type: 'POST', postId: 1e15 }), linkOf('FOLLOW', { type: 'MEMBER', memberId: 1e15 })]) {
      assert.equal(link.status, 'unsupported')
      assert.equal(link.message, LINK_MESSAGES.unsupported)
      assert.equal('to' in link, false)
    }
    assert.equal(linkOf('COMMENT', { type: 'POST', postId: 1e15 - 1 }).status, 'available')
  })
  it('연결표의 라우트 이름·ID 형식은 라우터 정의와 같다', () => {
    const router = readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
    for (const [path, name] of [
      [String.raw`'/board/posts/:postId([1-9]\\d{0,14})'`, 'post-detail'],
      [String.raw`'/members/:memberId([1-9]\\d{0,14})'`, 'member-profile'],
    ]) {
      const at = router.indexOf(`path: ${path},`)
      assert.ok(at >= 0, path)
      assert.match(router.slice(at, at + 200), new RegExp(`name: '${name}'`))
    }
  })
  it('글이 삭제돼 target이 null이면 COMMENT·MENTION·FOLLOWING_POST는 "삭제된 글입니다."', () => {
    for (const type of ['COMMENT', 'MENTION', 'FOLLOWING_POST']) {
      assert.deepEqual(linkOf(type, null), { status: 'missing', message: '삭제된 글입니다.' }, type)
    }
  })
  it('탈퇴한 회원의 FOLLOW는 탈퇴 안내, 알 수 없는 종류는 공통 문구', () => {
    for (const target of [null, { type: 'MEMBER', memberId: null }]) {
      const link = linkOf('FOLLOW', target)
      assert.equal(link.status, 'missing')
      assert.equal(link.message, LINK_MESSAGES.memberWithdrawn)
      assert.match(link.message, /탈퇴한 회원/)
    }
    assert.deepEqual(linkOf('SOMETHING_NEW', null), { status: 'missing', message: LINK_MESSAGES.missing })
  })
  it('댓글만 삭제된 COMMENT·MENTION은 글 상세로 이동하고 "삭제된 댓글입니다." 안내를 싣는다', () => {
    for (const type of ['COMMENT', 'MENTION']) {
      assert.deepEqual(linkOf(type, { type: 'POST', postId: 101, commentId: null, commentDeleted: true }), {
        status: 'available',
        to: { name: 'post-detail', params: { postId: 101 } },
        notice: '삭제된 댓글입니다.',
      }, type)
    }
  })
  it('댓글이 살아 있거나 옛 응답(commentDeleted 키 없음)이면 안내 없이 이동한다', () => {
    for (const target of [
      { type: 'POST', postId: 101, commentId: 501, commentDeleted: false },
      { type: 'POST', postId: 101, commentId: 501 },
      { type: 'POST', postId: 101 },
    ]) {
      const link = linkOf('COMMENT', target)
      assert.equal(link.status, 'available')
      assert.equal('notice' in link, false)
    }
  })
  it('연결표는 앱 안 위치만 허용하고 외부 URL·문자열은 거부한다', () => {
    const item = normalizeNotification(base)
    const ok = resolveNotificationLink(item, { post: (postId) => ({ name: 'post-detail', params: { postId } }) })
    assert.deepEqual(ok, { status: 'available', to: { name: 'post-detail', params: { postId: 101 } } })
    for (const bad of ['https://evil.example/posts/101', { path: '//evil.example' }, { path: 'posts/101' }, null]) {
      assert.equal(resolveNotificationLink(item, { post: () => bad }).status, 'unsupported')
    }
  })
})

describe('표시', () => {
  it('배지·접근성 이름', () => {
    assert.equal(badgeText(0), null)
    assert.equal(badgeText(7), '7')
    assert.equal(badgeText(100), '99+')
  })
  it('시각은 KST로 표시', () => {
    assert.match(formatNotificationTime('2026-11-20T06:01:00Z'), /11월 20일.*15:01/)
    assert.equal(formatNotificationTime('x'), '')
  })
})
