import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/**
 * SCRUM-86 3단계(다): 인증·프로필·알림 화면 회귀 테스트 (소스 확인). 실제 폭별 측정은 브라우저로 따로 한다(인수 기록).
 */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
const list = read('src/components/board/PostRows.vue') // 프로필 글 목록도 게시판의 줄을 쓴다 (SCRUM-134)
const auth = css.slice(css.indexOf('/* A1·A2·A5 인증'), css.indexOf('/* session notice */'))
const profile = css.slice(css.indexOf('/* D 프로필'), css.indexOf('/* 터치 영역'))

describe('프로필 글 카드', () => {
  const start = list.indexOf('<li v-for="post in posts"')
  const card = list.slice(start, list.indexOf('</li>', start))

  it('프로필 글 목록은 게시판과 같은 PostRows를 그린다', () => {
    assert.match(read('src/components/profile/ProfilePostList.vue'), /<PostRows :posts="result\.content" \/>/)
  })

  it('카드 안의 링크는 제목 하나뿐이고 이름은 글 제목이다 (작성자는 글자로만 보인다)', () => {
    assert.equal((card.match(/<RouterLink/g) ?? []).length, 1)
    assert.doesNotMatch(card, /<a[\s>]|<button/)
    assert.match(card, /class="post-card__title"[\s\S]*?>\s*\{\{ post\.title \}\}\s*<\/RouterLink>/)
  })

  it('제목 링크를 카드 크기로 늘리고 링크 자체도 52px 이상이다 (게시판과 같은 방식, .profile-tabs 안으로 한정)', () => {
    assert.match(profile, /\.profile-tabs \.post-list \.post-card \{[^}]*position: relative/)
    assert.match(profile, /\.profile-tabs \.post-list \.post-card__title::after \{[^}]*position: absolute;[^}]*inset: 0/)
    assert.match(profile, /\.profile-tabs \.post-list \.post-card__title \{[^}]*min-height: var\(--touch-min\)/)
  })

  it('게시판 규칙(C 게시판 블록)은 이 작업에서 .profile-tabs를 끌어들이지 않는다', () => {
    const board = css.slice(css.indexOf('/* C 게시판 (SCRUM-31'), css.indexOf('/* D 프로필'))
    assert.doesNotMatch(board, /profile-tabs/)
  })
})

describe('색은 base.css 변수만 쓴다', () => {
  it('인증·프로필 CSS 블록과 알림 화면에는 #hex·rgb 색이 없다', () => {
    assert.ok(auth.length > 3000 && profile.length > 3000, '블록을 찾지 못함')
    assert.doesNotMatch(auth, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    assert.doesNotMatch(profile, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    const notifications = read('src/views/notifications/NotificationsView.vue')
    assert.doesNotMatch(notifications.slice(notifications.indexOf('<style')), /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
  })
})

describe('동작 계약은 그대로', () => {
  it('비밀번호 입력칸의 자동완성 속성이 유지된다', () => {
    assert.match(read('src/views/auth/LoginView.vue'), /autocomplete="current-password"/)
    assert.match(read('src/views/auth/SignupView.vue'), /autocomplete="new-password"/)
    const change = read('src/views/profile/PasswordChangeView.vue')
    assert.match(change, /autocomplete: 'current-password'/)
    assert.equal((change.match(/autocomplete: 'new-password'/g) ?? []).length, 2)
  })

  it('프로필 수정·사진 영역은 수정 상태에서만 만들어진다 (닫으면 입력과 사진 선택이 버려진다)', () => {
    const panel = read('src/components/profile/MyProfilePanel.vue')
    assert.match(panel, /<section v-if="editing" class="profile-editor"[^>]*>[\s\S]*<ProfileImageSection[\s\S]*<ProfileEditForm[\s\S]*<\/section>\s*<ProfileSummary v-else/)
  })
})
