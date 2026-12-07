import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { SIGNUP_DOCUMENTS_OUTDATED_MESSAGE, signupAgreements, signupErrorsFrom } from '../src/auth/signup.js'
import { SIGNUP_DOCUMENT_ENV, resolveSignupDocuments, signupDocumentsProblemMessage } from '../src/auth/signupDocuments.js'
import { EFFECTIVE_DATE_ENV, SIGNUP_DOCUMENT_BUNDLE, kstDate, scheduleBundle } from '../src/legal/signupDocumentBundle.js'
import { SIGNUP_DOCUMENT_CONTENT } from '../src/legal/signupDocumentContent.js'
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
const EMPTY = {
  VITE_SIGNUP_DOCUMENT_VERSION: '',
  VITE_SIGNUP_TERMS_URL: '',
  VITE_SIGNUP_PRIVACY_URL: '',
  VITE_SIGNUP_EFFECTIVE_DATE: '',
}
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
      const client = createHttpClient({ env: mockEnv(createBrowser(server.origin).fetch) })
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

const bundledSettings = (version, termsPath, privacyPath, effectiveDate = '') => ({
  VITE_SIGNUP_DOCUMENT_VERSION: version,
  VITE_SIGNUP_TERMS_URL: `https://app.example.test${termsPath}`,
  VITE_SIGNUP_PRIVACY_URL: `https://app.example.test${privacyPath}`,
  VITE_SIGNUP_EFFECTIVE_DATE: effectiveDate,
})
const { version: BUNDLE_VERSION, paths: BUNDLE_PATHS, preparedOn: PREPARED_ON } = SIGNUP_DOCUMENT_BUNDLE
const bundled = (effectiveDate) => bundledSettings(BUNDLE_VERSION, BUNDLE_PATHS.terms, BUNDLE_PATHS.privacy, effectiveDate)

