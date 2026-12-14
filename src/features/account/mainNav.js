/**
 * 주요 메뉴(SCRUM-113·128): 홈·가격·게시판·챌린지·프로필. 챌린지는 스위치(VITE_CHALLENGE)가 켜졌을 때만 있다.
 * 알림은 주요 메뉴에 없다(헤더 프로필 메뉴에 있다).
 */
export const BASE_NAV_ITEMS = Object.freeze([
  { to: '/', label: '홈', home: true, icon: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10' },
  { to: '/prices', label: '가격', icon: 'M3 3v18h18M19 9l-5 5-4-4-3 3' },
  { to: '/board', label: '게시판', icon: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' },
])

// 다른 회원의 프로필(/members/…)도 프로필 메뉴에 속한다(시안 D1~D6이 한 메뉴).
export const PROFILE_NAV_ITEM = Object.freeze({
  to: '/profile',
  label: '프로필',
  also: ['/members'],
  icon: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
})

export const CHALLENGE_NAV_ITEM = Object.freeze({
  to: '/challenges',
  label: '챌린지',
  icon: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7',
})

export const mainNavItems = (challengeEnabled) => [...BASE_NAV_ITEMS, ...(challengeEnabled ? [CHALLENGE_NAV_ITEM] : []), PROFILE_NAV_ITEM]
