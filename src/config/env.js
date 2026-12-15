/**
 * 공개 환경 변수의 단일 진입점.
 * Vite는 VITE_ 접두사 값만 번들에 넣으므로 비밀값을 여기에 두지 않는다.
 */
/* global __AGRIHUNGRY_DEV_SERVER__, __AGRIHUNGRY_BUILD_DATE__ */
import { resolveSignupDocuments } from '../auth/signupDocuments.js'
import { parsePasswordResetEnabled } from '../auth/passwordReset.js'
import { parseOAuthProviders } from '../auth/socialLogin.js'
import { SIGNUP_DOCUMENT_BUNDLES, currentBundle, scheduleBundle } from '../legal/signupDocumentBundle.js'

const DEFAULT_API_BASE_URL = '/api/v1'

const signupDocumentSettings = {
  VITE_SIGNUP_DOCUMENT_VERSION: import.meta.env.VITE_SIGNUP_DOCUMENT_VERSION,
  VITE_SIGNUP_TERMS_URL: import.meta.env.VITE_SIGNUP_TERMS_URL,
  VITE_SIGNUP_PRIVACY_URL: import.meta.env.VITE_SIGNUP_PRIVACY_URL,
  VITE_SIGNUP_EFFECTIVE_DATE: import.meta.env.VITE_SIGNUP_EFFECTIVE_DATE,
  VITE_SIGNUP_EFFECTIVE_DATE_V2: import.meta.env.VITE_SIGNUP_EFFECTIVE_DATE_V2,
  VITE_SIGNUP_EFFECTIVE_DATE_V3: import.meta.env.VITE_SIGNUP_EFFECTIVE_DATE_V3,
}

/** 저장소 가입 문서의 버전별 시행일·시행 여부 */
const signupBundles = Object.freeze(
  SIGNUP_DOCUMENT_BUNDLES.map((bundle) => scheduleBundle(signupDocumentSettings, bundle, __AGRIHUNGRY_BUILD_DATE__)),
)

/**
 * 개발 서버(npm run dev) 여부. vite.config.js의 define으로 `command === 'serve'`에서만 true.
 * NODE_ENV와 무관하게 vite build 결과물에서는 항상 false로 치환된다.
 */
export const IS_DEV_SERVER = __AGRIHUNGRY_DEV_SERVER__

function parseBoolean(value) {
  return String(value ?? '').trim().toLowerCase() === 'true'
}

