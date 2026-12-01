import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isApiError } from '../src/api/ApiError.js'
import {
  LINK_MESSAGES,
  badgeText,
  bellLabel,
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
    assert.deepEqual(item.target, { type: 'POST', postId: 101, commentId: 501 })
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
    assert.deepEqual(normalizeTarget({ type: 'POST', postId: 3 }), { type: 'POST', postId: 3, commentId: null })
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

describe('이동 대상 (실제 없는 상세 경로를 만들지 않는다)', () => {
  it('기본 연결표에는 게시글·회원 상세 화면이 없으므로 이동하지 않고 안내한다', () => {
    const link = resolveNotificationLink(normalizeNotification(base))
    assert.equal(link.status, 'unsupported')
    assert.equal(link.message, LINK_MESSAGES.unsupported)
    assert.equal('to' in link, false)
  })
  it('대상이 없으면(target null·탈퇴 회원) missing 안내', () => {
    const link = resolveNotificationLink(normalizeNotification({ ...base, target: null }))
    assert.equal(link.status, 'missing')
  })
  it('화면이 생기면 앱 안 위치만 허용하고 외부 URL·문자열은 거부한다', () => {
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
    assert.equal(bellLabel(0), '알림')
    assert.equal(bellLabel(3), '알림, 읽지 않은 알림 3개')
    assert.equal(bellLabel(150), '알림, 읽지 않은 알림 99개 이상')
  })
  it('시각은 KST로 표시', () => {
    assert.match(formatNotificationTime('2026-11-20T06:01:00Z'), /11월 20일.*15:01/)
    assert.equal(formatNotificationTime('x'), '')
  })
})
