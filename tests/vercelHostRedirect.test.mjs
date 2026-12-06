// SCRUM-88: www·루트 호스트로 들어온 요청을 app.agrimate.site로 영구 넘기는 vercel.json 규칙을 고정한다.
// Vercel을 호출하지 않는 로컬 확인이다. 실제 넘김은 배포 뒤 curl로 확인한다.
// 근거: https://vercel.com/docs/routing/redirects 의 host 조건 예시(`has` type host + `/:path*`, permanent true),
// https://vercel.com/docs/project-configuration/vercel-json 의 permanent(기본 true → 308).
// `[.]`를 쓰는 이유: @vercel/routing-utils 6.6.1 변환에서 has value의 백슬래시가 사라지는 것을 확인했다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostRedirectRules, readVercelConfig, spaRewriteMatcher } from '../scripts/vercelSpaRouting.mjs'

const config = readVercelConfig(new URL('../', import.meta.url))
const { root: rootRule, rest: restRule } = hostRedirectRules(config)
const [condition] = restRule.has
// 규칙의 host value를 호스트 전체에 대고 판정한다(Vercel이 앵커하는지 문서에 없어 value에 ^$를 직접 둔다).
const hostMatches = (host) => new RegExp(condition.value).test(host)

test('호스트 조건은 www.agrimate.site와 agrimate.site 두 호스트에만 맞는다', () => {
  assert.equal(restRule.has.length, 1)
  assert.equal(condition.type, 'host')
  assert.match(condition.value, /^\^.*\$$/)
  for (const host of ['www.agrimate.site', 'agrimate.site']) assert.ok(hostMatches(host), host)
  for (const host of [
    'app.agrimate.site',
    'api.agrimate.site',
    'xwww.agrimate.site',
    'wwwagrimate.site',
    'www.agrimate.site.example.com',
    'agrimate.site.example.com',
    'www-agrimate-site',
    'agrimateXsite',
    'my-app-git-x.vercel.app',
    'localhost',
    '127.0.0.1',
  ]) {
    assert.equal(hostMatches(host), false, host)
  }
})

test('루트 규칙의 호스트 조건은 나머지 경로 규칙과 같다', () => {
  assert.deepEqual(rootRule.has, restRule.has)
  assert.equal(rootRule.has.length, 1)
})

test('루트 `/`는 app 호스트 루트로 308 영구 넘기고 나머지 경로 규칙보다 앞에 있다', () => {
  assert.equal(rootRule.source, '/')
  assert.equal(rootRule.destination, 'https://app.agrimate.site/')
  assert.equal(rootRule.permanent, true)
  assert.equal('statusCode' in rootRule, false)
  assert.deepEqual(Object.keys(rootRule).sort(), ['destination', 'has', 'permanent', 'source'])
  assert.equal(config.redirects.indexOf(rootRule), 0)
})

test('그 밖의 모든 경로를 app 호스트의 같은 경로로 308 영구 넘긴다', () => {
  assert.equal(restRule.source, '/:path*')
  assert.equal(restRule.destination, 'https://app.agrimate.site/:path*')
  assert.equal(restRule.permanent, true)
  assert.equal('statusCode' in restRule, false)
  assert.deepEqual(Object.keys(restRule).sort(), ['destination', 'has', 'permanent', 'source'])
  assert.equal(config.redirects.indexOf(restRule), 1)
})

test('기존 SPA rewrite는 그대로 한 개 남아 있다', () => {
  assert.equal(config.rewrites.length, 1)
  assert.equal(config.rewrites[0].destination, '/index.html')
  assert.equal(config.rewrites[0].source, '/((?!api(?:/|$)|assets/)(?!.*[.][^/]*$).*)')
  assert.doesNotThrow(() => spaRewriteMatcher(config))
})

test('넘김 규칙 모양을 바꾸면 모델이 거부한다', () => {
  assert.throws(() => hostRedirectRules({}))
  assert.throws(() => hostRedirectRules({ redirects: [restRule] }))
  assert.throws(() => hostRedirectRules({ redirects: [rootRule, restRule, restRule] }))
})
