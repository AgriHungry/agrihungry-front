import { createRouter, createWebHistory } from 'vue-router'
/* global __AGRIHUNGRY_DEV_SERVER__ */
import { env, mockEntryPath } from '@/config/env'
import { authSession } from '@/auth/appSession'
import { installAuthGuard } from '@/auth/routeGuard'
import HomeView from '@/views/home/HomeView.vue'
import { redirectBoardSearch } from '@/features/search/searchRoutes'
import { setGuardWaiting } from './guardStatus'
import { scrollPosition } from './scrollBehavior'
import { subscriptionRoutes } from './subscriptionRoutes'
import { hasPendingResult, hasUnsavedInput } from './unsavedInput'

// 시행 전인 가입 문서는 탭 제목에도 남긴다
const legalTitleSuffix = (version) => (env.signupBundles.find((bundle) => bundle.version === version).inForce ? '' : ' (시행 전)')

/**
 * A–E 기능군의 대표 진입 라우트.
 * 실제 기능은 후속 Task에서 각 view에 연결한다.
 */
const routes = [
  // A. 가입/로그인
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/auth/LoginView.vue'),
    meta: { title: '로그인', group: 'A', guestOnly: true, focused: true },
  },
  // SCRUM-28: 소셜 로그인 콜백 (A-8의 FE 도착 화면, 로그인 불필요). BE OAUTH_FE_CALLBACK_URL의 경로와 같아야 한다.
  {
    path: '/auth/oauth/callback',
    name: 'oauth-callback',
    component: () => import('@/views/auth/OAuthCallbackView.vue'),
    meta: { title: '소셜 로그인', group: 'A' },
  },
  // SCRUM-28: 소셜 최초 가입(A-9, 필요하면 A-13·A-14). 콜백 화면이 NEED_PROFILE·NEED_EMAIL_VERIFICATION일 때 온다. 로그인한 탭에는 가입 화면과 같이 보이지 않는다.
  {
    path: '/auth/oauth/signup',
    name: 'social-signup',
    component: () => import('@/views/auth/SocialSignupView.vue'),
    meta: { title: '소셜 계정으로 가입', group: 'A', guestOnly: true, focused: true },
  },
  {
    path: '/signup',
    name: 'signup',
    component: () => import('@/views/auth/SignupView.vue'),
    meta: { title: '회원가입', group: 'A', guestOnly: true, focused: true },
  },
  // SCRUM-28: 비밀번호 찾기·재설정(A-10~A-12). VITE_PASSWORD_RESET=true일 때만 등록한다: 꺼져 있으면 이 주소는 "페이지를 찾을 수 없음"이다.
  ...(env.passwordReset
    ? [
        {
          path: '/password-reset',
          name: 'password-reset',
          component: () => import('@/views/auth/PasswordResetView.vue'),
          meta: { title: '비밀번호 찾기', group: 'A', guestOnly: true, focused: true },
        },
      ]
    : []),
  // SCRUM-28: 소셜 탈퇴 재인증의 복귀 주소(M-16 → FE). VITE_SOCIAL_WITHDRAWAL=true일 때만 등록한다: 꺼져 있으면 "페이지를 찾을 수 없음"이다.
  // BE OAUTH_WITHDRAWAL_REAUTH_FE_CALLBACK_URL의 경로와 같아야 한다. 로그인이 풀렸어도 로그인 화면으로 보내지 않는다(새 로그인은 확인 기록과 맞지 않는다).
  ...(env.socialWithdrawal
    ? [
        {
          path: '/auth/oauth/reauth',
          name: 'withdrawal-reauth-callback',
          component: () => import('@/views/profile/WithdrawalReauthView.vue'),
          meta: { title: '탈퇴 본인 확인', group: 'D', focused: true },
        },
      ]
    : []),
  // SCRUM-21·141·144: 가입 문서 v1·v2·v3 (로그인 불필요). 버전마다 경로를 새로 만들고 시행한 원문은 바꾸지 않는다.
  // 시행 전에도 이 경로로 누구나 열 수 있다. 가입 화면은 설정 전에는 연결하지 않는다 (docs/signup-document-consent.md).
  {
    path: '/legal/v1/terms',
    name: 'legal-terms',
    component: () => import('@/views/legal/LegalDocumentView.vue'),
    meta: { title: `서비스 이용약관${legalTitleSuffix('v1')}`, group: 'A', version: 'v1', document: 'terms', focused: true },
  },
  {
    path: '/legal/v1/privacy',
    name: 'legal-privacy',
    component: () => import('@/views/legal/LegalDocumentView.vue'),
    meta: { title: `개인정보 처리방침${legalTitleSuffix('v1')}`, group: 'A', version: 'v1', document: 'privacy', focused: true },
  },
  {
    path: '/legal/v2/terms',
    name: 'legal-v2-terms',
    component: () => import('@/views/legal/LegalDocumentView.vue'),
    meta: { title: `서비스 이용약관${legalTitleSuffix('v2')}`, group: 'A', version: 'v2', document: 'terms', focused: true },
  },
  {
    path: '/legal/v2/privacy',
    name: 'legal-v2-privacy',
    component: () => import('@/views/legal/LegalDocumentView.vue'),
    meta: { title: `개인정보 처리방침${legalTitleSuffix('v2')}`, group: 'A', version: 'v2', document: 'privacy', focused: true },
  },
  {
    path: '/legal/v3/terms',
    name: 'legal-v3-terms',
    component: () => import('@/views/legal/LegalDocumentView.vue'),
    meta: { title: `서비스 이용약관${legalTitleSuffix('v3')}`, group: 'A', version: 'v3', document: 'terms', focused: true },
  },
  {
    path: '/legal/v3/privacy',
    name: 'legal-v3-privacy',
    component: () => import('@/views/legal/LegalDocumentView.vue'),
    meta: { title: `개인정보 처리방침${legalTitleSuffix('v3')}`, group: 'A', version: 'v3', document: 'privacy', focused: true },
  },
  // B. 홈/가격
  {
    path: '/',
    name: 'home',
    component: HomeView,
    meta: { title: '홈', group: 'B' },
  },
  {
    path: '/prices',
    name: 'prices',
    component: () => import('@/views/home/PricesView.vue'),
    meta: { title: '가격', group: 'B' },
  },
  // SCRUM-109: AI 농사 도우미(AI-1~AI-3). VITE_AI_CHAT=true일 때만 등록한다: 꺼져 있으면 "페이지를 찾을 수 없음"이다.
  // 회원 전용이지만 가드로 바로 보내지 않고 화면이 로그인 안내(시안 AI-M8)를 보인 뒤 redirect로 돌아온다.
  ...(env.aiChat
    ? [
        {
          path: '/ai',
          name: 'ai-chat',
          component: () => import('@/views/ai/AiChatView.vue'),
          meta: { title: 'AI 농사 도우미', group: 'B', focused: true },
        },
      ]
    : []),
  // SCRUM-113·114: 챌린지(목록·상세·등록). VITE_CHALLENGE=true일 때만 등록한다: 꺼져 있으면 모두 "페이지를 찾을 수 없음"이다.
  // 등록(/challenges/new)은 관리자 전용이다: 로그인이 필요하고(가드), 관리자가 아니면 화면이 권한 안내만 보인다. 고정 경로가 :challengeId보다 먼저다.
  ...(env.challenge
    ? [
        {
          path: '/challenges',
          name: 'challenges',
          component: () => import('@/views/challenges/ChallengesView.vue'),
          meta: { title: '챌린지', group: 'B' },
        },
        {
          path: '/challenges/new',
          name: 'challenge-new',
          component: () => import('@/views/challenges/ChallengeFormView.vue'),
          meta: { title: '챌린지 등록', group: 'B', requiresAuth: true, focused: true },
        },
        {
          path: '/challenges/:challengeId([1-9]\\d{0,14})',
          name: 'challenge-detail',
          component: () => import('@/views/challenges/ChallengeDetailView.vue'),
          meta: { title: '챌린지', group: 'B', focused: true, tabBar: true },
        },
      ]
    : []),
  // SCRUM-119: 출하 전 시세 지켜보기(WG-1~WG-8). VITE_SHIPMENT_WATCH=true일 때만 등록한다: 꺼져 있으면 모두 "페이지를 찾을 수 없음"이다.
  // 모든 API가 회원 전용이라 두 경로 모두 로그인이 필요하다(가드가 /login?redirect=로 보낸다). groupId는 1 이상 정수만.
  ...(env.shipmentWatch
    ? [
        {
          path: '/watch',
          name: 'watch-groups',
          component: () => import('@/views/watch/WatchGroupsView.vue'),
          meta: { title: '출하 지켜보기', group: 'B', requiresAuth: true, focused: true, tabBar: true },
        },
        {
          path: '/watch/:groupId([1-9]\\d{0,14})',
          name: 'watch-group',
          component: () => import('@/views/watch/WatchGroupDetailView.vue'),
          meta: { title: '관찰 그룹', group: 'B', requiresAuth: true, focused: true, tabBar: true },
        },
      ]
    : []),
  // C. 게시판
  {
    path: '/board',
    name: 'board',
    component: () => import('@/views/board/BoardView.vue'),
    meta: { title: '게시판', group: 'C' },
  },
  // SCRUM-31: 상세(P-2)·작성(P-4)·수정(P-5). postId는 1 이상 정수만(그 외는 404 화면), 안전한 정수 범위 안.
  {
    path: '/board/new',
    name: 'post-new',
    component: () => import('@/views/board/PostFormView.vue'),
    meta: { title: '글쓰기', group: 'C', requiresAuth: true, focused: true },
  },
  {
    path: '/board/posts/:postId([1-9]\\d{0,14})',
    name: 'post-detail',
    component: () => import('@/views/board/PostDetailView.vue'),
    meta: { title: '게시글', group: 'C', focused: true, tabBar: true },
  },
  {
    path: '/board/posts/:postId([1-9]\\d{0,14})/edit',
    name: 'post-edit',
    component: () => import('@/views/board/PostFormView.vue'),
    meta: { title: '글 수정', group: 'C', requiresAuth: true, focused: true },
  },
  // SCRUM-132: 검색(P-1 keyword, 로그인 불필요). 767px 이하의 머리는 검색 입력 줄이 대신하고, 하단 탭은 결과에만 있다(App.vue).
  {
    path: '/search',
    name: 'search',
    component: () => import('@/views/search/SearchView.vue'),
    meta: { title: '검색', group: 'C' },
  },
  // D. 프로필
  {
    path: '/profile',
    name: 'profile',
    component: () => import('@/views/profile/ProfileView.vue'),
    meta: { title: '프로필', group: 'D', requiresAuth: true },
  },
  // SCRUM-28: D5 비밀번호 변경(M-5)
  {
    path: '/profile/password',
    name: 'profile-password',
    component: () => import('@/views/profile/PasswordChangeView.vue'),
    meta: { title: '비밀번호 변경', group: 'D', requiresAuth: true, focused: true },
  },
  // SCRUM-89: D6 회원 탈퇴(M-6). 로그인 필요: 화면이 로그인 상태를 확인해 비로그인에는 로그인 안내만 보인다(D5와 같은 방식).
  {
    path: '/profile/withdrawal',
    name: 'profile-withdrawal',
    component: () => import('@/views/profile/WithdrawalView.vue'),
    meta: { title: '회원 탈퇴', group: 'D', requiresAuth: true, focused: true },
  },
  // SCRUM-38: 공개 프로필(M-7). memberId는 1 이상 정수만.
  {
    path: '/members/:memberId([1-9]\\d{0,14})',
    name: 'member-profile',
    component: () => import('@/views/profile/MemberProfileView.vue'),
    // tabBar: 767px 이하에서 위 줄은 화면이 그리고 하단 탭은 남는다 (v5.1 시안)
    meta: { title: '회원 프로필', group: 'D', focused: true, tabBar: true },
  },
  // SCRUM-130: 유료 구독. 목록은 subscriptionRoutes.js
  ...(env.subscription ? subscriptionRoutes() : []),
  // E. 알림
  {
    path: '/notifications',
    name: 'notifications',
    component: () => import('@/views/notifications/NotificationsView.vue'),
    // 767px 이하에서는 화면이 위 줄(뒤로·모두 읽음)을 그리고 하단 탭은 남긴다 (v5.1)
    meta: { title: '알림', group: 'E', requiresAuth: true, focused: true, tabBar: true },
  },
]

