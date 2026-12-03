import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createHttpClient } from '../src/api/httpClient.js'
import { SIGNUP_DOCUMENTS_OUTDATED_MESSAGE, signupAgreements, signupErrorsFrom } from '../src/auth/signup.js'
import { SIGNUP_DOCUMENT_ENV, resolveSignupDocuments, signupDocumentsProblemMessage } from '../src/auth/signupDocuments.js'
import { createBrowser, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-21 가입 문서 링크·버전 설정.
 * 아래 URL·버전은 전부 테스트 전용 값이다. 승인된 문서·주소·버전이 아니다.
 */
const VERSION = 'test-only.1'
const TERMS_URL = 'https://docs.example.test/terms'
const PRIVACY_URL = 'https://docs.example.test/privacy'
const COMPLETE = {
  VITE_SIGNUP_DOCUMENT_VERSION: VERSION,
  VITE_SIGNUP_TERMS_URL: TERMS_URL,
  VITE_SIGNUP_PRIVACY_URL: PRIVACY_URL,
}
const EMPTY = { VITE_SIGNUP_DOCUMENT_VERSION: '', VITE_SIGNUP_TERMS_URL: '', VITE_SIGNUP_PRIVACY_URL: '' }
const NAMES = Object.values(SIGNUP_DOCUMENT_ENV)
const root = fileURLToPath(new URL('..', import.meta.url))
const form = { terms: true, privacy: true, marketing: true }

describe('가입 문서 설정 판정', () => {
  it('셋 다 없거나 공백이면 off', () => {
    assert.deepEqual(resolveSignupDocuments({}), { status: 'off' })
    assert.deepEqual(resolveSignupDocuments(EMPTY), { status: 'off' })
    assert.deepEqual(resolveSignupDocuments({ VITE_SIGNUP_TERMS_URL: '  ' }), { status: 'off' })
  })

  it('셋 다 유효하면 ready (앞뒤 공백은 제거)', () => {
    assert.deepEqual(resolveSignupDocuments({ ...COMPLETE, VITE_SIGNUP_DOCUMENT_VERSION: ` ${VERSION} ` }), {
      status: 'ready',
      version: VERSION,
      termsUrl: TERMS_URL,
      privacyUrl: PRIVACY_URL,
    })
  })

  it('하나라도 빠진 모든 조합은 off가 아니라 invalid', () => {
    for (let mask = 1; mask < 7; mask += 1) {
      const source = Object.fromEntries(NAMES.map((name, i) => [name, mask & (1 << i) ? COMPLETE[name] : '']))
      const result = resolveSignupDocuments(source)
      assert.equal(result.status, 'invalid', `mask ${mask}`)
      assert.equal(result.problems.length, NAMES.filter((name) => !source[name]).length)
      assert.equal(result.version, undefined)
      assert.equal(result.termsUrl, undefined)
    }
  })

  it('위험하거나 공개 주소가 아닌 URL은 거부하고 오류에 입력 값을 남기지 않는다', () => {
    const rejected = [
      'javascript:alert(1)',
      'JavaScript:alert(1)//https://docs.example.test/',
      'data:text/html,<script>1</script>',
      'file:///etc/passwd',
      'http://docs.example.test/terms',
      '//docs.example.test/terms',
      '/terms',
      'terms.html',
      'https:docs.example.test',
      'https:/docs.example.test',
      'https:///docs.example.test',
      'https://user:secretpw@docs.example.test/terms',
      'https://docs.example.test@evil.example.test/',
      'https://docs.example.test\\@evil.example.test/',
      'https://docs.exa\tmple.test/terms',
      'https://docs.example.test/te rms',
      'https://docs.example.test/\u0000',
      'https://localhost/terms',
      'https://app.localhost/terms',
      'https://localhost./terms',
      'https://intranet/terms',
      'https://127.0.0.1/terms',
      'https://0x7f000001/terms',
      'https://[::1]/terms',
      'https://',
    ]
    for (const value of rejected) {
      for (const name of [SIGNUP_DOCUMENT_ENV.termsUrl, SIGNUP_DOCUMENT_ENV.privacyUrl]) {
        const result = resolveSignupDocuments({ ...COMPLETE, [name]: value })
        assert.equal(result.status, 'invalid', JSON.stringify(value))
        const message = signupDocumentsProblemMessage(result)
        assert.ok(message.includes(`${name}:`), JSON.stringify(value))
        assert.doesNotMatch(message, /secretpw|evil\.example|alert\(1\)/)
      }
    }
  })

  it('버전 형식은 BE 설정과 같다', () => {
    const withVersion = (value) => resolveSignupDocuments({ ...COMPLETE, VITE_SIGNUP_DOCUMENT_VERSION: value }).status
    for (const ok of ['a', '2000-01-01', 'A.b_c-1', 'x'.repeat(32)]) assert.equal(withVersion(ok), 'ready', ok)
    for (const bad of ['.a', '-a', '_a', 'a b', 'a#주석', '버전', "a'", 'x'.repeat(33)]) assert.equal(withVersion(bad), 'invalid', bad)
  })
})

describe('A-3 요청 본문과 오류', () => {
  it('off는 documentVersion 필드 자체가 없고, ready는 설정한 버전을 보낸다', () => {
    assert.ok(!('documentVersion' in signupAgreements(form, resolveSignupDocuments(EMPTY))))
    assert.deepEqual(signupAgreements(form, resolveSignupDocuments(COMPLETE)), {
      terms: true,
      privacy: true,
      marketing: false,
      documentVersion: VERSION,
    })
  })

  it('불완전 설정·설정 누락은 버전 없는 본문을 만들지 않고 예외', () => {
    const invalid = resolveSignupDocuments({ ...COMPLETE, VITE_SIGNUP_PRIVACY_URL: '' })
    for (const documents of [invalid, undefined, null, {}]) {
      assert.throws(() => signupAgreements(form, documents), /not configured/)
    }
  })

  describe('인증 mock(BE 설정 흉내)에 보낼 때', () => {
    let server
    afterEach(async () => {
      await settleAuthHarness()
      await server.close()
    })
    async function start(options) {
      server = await startMockServer(options)
      const client = createHttpClient({ fetch: createBrowser(server.origin).fetch })
      return (documents) =>
        client.post('/members', {
          email: 'new@example.test',
          password: 'abcdefghij',
          nickname: '새농부',
          agreements: signupAgreements(form, resolveSignupDocuments(documents)),
        })
    }
    const mismatch = (error) => {
      assert.equal(error.status, 400)
      assert.deepEqual(signupErrorsFrom(error), [
        { field: null, message: SIGNUP_DOCUMENTS_OUTDATED_MESSAGE, code: 'TERMS_VERSION_MISMATCH' },
      ])
      return true
    }

    it('BE 승인 버전 없음(기본): FE off는 201, FE ready는 TERMS_VERSION_MISMATCH (BE보다 FE를 먼저 켠 경우)', async () => {
      const signup = await start()
      await assert.rejects(signup(COMPLETE), mismatch)
      assert.ok((await signup(EMPTY)).memberId, '거절된 요청은 회원을 만들지 않는다')
    })

    it('BE 전환 단계(필수 아님): 같은 버전은 201', async () => {
      const signup = await start({ signupDocumentVersion: VERSION })
      assert.ok((await signup(COMPLETE)).memberId)
    })

    it('BE 필수 단계: 버전 없는 화면(이전 탭)은 TERMS_VERSION_MISMATCH', async () => {
      const signup = await start({ signupDocumentVersion: VERSION, signupDocumentVersionRequired: true })
      await assert.rejects(signup(EMPTY), mismatch)
      assert.ok((await signup(COMPLETE)).memberId)
    })

    it('BE 버전이 바뀐 뒤 이전 버전 화면은 TERMS_VERSION_MISMATCH', async () => {
      const signup = await start({ signupDocumentVersion: 'test-only.2' })
      await assert.rejects(signup(COMPLETE), mismatch)
    })
  })
})

function withEnv(vars) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  Object.assign(process.env, vars)
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

/** SignupView.vue를 주어진 빌드 설정으로 Vite SSR 렌더링한다 (초기 화면만. 클릭·제출은 확인하지 않는다). */
async function renderSignup(vars) {
  const restore = withEnv(vars)
  let vite
  try {
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
    })
    const [{ default: SignupView }, { createSSRApp }, { renderToString }, { createMemoryHistory, createRouter }] = await Promise.all([
      vite.ssrLoadModule('/src/views/auth/SignupView.vue'),
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
    ])
    const app = createSSRApp(SignupView)
    app.use(createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] }))
    const html = await renderToString(app)
    // 화면이 불러온 앱 인증 세션의 BroadcastChannel을 닫아야 테스트 프로세스가 끝난다
    ;(await vite.ssrLoadModule('/src/auth/appSession.js')).authSession.dispose()
    return html
  } finally {
    await vite?.close()
    restore()
  }
}