describe('저장소의 가입 문서', () => {
  const prepared = { ...SIGNUP_DOCUMENT_BUNDLE, preparedOn: '2000-06-01' } // 아래 날짜는 모두 테스트 전용
  const TODAY = '2000-06-15'
  const rejects = (settings, bundle, pattern) => {
    const result = resolveSignupDocuments(settings, bundle, TODAY)
    assert.equal(result.status, 'invalid', JSON.stringify({ settings, bundle }))
    assert.match(result.problems.join(), pattern)
  }

  it('v1은 원문 작성일만 두고 승인일·시행일은 저장소에 적지 않는다', () => {
    assert.equal(BUNDLE_VERSION, 'v1')
    assert.equal(PREPARED_ON, '2026-12-04')
    assert.deepEqual(Object.keys(SIGNUP_DOCUMENT_BUNDLE), ['version', 'preparedOn', 'paths'])
    assert.deepEqual(resolveSignupDocuments({}), { status: 'off' })
  })

  it('설정한 시행일이 되면 저장소 버전·경로로 켤 수 있다', () => {
    assert.equal(resolveSignupDocuments(bundled(TODAY), prepared, TODAY).status, 'ready')
    assert.equal(resolveSignupDocuments(bundled(prepared.preparedOn), prepared, TODAY).status, 'ready')
  })

  it('시행일을 설정하지 않았거나 시행일 전이면 켤 수 없다 (한국 날짜 기준)', () => {
    rejects(bundled(''), prepared, /VITE_SIGNUP_EFFECTIVE_DATE: 비어 있음/)
    rejects(bundled('2000-06-16'), prepared, /VITE_SIGNUP_EFFECTIVE_DATE: .*시행일 전/)
    assert.equal(kstDate(Date.parse('2000-06-15T14:59:59Z')), '2000-06-15')
    assert.equal(kstDate(Date.parse('2000-06-15T15:00:00Z')), '2000-06-16')
  })

  it('원문 작성일이 올바르지 않으면 어떤 시행일로도 켤 수 없다', () => {
    for (const preparedOn of [null, '작성', '2000-02-30']) {
      rejects(bundled(TODAY), { ...prepared, preparedOn }, /VITE_SIGNUP_EFFECTIVE_DATE: .*작성일/)
    }
  })

  it('실제 날짜가 아니거나 원문 작성일보다 앞선 시행일은 버리고, 가입 설정이 비어 있어도 invalid', () => {
    for (const value of ['2000-05-31', '2000-02-30', '2000-13-01', '2000/06/15', '미정', '20000615']) {
      const source = { [EFFECTIVE_DATE_ENV]: value }
      rejects(source, prepared, /VITE_SIGNUP_EFFECTIVE_DATE: /)
      rejects(bundled(value), prepared, /VITE_SIGNUP_EFFECTIVE_DATE: /)
      const scheduled = scheduleBundle(source, prepared, TODAY)
      assert.equal(scheduled.effectiveDate, null, value)
      assert.equal(scheduled.inForce, false, value)
    }
  })

  it('가입 설정 없이 시행일만 넣는 문서 공개 단계는 off', () => {
    for (const date of [TODAY, '2000-06-16']) {
      assert.deepEqual(resolveSignupDocuments({ [EFFECTIVE_DATE_ENV]: date }, prepared, TODAY), { status: 'off' })
    }
    assert.equal(scheduleBundle({ [EFFECTIVE_DATE_ENV]: TODAY }, prepared, TODAY).inForce, true)
    assert.equal(scheduleBundle({ [EFFECTIVE_DATE_ENV]: '2000-06-16' }, prepared, TODAY).inForce, false)
  })

  it('시행 중이어도 뒤바뀐 링크, 다른 버전, 다른 주소의 문서와 섞이면 거부한다', () => {
    for (const mixed of [
      bundledSettings(BUNDLE_VERSION, BUNDLE_PATHS.privacy, BUNDLE_PATHS.terms, TODAY),
      bundledSettings('test-only.2', BUNDLE_PATHS.terms, BUNDLE_PATHS.privacy, TODAY),
      bundledSettings(BUNDLE_VERSION, '/terms', BUNDLE_PATHS.privacy, TODAY),
    ]) {
      assert.equal(resolveSignupDocuments(mixed, prepared, TODAY).status, 'invalid', JSON.stringify(mixed))
    }
  })

  it('가입자에게 보이는 원문은 서비스를 포트폴리오로 소개하거나 원문 승인을 주장하지 않는다', () => {
    assert.doesNotMatch(JSON.stringify(SIGNUP_DOCUMENT_CONTENT), /포트폴리오|portfolio|승인/i)
  })

  it('원문은 수탁·국외 이전 미확인과 보유·파기 절차 미검증을 밝힌다', () => {
    const privacy = JSON.stringify(SIGNUP_DOCUMENT_CONTENT.privacy)
    assert.match(privacy, /처리 위탁\(수탁자와 위탁 업무\)과 국외 이전.*세부는 아직 확인하지 못했습니다/)
    assert.match(privacy, /보유·삭제·파기 내용은 운영 환경에서 실제로 이행되는지 검증하지 않았습니다/)
    assert.match(privacy, /탈퇴·삭제·파기 절차는 아직 만들거나 실행해 확인하지 않았습니다/)
  })

  it('마케팅 미발송과 30일 목표, 없는 기능을 구현된 것으로 쓰지 않는다', () => {
    const privacy = JSON.stringify(SIGNUP_DOCUMENT_CONTENT.privacy)
    const terms = JSON.stringify(SIGNUP_DOCUMENT_CONTENT.terms)
    assert.match(privacy, /마케팅 수신 동의를 받지 않습니다/)
    assert.match(privacy, /30일 이내 보관을 운영 목표로 합니다\. 30일이 지났다고 자동으로 삭제하는 설정은 없어/)
    assert.match(terms, /아직 회원 탈퇴 기능이 없습니다/)
    assert.match(terms, /재설정\(이메일 발송\) 기능은 현재 제공하지 않습니다/)
    assert.doesNotMatch(privacy + terms, /초안/)
  })
})

/** 화면 하나를 주어진 빌드 설정으로 Vite SSR 렌더링한다 (초기 화면만. 클릭·제출은 확인하지 않는다). */
async function renderView(viewPath, vars, meta = {}) {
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
    const [{ default: View }, { createSSRApp }, { renderToString }, { createMemoryHistory, createRouter }] = await Promise.all([
      vite.ssrLoadModule(viewPath),
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
    ])
    const app = createSSRApp(View)
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', meta, component: { render: () => null } }] })
    app.use(router)
    await router.push('/')
    const html = await renderToString(app)
    // 화면이 불러온 앱 인증 세션의 BroadcastChannel을 닫아야 테스트 프로세스가 끝난다
    ;(await vite.ssrLoadModule('/src/auth/appSession.js')).authSession.dispose()
    return html
  } finally {
    await vite?.close()
    restore()
  }
}

const renderSignup = (vars) => renderView('/src/views/auth/SignupView.vue', vars)

const tagWith = (html, tag, marker) => (html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? []).find((t) => t.includes(marker))
const isDisabled = (tag) => /\sdisabled(?=[\s=>])/.test(tag)

