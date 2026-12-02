import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
})