const tagWith = (html, tag, marker) => (html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? []).find((t) => t.includes(marker))
const isDisabled = (tag) => /\sdisabled(?=[\s=>])/.test(tag)

describe('회원가입 화면 (SSR 초기 렌더링)', () => {
  it('off: 기존 안내를 유지하고 문서 링크·버전이 없다', async () => {
    const html = await renderSignup(EMPTY)
    assert.match(html, /약관 최종 문구와 버전은 팀 확인 중입니다\./)
    assert.doesNotMatch(html, /agreement-link|문서 버전|target="_blank"/)
    assert.ok(!isDisabled(tagWith(html, 'button', 'type="submit"')))
    assert.ok(!isDisabled(tagWith(html, 'fieldset', 'agreements')))
  })

  it('ready: 설정한 두 링크(새 창, noopener)와 같은 설정의 버전을 보여 준다', async () => {
    const html = await renderSignup(COMPLETE)
    for (const url of [TERMS_URL, PRIVACY_URL]) {
      const link = tagWith(html, 'a', `href="${url}"`)
      assert.ok(link, url)
      assert.match(link, /target="_blank"/)
      assert.match(link, /rel="noopener noreferrer"/)
    }
    assert.ok(html.includes(`문서 버전: ${VERSION}`))
    assert.doesNotMatch(html, /약관 최종 문구와 버전/)
    assert.ok(!isDisabled(tagWith(html, 'button', 'type="submit"')))
  })

  it('invalid: 링크 없이 오류를 보여 주고 동의·제출을 막는다 (설정 값·변수 이름 미노출)', async () => {
    const html = await renderSignup({ ...COMPLETE, VITE_SIGNUP_PRIVACY_URL: 'javascript:alert(1)' })
    assert.match(html, /role="alert"[^>]*>가입 문서 설정에 문제가 있어 지금은 가입할 수 없습니다\./)
    assert.doesNotMatch(html, /agreement-link|javascript:|VITE_SIGNUP|docs\.example\.test|test-only/)
    assert.ok(isDisabled(tagWith(html, 'button', 'type="submit"')))
    assert.ok(isDisabled(tagWith(html, 'fieldset', 'agreements')))
  })
})

