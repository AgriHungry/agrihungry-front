// SCRUM-76: vercel.json SPA fallback이 화면 경로만 index.html로 보내고 API·정적 자산 누락은 404로 남기는지 확인한다.
// Vercel을 호출하지 않는 로컬 판정이다(scripts/vercelSpaRouting.mjs의 모델 설명 참고).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MUST_NOT_FALLBACK,
  readVercelConfig,
  resolveVercelRequest,
  routerPaths,
  spaRewriteMatcher,
} from '../scripts/vercelSpaRouting.mjs'

const root = new URL('../', import.meta.url)
const matcher = spaRewriteMatcher(readVercelConfig(root))
const files = new Set(['/index.html', '/favicon.svg', '/assets/index-AbC123.js', '/assets/index-AbC123.css'])
const resolve = (path) => resolveVercelRequest(path, { files, matcher })

test('라우터의 모든 화면 경로는 직접 접근·새로고침 시 index.html을 받는다', () => {
  const paths = routerPaths(readFileSync(new URL('src/router/index.js', root), 'utf8'))
  assert.ok(paths.includes('/login') && paths.includes('/prices') && paths.includes('/notifications'))
  for (const path of [...paths, ...paths.filter((p) => p !== '/').map((p) => `${p}/`)]) {
    assert.deepEqual(resolve(path), { kind: 'spa', servedPath: '/index.html' }, path)
  }
})

test('라우터에 없는 경로도 SPA가 받아 NotFound 화면을 그린다(HTTP 200)', () => {
  for (const path of ['/nope', '/board/999/edit', '/apiary', '/api-docs', '/assetsx', '/a.b/c']) {
    assert.equal(resolve(path).kind, 'spa', path)
  }
})

test('/api 경로는 SPA HTML로 바뀌지 않는다 (VITE_API_BASE_URL 미설정 시 404)', () => {
  for (const path of MUST_NOT_FALLBACK.filter((p) => p.startsWith('/api'))) {
    assert.deepEqual(resolve(path), { kind: 'not-found', servedPath: null }, path)
  }
})

test('존재하는 정적 파일은 그대로, 없는 자산·확장자 경로는 404', () => {
  assert.equal(resolve('/assets/index-AbC123.js').servedPath, '/assets/index-AbC123.js')
  assert.equal(resolve('/favicon.svg').servedPath, '/favicon.svg')
  for (const path of MUST_NOT_FALLBACK.filter((p) => !p.startsWith('/api'))) {
    assert.equal(resolve(path).kind, 'not-found', path)
  }
})

test('rewrite 규칙은 Vercel 변환과 같게 재현 가능한 형태만 허용한다', () => {
  const rule = (source) => ({ rewrites: [{ source, destination: '/index.html' }] })
  assert.throws(() => spaRewriteMatcher(rule('/:path((?!api/).*)')))
  assert.throws(() => spaRewriteMatcher(rule('/((?!api/)(?!.*\\.[^/]*$).*)')))
  assert.throws(() => spaRewriteMatcher({ ...rule('/(.*)'), headers: [] }))
  assert.throws(() => spaRewriteMatcher({ rewrites: [{ source: '/(.*)', destination: '/' }] }))
})
