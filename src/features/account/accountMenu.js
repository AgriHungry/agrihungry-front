import { badgeText } from '../notifications/notificationModel.js'

/**
 * 헤더 프로필 메뉴(SCRUM-113)의 표시 규칙. 화면(AccountMenu.vue)은 이 값을 그대로 그린다.
 * 항목은 이 순서다: 내 프로필 → 알림(읽지 않은 수) → 로그아웃. 구독 진입점(EXP-subscription)이 있으면 로그아웃 앞에 둔다.
 */

/** 프로필 버튼의 읽히는 이름. 읽지 않은 알림이 없으면 "내 메뉴"뿐이다. */
export function accountButtonLabel(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return '내 메뉴'
  return `내 메뉴, 읽지 않은 알림 ${count > 99 ? '99개 이상' : `${count}개`}`
}

/**
 * @param {{ unread?: number, loggingOut?: boolean, subscription?: { label: string, to: string } | null }} state
 * @returns {Array<{ key: string, label: string, to?: string, hint: string | null, disabled?: boolean }>}
 */
export function accountMenuItems({ unread = 0, loggingOut = false, subscription = null } = {}) {
  const badge = badgeText(unread)
  return [
    { key: 'profile', label: '내 프로필', to: '/profile', hint: null },
    { key: 'notifications', label: '알림', to: '/notifications', hint: badge ? `읽지 않음 ${badge}` : null },
    ...(subscription ? [{ key: 'subscription', label: subscription.label, to: subscription.to, hint: null }] : []),
    { key: 'logout', label: loggingOut ? '로그아웃 중…' : '로그아웃', hint: null, disabled: loggingOut },
  ]
}

/**
 * 메뉴 안 키보드 이동(WAI-ARIA 메뉴 버튼 패턴). 위·아래 화살표는 끝에서 반대쪽으로 돌아가고, Home·End는 처음·끝이다.
 * 이동하는 키가 아니면 null.
 */
export function nextMenuIndex(key, index, count) {
  if (!(count > 0)) return null
  if (key === 'ArrowDown') return (index + 1) % count
  if (key === 'ArrowUp') return (index - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/** 프로필 이미지 주소. 문자열이 아니거나 비어 있으면 null(기본 사람 아이콘). */
export function avatarSrc(profile) {
  const url = profile?.profileImageUrl
  return typeof url === 'string' && url.trim() ? url : null
}
