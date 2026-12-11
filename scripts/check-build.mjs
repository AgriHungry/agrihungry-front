// 빌드 결과물(dist) 검사: npm run build 이후 실행한다.
// 1) dist/index.html 존재  2) 개발 mock 코드/경로가 번들에 없음
// 3) .env.example에 정의한 공개 API 기본 경로 사용 여부 4) 비밀값으로 보이는 문자열 없음
// 5) vercel.json SPA fallback: 화면 경로만 index.html, /api·누락 자산은 404, 산출물 파일은 그대로
// 사용법: node scripts/check-build.mjs [--dist <dir>]   (기본 dist/)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadEnv } from 'vite'
import {
  MUST_NOT_FALLBACK,
  readVercelConfig,
  resolveVercelRequest,
  routerPaths,
  spaRewriteMatcher,
} from './vercelSpaRouting.mjs'

const distArgIndex = process.argv.indexOf('--dist')
const distDir =
  distArgIndex !== -1 && process.argv[distArgIndex + 1]
    ? pathToFileURL(`${resolve(process.argv[distArgIndex + 1])}${sep}`)
    : new URL('../dist/', import.meta.url)
const failures = []

if (!existsSync(new URL('index.html', distDir))) {
  console.error(`[check:build] ${fileURLToPath(distDir)}index.html 이 없습니다. 먼저 npm run build 를 실행하세요.`)
  process.exit(1)
}

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? listFiles(full) : [full]
  })
}

const files = listFiles(fileURLToPath(distDir))
const textFiles = files.filter((f) => /\.(js|css|html)$/.test(f))
const bundle = textFiles.map((f) => readFileSync(f, 'utf8')).join('\n')

