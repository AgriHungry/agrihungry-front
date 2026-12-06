// vercel.json SPA fallback 판정 (SCRUM-76). 실제 Vercel을 호출하지 않는 로컬 근사 모델이다.
//
// 근거(Vercel 공식 문서):
// - Vite SPA는 deep link가 기본으로 동작하지 않으며 vercel.json rewrites로 /index.html에 보낸다
//   (https://vercel.com/docs/frameworks/frontend/vite).
// - "precedence is given to the filesystem prior to rewrites being applied"
//   (https://vercel.com/docs/project-configuration/vercel-json#rewrites) → 빌드 산출물에 있는 파일이 먼저 응답한다.
//
// 모델: 1) 산출물에 있는 파일 → 그 파일  2) rewrite source가 맞으면 → /index.html  3) 그 외 → 404.
// rewrite source는 Vercel이 `^(?:<source>)$` 정규식으로 바꾼다(@vercel/routing-utils 6.6.1 getTransformedRoutes로 확인).
// 이름 있는 매개변수(`:name`)는 destination에 query를 덧붙이고, 백슬래시 이스케이프는 변환 중 사라지므로
// 둘 다 쓰지 않는다는 조건에서만 이 변환을 그대로 재현한다. 조건을 벗어나면 예외를 던진다.
import { readFileSync } from 'node:fs'

export const SPA_INDEX = '/index.html'

export function readVercelConfig(rootUrl) {
  return JSON.parse(readFileSync(new URL('vercel.json', rootUrl), 'utf8'))
}

/** vercel.json의 SPA rewrite 한 개를 검증하고 Vercel이 쓰는 형태의 정규식으로 돌려준다. */
export function spaRewriteMatcher(config) {
  const allowedKeys = new Set(['$schema', 'redirects', 'rewrites'])
  const extraKeys = Object.keys(config).filter((key) => !allowedKeys.has(key))
  if (extraKeys.length > 0) throw new Error(`vercel.json에 검토하지 않은 키가 있음: ${extraKeys.join(', ')}`)
  if (!Array.isArray(config.rewrites) || config.rewrites.length !== 1) {
    throw new Error('vercel.json rewrites는 SPA fallback 한 개만 둔다')
  }
  const [rule] = config.rewrites
  const ruleKeys = Object.keys(rule).sort().join(',')
  if (ruleKeys !== 'destination,source') throw new Error(`rewrite에 source·destination 외 키가 있음: ${ruleKeys}`)
  if (rule.destination !== SPA_INDEX) throw new Error(`rewrite destination은 ${SPA_INDEX}이어야 함`)
  const { source } = rule
  if (!source.startsWith('/(') || /:[A-Za-z_]/.test(source) || source.includes('\\')) {
    throw new Error('rewrite source는 이름 없는 그룹 하나로 쓰고 `:name`·백슬래시를 쓰지 않는다')
  }
  return new RegExp(`^(?:${source})$`)
}

/**
 * 요청 경로(pathname, query 제외)가 배포에서 어떻게 처리될지 판정한다.
 * @param {string} pathname
 * @param {{ files: Set<string>, matcher: RegExp }} deployment files는 '/index.html', '/assets/x.js' 형태
 * @returns {{ kind: 'file' | 'spa' | 'not-found', servedPath: string | null }}
 */
export function resolveVercelRequest(pathname, { files, matcher }) {
  const filePath = pathname === '/' ? SPA_INDEX : pathname
  if (files.has(filePath)) return { kind: pathname === '/' ? 'spa' : 'file', servedPath: filePath }
  if (matcher.test(pathname)) {
    return files.has(SPA_INDEX) ? { kind: 'spa', servedPath: SPA_INDEX } : { kind: 'not-found', servedPath: null }
  }
  return { kind: 'not-found', servedPath: null }
}

/** src/router/index.js의 정적 path 목록(catch-all 제외). `:param`은 예시 값 1로 바꾼다. */
export function routerPaths(routerSource) {
  return [...routerSource.matchAll(/path:\s*'([^']+)'/g)]
    .map(([, path]) => path)
    .filter((path) => !path.includes('pathMatch'))
    .map((path) => path.replace(/:[A-Za-z_]\w*/g, '1'))
}

/** 배포에서 SPA HTML이 아니라 404여야 하는 경로(API·누락 정적 자산). */
export const MUST_NOT_FALLBACK = [
  '/api',
  '/api/',
  '/api/v1',
  '/api/v1/auth/refresh',
  '/api/v1/prices/regions',
  '/assets/missing-chunk.js',
  '/assets/missing',
  '/favicon.ico',
  '/robots.txt',
  '/index.js',
]

/**
 * vercel.json의 호스트 넘김(SCRUM-88) 규칙. 정확히 두 개다: 루트 `/` 규칙이 앞, 그 밖의 모든 경로 `/:path*` 규칙이 뒤.
 * 운영 Vercel에서 `/:path*`가 루트 `/`에 맞지 않아 루트 규칙을 따로 둔다. host 조건 외의 조건은 두지 않는다.
 */
export function hostRedirectRules(config) {
  if (!Array.isArray(config.redirects) || config.redirects.length !== 2) {
    throw new Error('vercel.json redirects는 호스트 넘김 두 개(루트, 그 밖의 경로)만 둔다')
  }
  const [root, rest] = config.redirects
  return { root, rest }
}