export const env = Object.freeze({
  /** 백엔드 HTTP 기본 경로. HTTP 클라이언트(SCRUM-19)가 이 값을 사용한다. */
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL,
  /** .env의 VITE_USE_MOCK 원본 설정값 */
  useMockSetting: parseBoolean(import.meta.env.VITE_USE_MOCK),
  /**
   * 가격·관련 글 실제 API 연결 여부 (SCRUM-47). VITE_PRICE_API=live일 때만 true. 기본은 꺼짐.
   * 꺼져 있으면 홈·가격 화면은 "준비 중"을 보여 주고 요청을 보내지 않는다.
   * 개발 서버에서 VITE_USE_MOCK=true이면 mock이 우선한다.
   */
  priceApiLive: String(import.meta.env.VITE_PRICE_API ?? '').trim().toLowerCase() === 'live',
  /**
   * 알림 SSE(N-5) 사용 여부 (SCRUM-74). 기본 켬, VITE_NOTIFICATION_STREAM=off이면 연결하지 않고 폴링만 한다.
   * 개발 서버의 mock 모드에서는 값과 무관하게 연결하지 않는다.
   */
  notificationStreamEnabled: String(import.meta.env.VITE_NOTIFICATION_STREAM ?? '').trim().toLowerCase() !== 'off',
  /**
   * 가입 문서 링크·버전 설정 (SCRUM-21). status 'off'(기본) | 'ready' | 'invalid'. signupDocuments.js 참고.
   * 'invalid'는 vite build에서 실패하므로 개발 서버에서만 화면에 나타난다.
   */
  signupDocuments: resolveSignupDocuments(signupDocumentSettings, undefined, __AGRIHUNGRY_BUILD_DATE__),
  /** 저장소 가입 문서의 모든 버전. 문서 화면과 라우터가 쓴다. */
  signupBundles,
  /** 지금 안내할 문서 버전(시행 중인 가장 새 버전, 없으면 v1). 푸터 링크가 쓴다. */
  signupBundle: currentBundle(signupBundles),
  /** 로그인 화면에 보일 소셜 로그인 버튼 (SCRUM-28). VITE_OAUTH_PROVIDERS의 google·naver만, 기본은 없음. */
  oauthProviders: parseOAuthProviders(import.meta.env.VITE_OAUTH_PROVIDERS),
  /**
   * 비밀번호 찾기·재설정 화면 (SCRUM-28, A-10~A-12). 기본 켜짐. VITE_PASSWORD_RESET=false일 때만 꺼짐(대소문자·앞뒤 공백은 무시). 없거나 빈 값·true·그 밖의 값(1·yes·오타)은 모두 켜짐.
   * 꺼져 있으면 로그인 화면에 링크가 없고 /password-reset은 라우터에 등록되지 않아 "페이지를 찾을 수 없음"이다.
   * 운영 BE의 메일 발송은 켜져 있다. 가입 문서 v1에는 "재설정 기능은 현재 제공하지 않습니다" 문장이 남아 있다(v1은 고치지 않는다). v2 원문이 이를 바로잡는다.
   */
  passwordReset: parsePasswordResetEnabled(import.meta.env.VITE_PASSWORD_RESET),
  /**
   * 소셜 전용 계정의 탈퇴 (SCRUM-28, M-15~M-18 → M-6). VITE_SOCIAL_WITHDRAWAL의 값이 true인 경우에만 켜진다. 기본 꺼짐.
   * 꺼져 있으면 탈퇴 화면은 지금의 안내만 보이고 /auth/oauth/reauth는 등록되지 않는다.
   * 운영에서 켜려면 BE 조건이 먼저다: BE는 prod 프로필에서 이 기능을 켜면 기동을 거부한다(BE docs/deployment/SCRUM-27-social-withdrawal.md §6).
   */
  socialWithdrawal: parseBoolean(import.meta.env.VITE_SOCIAL_WITHDRAWAL),
  /**
   * AI 농사 도우미 화면 (SCRUM-109, AI-1~AI-3). VITE_AI_CHAT의 값이 true인 경우에만 켜진다. 기본 꺼짐.
   * 꺼져 있으면 진입 버튼이 없고 /ai는 라우터에 등록되지 않아 "페이지를 찾을 수 없음"이다.
   */
  aiChat: parseBoolean(import.meta.env.VITE_AI_CHAT),
  /**
   * 챌린지 메뉴·화면 (SCRUM-113). VITE_CHALLENGE의 값이 true인 경우에만 켜진다. 기본 꺼짐.
   * 꺼져 있으면 주요 메뉴가 4개(홈·가격·게시판·프로필)이고 /challenges는 라우터에 등록되지 않아 "페이지를 찾을 수 없음"이다.
   */
  challenge: parseBoolean(import.meta.env.VITE_CHALLENGE),
  /**
   * 출하 전 시세 지켜보기 (SCRUM-119, WG-1~WG-8). VITE_SHIPMENT_WATCH의 값이 true인 경우에만 켜진다. 기본 꺼짐.
   * 꺼져 있으면 /watch·/watch/:groupId는 라우터에 등록되지 않아 "페이지를 찾을 수 없음"이고, 가격 화면의 "지켜보기"·프로필 메뉴 항목도 없다.
   */
  shipmentWatch: parseBoolean(import.meta.env.VITE_SHIPMENT_WATCH),
  /**
   * 유료 구독(agrimate 플러스) 화면 (SCRUM-130). VITE_SUBSCRIPTION의 값이 true인 경우에만 켜진다. 기본 꺼짐.
   * 꺼져 있으면 /subscription 경로를 등록하지 않고 진입점·안내·등급 표시가 없다.
   */
  subscription: parseBoolean(import.meta.env.VITE_SUBSCRIPTION),
  /** 토스페이먼츠 클라이언트 키(공개 값). 자동결제는 API 개별 연동의 test_ck_ 키만 쓴다. 비밀 키(sk)는 넣지 않는다. */
  tossClientKey: String(import.meta.env.VITE_TOSS_CLIENT_KEY ?? '').trim(),
  /** 개발 서버 여부. 빌드 결과물에서는 항상 false */
  isDevServer: IS_DEV_SERVER,
  mode: import.meta.env.MODE,
})

/** mock 진입점은 개발 서버 + VITE_USE_MOCK=true 일 때만 활성화된다. */
export const isMockEnabled = __AGRIHUNGRY_DEV_SERVER__ && env.useMockSetting

/**
 * mock 진입점 경로. 빌드 시 `__AGRIHUNGRY_DEV_SERVER__`가 false로 치환되어
 * 경로 문자열 자체가 번들에서 제거된다. 비활성화 시 null.
 */
export const mockEntryPath = __AGRIHUNGRY_DEV_SERVER__ && isMockEnabled ? '/dev/mock-states' : null