const forbidden = [
  { pattern: 'AGRIHUNGRY_DEV_MOCK', reason: '개발 mock 데이터 모듈이 번들에 포함됨' },
  { pattern: '/dev/mock-states', reason: '개발 mock 진입 경로가 번들에 포함됨' },
  { pattern: '임시 가격 데이터', reason: '개발 mock 화면 문구가 번들에 포함됨' },
  { pattern: '[DEV]', reason: '개발 전용 라우트 제목이 번들에 포함됨' },
  // SCRUM-60 개발 전용 API mock 서버·화면
  { pattern: 'AGRIHUNGRY_DEV_MOCK_API', reason: '개발 API mock 서버가 번들에 포함됨' },
  { pattern: '/dev/api-pages', reason: '개발 번호 목록 경로가 번들에 포함됨' },
  { pattern: '/dev/api-cursor', reason: '개발 커서 목록 경로가 번들에 포함됨' },
  { pattern: '/dev/api-errors', reason: '개발 오류 상태 경로가 번들에 포함됨' },
  { pattern: 'mock-internal:', reason: '개발 mock 오류 본문이 번들에 포함됨' },
  // SCRUM-23 개발 전용 인증 mock (개발 서버 미들웨어·화면·가짜 계정)
  { pattern: 'AGRIHUNGRY_DEV_MOCK_AUTH', reason: '개발 인증 mock 서버가 번들에 포함됨' },
  { pattern: '/__mock-auth', reason: '개발 인증 mock 조작 경로가 번들에 포함됨' },
  { pattern: '/dev/auth', reason: '개발 인증 세션 화면 경로가 번들에 포함됨' },
  { pattern: 'mock-farmer@example.test', reason: '개발 mock 가짜 계정이 번들에 포함됨' },
  { pattern: 'agrihungry_mock_refresh', reason: '개발 mock refresh 쿠키 이름이 번들에 포함됨' },
  // SCRUM-28 개발 전용 비밀번호 재설정 mock(A-10~A-12): 조작 이름·mock 오류 본문·가짜 인증 코드 상수
  { pattern: 'pwreset-unavailable', reason: '개발 비밀번호 재설정 mock 조작 이름이 번들에 포함됨' },
  { pattern: 'mock-internal: reset', reason: '개발 비밀번호 재설정 mock 오류 본문이 번들에 포함됨' },
  { pattern: 'MOCK_RESET_CODE', reason: '개발 비밀번호 재설정 mock 코드 상수가 번들에 포함됨' },
  // SCRUM-28 개발 전용 소셜 탈퇴 mock(M-15~M-18): 가짜 계정·쿠키 이름·코드 상수·가짜 제공자 화면
  { pattern: 'mock-social@example.test', reason: '개발 mock 소셜 계정이 번들에 포함됨' },
  { pattern: 'agrihungry_mock_reauth', reason: '개발 소셜 탈퇴 mock 쿠키 이름이 번들에 포함됨' },
  { pattern: 'MOCK_REAUTH_CODE', reason: '개발 소셜 탈퇴 mock 코드 상수가 번들에 포함됨' },
  { pattern: 'mock 소셜 본인 확인', reason: '개발 소셜 탈퇴 mock 화면이 번들에 포함됨' },
  // SCRUM-50 개발 전용 알림 mock (개발 서버 미들웨어·조작 경로·두 번째 가짜 계정)
  { pattern: 'AGRIHUNGRY_DEV_MOCK_NOTIFICATIONS', reason: '개발 알림 mock 서버가 번들에 포함됨' },
  { pattern: '/__mock-notifications', reason: '개발 알림 mock 조작 경로가 번들에 포함됨' },
  { pattern: 'mock-farmer2@example.test', reason: '개발 mock 두 번째 가짜 계정이 번들에 포함됨' },
  // SCRUM-42 개발 전용 가격 mock 서버·시나리오 화면
  { pattern: 'AGRIHUNGRY_DEV_MOCK_PRICE', reason: '개발 가격 mock 서버가 번들에 포함됨' },
  { pattern: 'mock 표본 데이터', reason: '개발 가격 mock 안내 문구가 번들에 포함됨' },
  // SCRUM-31 개발 전용 게시글 mock 서버
  { pattern: 'AGRIHUNGRY_DEV_MOCK_POST', reason: '개발 게시글 mock 서버가 번들에 포함됨' },
  { pattern: '[표본]', reason: '개발 가격 mock 게시글 표본이 번들에 포함됨' },
  { pattern: 'mock-sample-0', reason: '개발 가격 mock 예측 모델 표식이 번들에 포함됨' },
  // SCRUM-76 개발 전용 /api 프록시 (개발 서버 설정만, 번들에는 없어야 함)
  { pattern: 'AGRIHUNGRY_DEV_API_PROXY_TARGET', reason: '개발 프록시 설정 이름이 번들에 포함됨' },
  { pattern: '[dev api proxy]', reason: '개발 프록시 코드가 번들에 포함됨' },
  // SCRUM-77 개발 서버 전용 합성 가격 시연 (설정 이름·합성 출처 값·화면 문구)
  { pattern: 'AGRIHUNGRY_DEV_SYNTHETIC_PRICE', reason: '합성 가격 시연 설정 이름이 번들에 포함됨' },
  { pattern: 'SYNTHETIC', reason: '합성 가격 출처를 받는 코드가 번들에 포함됨' },
  { pattern: '합성 시험', reason: '합성 가격 시연 화면 문구가 번들에 포함됨' },
  // SCRUM-109 개발 전용 AI 도우미 mock (개발 서버 미들웨어·조작 경로·상태 선택 화면)
  { pattern: 'AGRIHUNGRY_DEV_MOCK_AI', reason: '개발 AI mock 서버가 번들에 포함됨' },
  { pattern: '/__mock-ai', reason: '개발 AI mock 조작 경로가 번들에 포함됨' },
  // EXP-subscription 개발 전용 구독 mock·가짜 카드 등록
  { pattern: 'AGRIHUNGRY_DEV_MOCK_SUBSCRIPTION', reason: '개발 구독 mock 서버가 번들에 포함됨' },
  { pattern: '/__mock-subscription', reason: '개발 구독 mock 조작 경로가 번들에 포함됨' },
  { pattern: '/dev/subscription', reason: '개발 가짜 카드 등록 경로가 번들에 포함됨' },
  { pattern: 'fake-issue-decline', reason: '가짜 카드 등록 코드가 번들에 포함됨' },
  // SCRUM-86 개발 서버 전용 틀 항목(개발 상태 확인 링크·개발 진단 푸터)
  { pattern: 'DEV 상태 확인', reason: '개발용 상태 확인 링크가 번들에 포함됨' },
  { pattern: 'env-api-base', reason: '개발 진단 푸터가 번들에 포함됨' },
]
for (const { pattern, reason } of forbidden) {
  if (bundle.includes(pattern)) failures.push(`${reason}: "${pattern}"`)
}