describe('회원가입 화면 (SSR 초기 렌더링)', () => {
  it('off(기본): 문서 링크·버전 없이 기존 가입 흐름을 유지한다', async () => {
    const html = await renderSignup(EMPTY)
    assert.match(html, /가입 문서는 아직 이 화면에 연결되지 않았습니다\./)
    assert.doesNotMatch(html, /agreement-link|\/legal\/|초안|문서 버전: |role="alert"/)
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
    assert.doesNotMatch(html, /초안|\/legal\/v1/)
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

describe('시행일에 따른 가입 문서 화면 (SSR 초기 렌더링)', () => {
  it('시행일 없이 저장소 버전을 켜면 개발 서버는 링크 없이 동의·제출을 막는다', async () => {
    const html = await renderSignup(bundled(''))
    assert.doesNotMatch(html, /agreement-link|\/legal\//)
    assert.ok(isDisabled(tagWith(html, 'button', 'type="submit"')))
    assert.ok(isDisabled(tagWith(html, 'fieldset', 'agreements')))
  })

  it('원문 작성일 이후의 시행일을 넣으면 저장소 문서 링크와 v1을 보여 준다', async () => {
    const html = await renderSignup(bundled(PREPARED_ON))
    for (const path of Object.values(BUNDLE_PATHS)) {
      assert.ok(tagWith(html, 'a', `href="https://app.example.test${path}"`), path)
    }
    assert.ok(html.includes('문서 버전: v1'))
    assert.ok(!isDisabled(tagWith(html, 'button', 'type="submit"')))
  })

  const renderDocument = (kind, effectiveDate) =>
    renderView('/src/views/legal/LegalDocumentView.vue', { ...EMPTY, [EFFECTIVE_DATE_ENV]: effectiveDate }, { document: kind })

  it('시행일이 없으면 시행 전 문서로 보여 준다', async () => {
    for (const kind of ['terms', 'privacy']) {
      const html = await renderDocument(kind, '')
      assert.ok(html.includes(`${SIGNUP_DOCUMENT_CONTENT[kind].title} (시행 전)</h1>`), kind)
      assert.ok(html.includes('문서 버전 v1 · 시행일 미정'), kind)
      assert.doesNotMatch(html, /승인/)
      assert.match(html, /회원가입에서 동의를 받는 대상이 아닙니다/)
    }
  })

  it('시행일이 되면 버전·시행일만 보여 주고, 미래의 시행일은 시행 전이다', async () => {
    for (const kind of ['terms', 'privacy']) {
      const html = await renderDocument(kind, PREPARED_ON)
      assert.ok(html.includes(`${SIGNUP_DOCUMENT_CONTENT[kind].title}</h1>`), kind)
      assert.ok(html.includes(`문서 버전 v1 · 시행일 ${PREPARED_ON}`), kind)
      assert.doesNotMatch(html, /승인/)
      assert.doesNotMatch(html, /시행 전/)
    }
    const future = await renderDocument('terms', '9999-01-01')
    assert.ok(future.includes('(시행 전)</h1>'))
    assert.ok(future.includes('시행일 9999-01-01'))
  })
})

describe('빌드 설정 검사', () => {
  const work = mkdtempSync(join(tmpdir(), 'agrihungry-docs-build-'))
  after(() => rmSync(work, { recursive: true, force: true }))

  function build(name, vars) {
    const outDir = join(work, name)
    const result = spawnSync(
      process.execPath,
      // --bypass-lock: buildIsolation.test.mjs의 빌드와 병렬로 돈다(결과 폴더는 서로 다르다). 없으면 Vite CLI 잠금에 걸린다.
      [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--bypass-lock', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'],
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

  it('설정이 없으면(off) 빌드된다', () => {
    const result = build('off', EMPTY)
    assert.equal(result.code, 0, result.output)
  })

  it('시행일 없이 저장소 버전을 켜거나 시행일이 원문 작성일보다 앞서면 빌드가 실패한다', () => {
    for (const [name, vars] of [
      ['unscheduled', bundled('')],
      ['backdated', { ...EMPTY, [EFFECTIVE_DATE_ENV]: '2026-12-03' }],
    ]) {
      const result = build(name, vars)
      assert.notEqual(result.code, 0, name)
      assert.match(result.output, /VITE_SIGNUP_EFFECTIVE_DATE:/, name)
    }
  })

  it('원문 작성일 이후 시행일과 저장소 문서 설정은 빌드되고 시행일·버전이 번들에 들어간다', () => {
    const result = build('bundled', bundled(PREPARED_ON))
    assert.equal(result.code, 0, result.output)
    const bundle = bundleOf(result.outDir)
    for (const value of Object.values(bundled(PREPARED_ON))) assert.ok(bundle.includes(value), value)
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