describe('빌드 설정 검사', () => {
  const work = mkdtempSync(join(tmpdir(), 'agrihungry-docs-build-'))
  after(() => rmSync(work, { recursive: true, force: true }))

  function build(name, vars) {
    const outDir = join(work, name)
    const result = spawnSync(
      process.execPath,
      [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'],
      { cwd: root, env: { ...process.env, NODE_ENV: 'production', ...vars }, encoding: 'utf8' },
    )
    return { outDir, code: result.status, output: `${result.stdout}\n${result.stderr}` }
  }
  const bundleOf = (dir) =>
    readdirSync(dir)
      .map((name) => join(dir, name))
      .map((path) => (statSync(path).isDirectory() ? bundleOf(path) : path.endsWith('.js') ? readFileSync(path, 'utf8') : ''))
      .join('\n')

  it('불완전한 설정은 빌드가 실패한다', () => {
    const result = build('partial', { ...COMPLETE, VITE_SIGNUP_PRIVACY_URL: '' })
    assert.notEqual(result.code, 0)
    assert.match(result.output, /\[signup documents\]/)
    assert.match(result.output, /VITE_SIGNUP_PRIVACY_URL: 비어 있음/)
  })

  it('위험한 URL은 빌드가 실패한다', () => {
    const result = build('unsafe', { ...COMPLETE, VITE_SIGNUP_TERMS_URL: 'javascript:alert(1)' })
    assert.notEqual(result.code, 0)
    assert.match(result.output, /VITE_SIGNUP_TERMS_URL:/)
  })

  it('완전한 설정은 빌드되고 링크와 버전이 같은 번들에 들어간다', () => {
    const result = build('complete', COMPLETE)
    assert.equal(result.code, 0, result.output)
    const bundle = bundleOf(result.outDir)
    for (const value of Object.values(COMPLETE)) assert.ok(bundle.includes(value), value)
  })
})
