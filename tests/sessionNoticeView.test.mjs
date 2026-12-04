import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isLoginUnconfirmed } from '../src/auth/session.js'
import { describeSessionNotice } from '../src/auth/sessionNoticeView.js'

/**
 * SCRUM-23: 재발급 503 안내가 탭이 실제로 가진 상태와 어긋나지 않아야 한다.
 * 토큰이 없는 탭(첫 로딩 503)에 '로그인 상태 유지'를 말하면 머리글의 로그인 링크·로그인 필요 화면과 모순된다.
 */
describe('재발급 503 안내 문구', () => {
  const held = { kind: 'refresh-unavailable', cause: 'unavailable', retry: 'refresh', session: 'held' }
  const unconfirmed = { ...held, session: 'unconfirmed' }

  it('토큰이 없는 탭: 유지라고 단정하지 않고 확인 실패와 다시 시도를 안내한다', () => {
    const view = describeSessionNotice(unconfirmed)
    assert.equal(view.retry, '다시 시도')
    assert.match(view.text, /확인하지 못했습니다/)
    assert.match(view.text, /로그인하지 않은 상태로 표시/)
    assert.doesNotMatch(view.text, /유지/)
  })

  it('토큰을 가진 탭: 이 탭의 로그인을 그대로 두었다고만 알리고 서버 상태를 단정하지 않는다', () => {
    const view = describeSessionNotice(held)
    assert.equal(view.retry, '다시 시도')
    assert.match(view.text, /이 탭의 로그인은 그대로 두었습니다/)
    assert.doesNotMatch(view.text, /로그인 상태는 그대로 유지됩니다/)
  })

  it('session 표시가 없는 이전 형태의 안내는 토큰을 가진 탭 문구로 본다', () => {
    assert.equal(describeSessionNotice({ kind: 'refresh-unavailable', retry: 'refresh' }).text, describeSessionNotice(held).text)
  })
})

describe('isLoginUnconfirmed (화면의 로그인 필요 대신 확인 실패 표시)', () => {
  const unconfirmed = { kind: 'refresh-unavailable', cause: 'unavailable', retry: 'refresh', session: 'unconfirmed' }

  it('토큰 없는 탭의 503에서만 참이다', () => {
    assert.equal(isLoginUnconfirmed({ status: 'anonymous', notice: unconfirmed }), true)
    assert.equal(isLoginUnconfirmed({ status: 'anonymous', notice: { ...unconfirmed, session: 'held' } }), false)
    assert.equal(isLoginUnconfirmed({ status: 'authenticated', notice: unconfirmed }), false)
    assert.equal(isLoginUnconfirmed({ status: 'anonymous', notice: null }), false)
    assert.equal(isLoginUnconfirmed({ status: 'anonymous', notice: { kind: 'reauth-required', cause: 'uncertain-elsewhere' } }), false)
    assert.equal(isLoginUnconfirmed({ status: 'anonymous', notice: { kind: 'ended-elsewhere', cause: 'logged-out' } }), false)
    assert.equal(isLoginUnconfirmed(null), false)
  })
})