// 개발 mock 진입점: `__AGRIHUNGRY_DEV_SERVER__`(vite.config.js define)가 빌드 시 false로 치환되므로
// 아래 블록과 동적 import는 프로덕션 번들에서 제거된다.
if (__AGRIHUNGRY_DEV_SERVER__ && mockEntryPath) {
  routes.push({
    path: mockEntryPath,
    name: 'dev-mock-states',
    component: () => import('@/views/dev/MockStatesView.vue'),
    meta: { title: '[DEV] 상태 화면 확인', group: 'DEV' },
  })
  // SCRUM-60 API 계약 확인 화면 (개발 mock 서버 사용)
  routes.push(
    {
      path: '/dev/api-pages',
      name: 'dev-api-pages',
      component: () => import('@/views/dev/ApiPagesView.vue'),
      meta: { title: '[DEV] 번호 목록', group: 'DEV' },
    },
    {
      path: '/dev/api-cursor',
      name: 'dev-api-cursor',
      component: () => import('@/views/dev/ApiCursorView.vue'),
      meta: { title: '[DEV] 커서 목록', group: 'DEV' },
    },
    {
      path: '/dev/api-errors',
      name: 'dev-api-errors',
      component: () => import('@/views/dev/ApiErrorsView.vue'),
      meta: { title: '[DEV] API 오류 상태', group: 'DEV' },
    },
    // SCRUM-23 인증 세션 확인 (개발 서버 인증 mock 미들웨어 사용)
    {
      path: '/dev/auth',
      name: 'dev-auth',
      component: () => import('@/views/dev/AuthMockView.vue'),
      meta: { title: '[DEV] 인증 세션', group: 'DEV' },
    },
  )
}

// 잘못된 경로 처리 (항상 마지막)
routes.push({
  path: '/:pathMatch(.*)*',
  name: 'not-found',
  component: () => import('@/views/NotFoundView.vue'),
  meta: { title: '페이지를 찾을 수 없음' },
})

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: (to, from, saved) => scrollPosition(to, from, window.history.state, saved),
})

// SCRUM-132: 게시판 주소의 검색(`/board?keyword=`, `/board#search`)은 검색 화면으로 넘긴다.
router.beforeEach(redirectBoardSearch)

// SCRUM-90: 로그인이 필요한 라우트(meta.requiresAuth)는 비로그인이면 /login?redirect=원래주소로 보낸다. 세션 복원은 main.js·콜백 화면이 시작한다.
installAuthGuard(router, { session: authSession, hasUnsavedInput, hasPendingResult, onWaitChange: setGuardWaiting })

router.afterEach((to) => {
  const title = to.meta.title
  document.title = title ? `${title} | agrimate` : 'agrimate'
})

export default router
