import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * SCRUM-17 빌드 격리 회귀 + SCRUM-60 mock 모듈 검사.
 * NODE_ENV=development, VITE_USE_MOCK=true로 vite build를 해도 개발 mock 진입점·API mock이 운영 번들에 없어야 한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const checkBuild = join(root, 'scripts', 'check-build.mjs')
const work = mkdtempSync(join(tmpdir(), 'agrihungry-build-'))
after(() => rmSync(work, { recursive: true, force: true }))

function run(args, env = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  })
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` }
}

describe('build isolation', () => {
  it('NODE_ENV=development VITE_USE_MOCK=true 빌드도 check:build를 통과한다', () => {
    const outDir = join(work, 'dev-env-build')
    const build = run([viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
      NODE_ENV: 'development',
      VITE_USE_MOCK: 'true',
    })
    assert.equal(build.code, 0, build.output)
    const check = run([checkBuild, '--dist', outDir])
    assert.equal(check.code, 0, check.output)
    assert.match(check.output, /\[check:build\] PASS/)
  })

  it('SCRUM-76: 개발 프록시 대상이 설정돼 있어도(mock과 동시) 빌드는 프록시를 쓰지 않고 주소가 번들에 없다', () => {
    const outDir = join(work, 'proxy-env-build')
    // 빌드는 프록시 설정을 읽지 않으므로 개발 서버에서는 거부되는 mock+proxy 조합도 빌드는 그대로 성공해야 한다.
    const proxyEnv = {
      NODE_ENV: 'development',
      VITE_USE_MOCK: 'true',
      AGRIHUNGRY_DEV_API_PROXY_TARGET: 'http://127.0.0.1:18937',
    }
    const build = run([viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], proxyEnv)
    assert.equal(build.code, 0, build.output)
    assert.doesNotMatch(build.output, /dev api proxy/)
    const check = run([checkBuild, '--dist', outDir], proxyEnv)
    assert.equal(check.code, 0, check.output)
    assert.match(check.output, /\[check:build\] PASS/)
  })

  it('SCRUM-47: VITE_PRICE_API=live 빌드도 개발 mock 가격 모듈을 포함하지 않는다', () => {
    const outDir = join(work, 'live-price-build')
    const liveEnv = { NODE_ENV: 'development', VITE_USE_MOCK: 'true', VITE_PRICE_API: 'live' }
    const build = run([viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], liveEnv)
    assert.equal(build.code, 0, build.output)
    const check = run([checkBuild, '--dist', outDir], liveEnv)
    assert.equal(check.code, 0, check.output)
    assert.match(check.output, /\[check:build\] PASS/)
  })

  const synthetic = {
    AGRIHUNGRY_DEV_SYNTHETIC_PRICE: 'true',
    AGRIHUNGRY_DEV_API_PROXY_TARGET: 'http://127.0.0.1:18937',
    VITE_PRICE_API: 'live',
    VITE_USE_MOCK: 'false',
  }
  for (const [name, env] of [
    ['합성 설정 하나만', { AGRIHUNGRY_DEV_SYNTHETIC_PRICE: 'true' }],
    ['합성 설정 전부(production)', synthetic],
    ['합성 설정 전부 + NODE_ENV=development', { ...synthetic, NODE_ENV: 'development' }],
  ]) {
    it(`SCRUM-77: ${name}으로 빌드해도 합성 가격 코드·문구가 번들에 없다`, () => {
      const outDir = join(work, `synthetic-build-${Object.keys(env).length}`)
      const build = run([viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], env)
      assert.equal(build.code, 0, build.output)
      const check = run([checkBuild, '--dist', outDir], env)
      assert.equal(check.code, 0, check.output)
      const assets = join(outDir, 'assets')
      const scripts = readdirSync(assets).filter((f) => f.endsWith('.js'))
      const bundle = scripts.map((f) => readFileSync(join(assets, f), 'utf8')).join(';')
      assert.doesNotMatch(bundle, /SYNTHETIC|합성 시험|합성 가격/)
      assert.ok(!scripts.some((f) => /synthetic/i.test(f)), '합성 소스 청크가 없다')
      // 실제 API 계약(KAMIS)은 live 빌드에 그대로 남는다
      if (env.VITE_PRICE_API === 'live') assert.match(bundle, /KAMIS/)
    })
  }

  it('SCRUM-77: check:build는 합성 가격 소스가 번들에 있으면 실패한다', () => {
    const fake = join(work, 'synthetic-leaky-dist')
    mkdirSync(join(fake, 'assets'), { recursive: true })
    writeFileSync(join(fake, 'index.html'), '<!doctype html><script src="/assets/a.js"></script>')
    // 실제 합성 소스 파일을 그대로 넣어 검사 표식이 소스와 어긋나지 않았는지 확인한다.
    const module = readFileSync(join(root, 'src', 'features', 'prices', 'syntheticPriceSource.js'), 'utf8')
    writeFileSync(join(fake, 'assets', 'a.js'), `const base="/api/v1";${module}`)
    const check = run([checkBuild, '--dist', fake])
    assert.equal(check.code, 1, check.output)
    assert.match(check.output, /합성 가격 출처를 받는 코드/)
    assert.match(check.output, /합성 가격 시연 화면 문구/)
  })

  it('check:build는 개발 프록시 대상 주소가 번들에 있으면 실패한다', () => {
    const fake = join(work, 'proxy-leaky-dist')
    mkdirSync(join(fake, 'assets'), { recursive: true })
    writeFileSync(join(fake, 'index.html'), '<!doctype html><script src="/assets/a.js"></script>')
    writeFileSync(join(fake, 'assets', 'a.js'), 'const base="/api/v1";const t="http://127.0.0.1:18937";')
    const check = run([checkBuild, '--dist', fake], { AGRIHUNGRY_DEV_API_PROXY_TARGET: 'http://127.0.0.1:18937' })
    assert.equal(check.code, 1, check.output)
    assert.match(check.output, /개발 프록시 대상 주소/)
    assert.doesNotMatch(check.output, /18937/, '검사 결과에 대상 주소 원문을 출력하지 않는다')
  })

  it('check:build는 개발 mock 표식이 있으면 실패한다 (검사 자체가 유효한지 확인)', () => {
    const fake = join(work, 'leaky-dist')
    mkdirSync(join(fake, 'assets'), { recursive: true })
    writeFileSync(join(fake, 'index.html'), '<!doctype html><script src="/assets/a.js"></script>')
    writeFileSync(
      join(fake, 'assets', 'a.js'),
      'const base="/api/v1";const r="/dev/api-cursor";const m="AGRIHUNGRY_DEV_MOCK_API";const c="/__mock-auth/control";const p="AGRIHUNGRY_DEV_MOCK_PRICE";',
    )
    const check = run([checkBuild, '--dist', fake])
    assert.equal(check.code, 1, check.output)
    assert.match(check.output, /AGRIHUNGRY_DEV_MOCK_API/)
    assert.match(check.output, /AGRIHUNGRY_DEV_MOCK_PRICE/)
    assert.match(check.output, /\/dev\/api-cursor/)
    assert.match(check.output, /__mock-auth/)
  })

  it('SCRUM-86: 개발용 틀 항목(DEV 상태 확인·개발 진단 푸터)은 빌드에 없고, 글꼴은 조각 파일로 함께 배포된다', () => {
    const outDir = join(work, 'shell-build')
    const build = run([viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
      NODE_ENV: 'development',
      VITE_USE_MOCK: 'true',
    })
    assert.equal(build.code, 0, build.output)
    const assets = readdirSync(join(outDir, 'assets'))
    const text = assets
      .filter((f) => /\.(js|css)$/.test(f))
      .map((f) => readFileSync(join(outDir, 'assets', f), 'utf8'))
      .join(';')
    for (const needle of ['DEV 상태 확인', 'env-api-base', 'env-mock', '/dev/mock-states']) {
      assert.ok(!text.includes(needle), `빌드 결과물에 ${needle} 가 없어야 한다`)
    }
    // 글꼴: 글자 조각(unicode-range)별 woff2 파일로 나뉘어 있고, CSS에 base64로 끼워 넣지 않았으며 font-display: swap이다.
    const fonts = assets.filter((f) => f.endsWith('.woff2'))
    assert.ok(fonts.length >= 90, `글꼴 조각 파일 수: ${fonts.length}`)
    const css = assets
      .filter((f) => f.endsWith('.css'))
      .map((f) => readFileSync(join(outDir, 'assets', f), 'utf8'))
      .join(';')
    assert.ok(!/data:font|data:application\/(font|x-font)/.test(css), '글꼴을 CSS에 인라인하지 않는다')
    assert.ok(css.includes('unicode-range'), 'unicode-range로 나뉜 글꼴')
    assert.ok(/font-display:\s*swap/.test(css), 'font-display: swap')
    assert.ok(!/https?:\/\/[^"')]*\.(woff2?|ttf|otf)/i.test(css), '외부 주소의 글꼴을 쓰지 않는다')
    const license = readFileSync(join(outDir, 'licenses', 'Pretendard-OFL.txt'), 'utf8')
    assert.match(license, /SIL OPEN FONT LICENSE Version 1\.1/)
  })

  it('check:build는 개발용 틀 항목이 번들에 있으면 실패한다', () => {
    const fake = join(work, 'shell-leaky-dist')
    mkdirSync(join(fake, 'assets'), { recursive: true })
    writeFileSync(join(fake, 'index.html'), '<!doctype html><script src="/assets/a.js"></script>')
    writeFileSync(join(fake, 'assets', 'a.js'), 'const base="/api/v1";const a="DEV 상태 확인";const b="env-api-base";')
    const check = run([checkBuild, '--dist', fake])
    assert.equal(check.code, 1, check.output)
    assert.match(check.output, /DEV 상태 확인/)
    assert.match(check.output, /env-api-base/)
  })
})