// 빌드 시점에 개발 프록시 대상이 설정돼 있었다면 그 주소가 번들에 들어가지 않았는지 확인한다 (값 자체는 출력하지 않음).
const proxyTarget = String(
  loadEnv('production', fileURLToPath(new URL('..', import.meta.url)), 'AGRIHUNGRY_').AGRIHUNGRY_DEV_API_PROXY_TARGET ?? '',
).trim()
if (proxyTarget) {
  let proxyOrigin = proxyTarget
  try {
    proxyOrigin = new URL(proxyTarget).origin
  } catch {
    // URL이 아니면 원문 그대로 찾는다.
  }
  if (bundle.includes(proxyTarget) || bundle.includes(proxyOrigin)) {
    failures.push('개발 프록시 대상 주소(AGRIHUNGRY_DEV_API_PROXY_TARGET)가 번들에 포함됨')
  }
}

const secretLike = [/sk-[A-Za-z0-9]{20,}/, /(?:test|live)_g?sk_[A-Za-z0-9]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/]
for (const re of secretLike) {
  if (re.test(bundle)) failures.push(`비밀값으로 보이는 문자열 발견: ${re}`)
}

// vite build와 같은 규칙(셸 환경 변수 > .env.production.local > ... > .env)으로 값을 읽는다.
const viteEnv = loadEnv('production', fileURLToPath(new URL('..', import.meta.url)), 'VITE_')
const expectedApiBase = viteEnv.VITE_API_BASE_URL || '/api/v1'
if (!bundle.includes(expectedApiBase)) {
  failures.push(`API 기본 경로 "${expectedApiBase}" 가 번들에 없음 (VITE_API_BASE_URL 미적용)`)
}

// SCRUM-76 vercel.json SPA fallback을 실제 산출물 파일 목록에 대입한다 (Vercel 호출 없는 로컬 판정).
const distRoot = fileURLToPath(distDir)
const distPaths = new Set(files.map((f) => `/${f.slice(distRoot.length).split(sep).join('/')}`))
const spaMatcher = spaRewriteMatcher(readVercelConfig(new URL('..', import.meta.url)))
const routeOf = (path) => resolveVercelRequest(path, { files: distPaths, matcher: spaMatcher })
if ([...distPaths].some((p) => p === '/api' || p.startsWith('/api/'))) {
  failures.push('산출물에 /api 경로 파일이 있어 배포에서 API 경로를 가림')
}
for (const path of routerPaths(readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8'))) {
  if (routeOf(path).kind !== 'spa') failures.push(`화면 경로 ${path} 가 index.html fallback을 받지 못함`)
}
for (const path of MUST_NOT_FALLBACK) {
  if (routeOf(path).kind !== 'not-found') failures.push(`${path} 가 404 대신 ${routeOf(path).servedPath} 로 응답함`)
}
for (const path of distPaths) {
  if (routeOf(path).servedPath !== path && path !== '/index.html') failures.push(`산출물 파일 ${path} 가 그대로 응답하지 않음`)
}

if (failures.length > 0) {
  console.error('[check:build] FAIL')
  for (const f of failures) console.error(`  - ${f}`)
  process.exit(1)
}

console.log(`[check:build] PASS (${textFiles.length} files, API base "${expectedApiBase}", dev mock excluded)`)
