/* global __AGRIHUNGRY_DEV_SERVER__ */
/**
 * SCRUM-130: 유료 구독 경로. router/index.js가 VITE_SUBSCRIPTION=true일 때만 등록한다: 꺼져 있으면 모두 "페이지를 찾을 수 없음"이다.
 * 카드 등록창의 복귀 주소(card/*)는 가드로 보내지 않는다: 화면이 주소의 authKey를 먼저 지우고, 비로그인이면 로그인으로 보냈다가 돌아온다.
 */
const member = { group: 'D', requiresAuth: true, focused: true }
// SCRUM-153: 요금제 안내는 가입 전에도 볼 수 있다(GET /plan은 인증이 필요 없다). 구독 시작은 화면이 로그인으로 안내한다.
const open = { group: 'D', focused: true }
const returned = (outcome) => ({ title: '카드 등록', group: 'D', focused: true, outcome })

export const subscriptionRoutes = () => [
  {
    path: '/subscription',
    name: 'subscription',
    component: () => import('@/views/subscription/SubscriptionPlanView.vue'),
    meta: { title: 'Agrimate 플러스', ...open },
  },
  {
    path: '/subscription/manage',
    name: 'subscription-manage',
    component: () => import('@/views/subscription/SubscriptionManageView.vue'),
    meta: { title: '구독 관리', ...member },
  },
  {
    path: '/subscription/card/success',
    name: 'subscription-card-success',
    component: () => import('@/views/subscription/SubscriptionReturnView.vue'),
    meta: returned('success'),
  },
  {
    path: '/subscription/card/fail',
    name: 'subscription-card-fail',
    component: () => import('@/views/subscription/SubscriptionReturnView.vue'),
    meta: returned('fail'),
  },
  // 개발 서버 전용 가짜 카드 등록(토스 키가 없을 때). 빌드에서는 제거된다.
  ...(__AGRIHUNGRY_DEV_SERVER__
    ? [
        {
          path: '/dev/subscription/fake-card',
          name: 'dev-fake-card',
          component: () => import('@/views/dev/FakeCardRegistrationView.vue'),
          meta: { title: '[DEV] 가짜 카드 등록', group: 'DEV', focused: true },
        },
      ]
    : []),
]
