import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

/**
 * SCRUM-155: v5.1 수정 시안(2026-12-17) 1차 — 공통 껍데기.
 * 로고(벼 아이콘)·서비스명 "Agrimate"·PC 상단/하단·제목 막대·모바일 큰 제목 상단바·글 정보 줄·팔로우 수.
 * 실제 폭별 위치·색 측정은 브라우저에서 따로 했다(.claude/scrum155-report/report.md). 여기서는 규칙 원문과 렌더 결과를 고정한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
/** `selector {…}` 한 규칙의 본문 (첫 번째로 맞는 것) */
const rule = (selector, from = css) => {
  const at = from.indexOf(`${selector} {`)
  assert.ok(at >= 0, `${selector} 규칙이 있다`)
  return from.slice(at, from.indexOf('}', at))
}
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })

describe('로고: 벼 아이콘 이미지', () => {
  it('저장소 안의 투명 PNG를 쓰고, 틀·바탕색·"들" 글자가 없다', () => {
    const file = new URL('../src/assets/brand/logo-rice.png', import.meta.url)
    assert.ok(existsSync(file))
    const png = readFileSync(file)
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    assert.equal(png[25], 6, 'RGBA(투명 배경) PNG') // IHDR color type 6
    const mark = rule('.brand-mark')
    assert.match(mark, /url\('\.\.\/assets\/brand\/logo-rice\.png'\)/)
    assert.match(mark, /width: 28px;/)
    assert.match(mark, /height: 28px;/)
    assert.doesNotMatch(mark, /border-radius|background-color|var\(--color-primary\)/)
    assert.doesNotMatch(css, /\.brand-mark::before/)
    assert.doesNotMatch(css, /content: '들'/)
  })

  it('PC 하단 로고는 26px, 모든 로고 마크는 장식(aria-hidden)이다', () => {
    assert.match(css, /\.site-footer \.brand-mark \{[^}]*width: 26px;[^}]*height: 26px;/)
    for (const file of ['src/App.vue', 'src/components/common/SiteFooter.vue', 'src/views/auth/LoginView.vue']) {
      const marks = read(file).match(/<span class="brand-mark"[^>]*>/g) ?? []
      assert.ok(marks.length > 0, file)
      for (const m of marks) assert.match(m, /aria-hidden="true"/, file)
    }
  })

  it('로그인 화면 로고는 36px이다(시안)', () => {
    assert.match(css, /\.auth-brand \.brand-mark \{[^}]*width: 36px;[^}]*height: 36px;/)
  })

  it('파비콘은 벼 아이콘 PNG이고 index.html이 그것을 가리킨다 (SCRUM-156, 옛 SVG는 없다)', () => {
    assert.ok(existsSync(new URL('../public/favicon.png', import.meta.url)))
    assert.ok(!existsSync(new URL('../public/favicon.svg', import.meta.url)))
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    assert.match(html, /<link rel="icon" href="\/favicon\.png" type="image\/png" \/>/)
    assert.doesNotMatch(html, /favicon\.svg/)
    const png = readFileSync(new URL('../public/favicon.png', import.meta.url))
    assert.equal(png.readUInt32BE(16), 192) // 너비
    assert.equal(png.readUInt32BE(20), 192) // 높이
  })
})

describe('서비스명 "Agrimate"', () => {
  it('화면에 보이는 문구에는 소문자 "agrimate"가 남지 않는다 (가입 문서 원문·저장소 키·주소·주석 제외)', () => {
    const files = [...walk(join(root, 'src')), join(root, 'index.html'), join(root, 'mock-server/subscriptionMock.js')].filter(
      (f) => /\.(vue|js|html)$/.test(f) && !f.replaceAll('\\', '/').includes('/src/legal/'),
    )
    const found = []
    for (const file of files) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (!/agrimate/.test(line)) return
          const trimmed = line.trim()
          if (/^(\/\/|\/\*|\*|<!--)/.test(trimmed)) return
          if (/agrimate\.[a-zA-Z]|agrimate\.site/.test(line)) return // 저장소 키·도메인
          found.push(`${file}:${i + 1}`)
        })
    }
    assert.deepEqual(found, [])
  })

  it('문서 제목은 "… | Agrimate", 상단·하단·로그인의 서비스명도 Agrimate다', () => {
    assert.match(read('src/router/index.js'), /`\$\{title\} \| Agrimate` : 'Agrimate'/)
    assert.match(read('index.html'), /<title>Agrimate<\/title>/)
    assert.match(read('src/components/common/SiteFooter.vue'), /<span class="site-footer__name">Agrimate<\/span>/)
    assert.match(read('src/views/auth/LoginView.vue'), /<\/span>Agrimate<\/p>/)
    assert.match(read('src/App.vue'), /<span class="brand-name">Agrimate<\/span>/)
    assert.doesNotMatch(read('src/views/auth/LoginView.vue'), /들녘/)
  })

  it('가입 문서 원문(src/legal)은 바꾸지 않는다', () => {
    const legal = walk(join(root, 'src/legal')).map((f) => readFileSync(f, 'utf8')).join('\n')
    assert.match(legal, /agrimate/)
  })
})

describe('PC 상단 메뉴 (768px 이상)', () => {
  const wide = css.slice(css.indexOf('@media (min-width: 768px) {\n  :root {\n    --header-height'))
  it('72px: 안쪽 71px + 아래 선 1px, 현재 메뉴는 Bold + 아래 3px 막대', () => {
    assert.match(wide, /--header-height: 72px;/)
    assert.match(wide, /\.header-inner \{[^}]*min-height: 71px;/)
    assert.match(wide, /\.main-nav \.nav-link\.is-active \{[^}]*font-weight: 700;/)
    assert.match(wide, /\.main-nav \.nav-link\.is-active::after \{[^}]*bottom: -1px;[^}]*height: 3px;/)
    assert.match(rule('.app-header'), /border-bottom: 1px solid var\(--color-border\);/)
  })

  it('로그인 버튼은 84×40 초록 배경·흰 글씨, 검색 칸은 280×40 #f4f6f5 바탕에 안내 글자 #9aa19d', () => {
    assert.match(css, /\.account-nav \.header-login \{[^}]*min-width: 84px;[^}]*min-height: 40px;/)
    assert.match(rule('.account-nav .header-login'), /background: var\(--color-primary\);[^}]*color: var\(--color-primary-contrast\);/)
    assert.match(css, /width: 280px;\s*height: 40px;[^}]*background: var\(--color-bg\);/)
    assert.match(css, /\.header-search-form input::placeholder \{[^}]*color: var\(--color-faint\);/)
    assert.match(css, /--color-faint: #9aa19d;/)
  })

  it('홈 사진 위(--hero): 투명 바탕, 메뉴 흰 글씨(현재 흰 막대·나머지 75%), 검색 칸 흰색 15%, 로그인 버튼 흰 배경·초록 글씨 (SCRUM-161)', () => {
    const home = css.slice(css.indexOf('/* 768px 이상의 홈'), css.indexOf('/* main / footer */'))
    assert.doesNotMatch(home, /background: var\(--color-primary\);/) // 초록 홈 헤더 바탕은 없다
    assert.match(home, /\.app-header--home\.app-header--hero,\s*\.app-header--home\.app-header--hero\.is-scrolled \{[^}]*background: none;/)
    assert.match(home, /\.main-nav \.nav-link \{\s*color: rgba\(255, 255, 255, 0\.75\);/)
    assert.match(home, /\.nav-link\.is-active::after \{\s*background: var\(--color-primary-contrast\);/)
    assert.match(home, /\.header-search-form \{[^}]*background: rgba\(255, 255, 255, 0\.15\);/)
    assert.match(home, /\.header-login \{[^}]*background: var\(--color-primary-contrast\);[^}]*color: var\(--color-primary\);/)
  })

  it('헤더 바탕에는 전환이 없다(홈↔다른 화면에서 색이 섞여 깜빡이지 않는다)', () => {
    // 메뉴 밑줄의 미끄러짐·흐려짐(SCRUM-172)만 예외다: 목록의 ::after라 바탕색은 전환하지 않는다.
    const shell = css.slice(css.indexOf('/* header / nav'), css.indexOf('/* main / footer */')).replace(/\.main-nav \.nav-list\[data-(?:slider|slide)\]::after \{[^}]*\}/g, '')
    assert.doesNotMatch(shell, /transition/)
  })

  it('첫 화면으로 가기 전에는 주소창 경로로 홈 여부를 정한다(초록 머리가 잠깐 비치지 않는다)', () => {
    const app = read('src/App.vue')
    assert.match(app, /const headerPath = computed\(\(\) => trimPath\(route\.matched\.length > 0 \|\| typeof window === 'undefined' \? route\.path : window\.location\.pathname\)\)/)
    assert.match(app, /const isHome = computed\(\(\) => headerPath\.value === '\/'\)/)
  })
})

describe('PC 하단', () => {
  it('흰 바탕 60px, 로고 + Agrimate 왼쪽, 약관 링크 오른쪽(#6b7570 13px)', () => {
    const footer = css.slice(css.indexOf('/* PC 하단 (v5.1'), css.indexOf('.app-main:focus,'))
    assert.match(footer, /display: block;\s*background: var\(--color-surface\);\s*color: var\(--color-sub\);\s*font-size: 0\.8125rem;/)
    assert.match(footer, /min-height: 60px;/)
    assert.match(footer, /\.site-footer__brand \{[^}]*color: var\(--color-text\);/)
    assert.match(footer, /\.site-footer__links \{[^}]*margin: 0 0 0 auto;/)
    assert.equal(read('src/styles/base.css').includes('--color-sub: #6b7570;'), true)
    const component = read('src/components/common/SiteFooter.vue')
    assert.match(component, /<RouterLink :to="paths\.terms">이용약관<\/RouterLink>/)
    assert.match(component, /<RouterLink :to="paths\.privacy">개인정보처리방침<\/RouterLink>/)
  })
})

describe('PC 제목 막대 (공통 규칙 하나)', () => {
  const block = css.slice(css.indexOf('/* 제목 막대 (v5.1 시안'), css.indexOf('.notice {'))
  it('768px 이상에만 있고, 폭 4px·모서리 2px·초록, 제목은 막대에서 12px 떨어진다', () => {
    assert.match(block, /^\/\* 제목 막대[\s\S]*?\*\/\n@media \(min-width: 768px\) \{/)
    assert.match(block, /padding-left: 16px;/)
    assert.match(block, /width: 4px;\s*height: 28px;[^}]*border-radius: 2px;\s*background: var\(--color-primary\);/)
    assert.doesNotMatch(block, /\.price-page \.price-page__head > \.page-title::before/) // 가격도 28px 공통 (SCRUM-166)
  })

  it('대상 화면의 제목이 모두 한 규칙에 들어 있고, 홈·글쓰기·로그인 제목은 없다', () => {
    for (const sel of ['.price-page__head > .page-title', '.board-head > .page-title', '.search__title', '.ch-head > .page-title', '.watch-head__title > .page-title', '.profile-page__title', '.notifications-page .sub-bar__title', '.sub-page > .auth-topbar .post-topbar__title', '.profile-quiet-topbar .post-topbar__title']) {
      assert.ok(block.includes(sel), sel)
    }
    assert.doesNotMatch(block, /home-head|post-form|sub-bar__title(?!\n)[^,]*post-form|auth-page/)
  })

  it('PC 화면 제목은 가격·게시판·검색 모두 30px이고, 가격 지역 이름은 작물 이름과 같은 크기다 (SCRUM-166)', () => {
    assert.match(css, /\.price-page \.price-page__head \.page-title \{[^}]*font-size: 1\.875rem;\s*line-height: 42px;/)
    assert.match(css, /\.price-explorer--prices \.region-button__name \{\s*font-size: 1rem;/)
    assert.match(css, /@media \(min-width: 768px\) \{\n  \.price-explorer--prices \.region-button__name \{\s*font-size: 1\.0625rem;/)
    assert.ok(css.lastIndexOf('.price-explorer--prices .region-button__name {\n    font-size: 1.0625rem') > css.indexOf('.price-explorer--prices .region-button__name {\n  font-size: 1rem'))
    assert.doesNotMatch(css, /\.home-prices[^{]*\.region-button__name/)
    assert.match(css, /\.board-head \.page-title,\s*\.search__title \{[^}]*font-size: 1\.875rem;/)
  })
})

describe('모바일 큰 제목 상단바 (767px 이하)', () => {
  const mobile = css.slice(css.indexOf('/* 큰 제목 상단바 (SCRUM-155)'), css.indexOf('/* 홈만 초록 머리 */'))
  it('화면 바탕과 같은 바탕·아래 선 없음, 제목 28px Bold', () => {
    assert.match(mobile, /\.app-header--tab \{\s*border-bottom: 0;\s*background: var\(--color-bg\);/)
    assert.match(mobile, /\.header-title \{[^}]*font-size: 1\.75rem;\s*font-weight: 700;\s*line-height: 39px;/)
  })

  it('비로그인 로그인 버튼은 흰 배경·1px 초록 테두리·13px Bold·높이 30px·완전히 둥글고, 눌리는 영역은 44px 이상이다', () => {
    assert.match(mobile, /\.header-login \{[^}]*height: 30px;[^}]*border: 1px solid var\(--color-primary\);\s*border-radius: 15px;\s*background: var\(--color-surface\);\s*color: var\(--color-primary\);\s*font-size: 0\.8125rem;\s*font-weight: 700;/)
    assert.match(mobile, /\.header-login::before \{\s*position: absolute;\s*inset: -7px -3px;/)
  })

  it('홈의 초록 머리와 뒤로 가기형 머리는 구조를 바꾸지 않는다', () => {
    assert.match(css, /\.app-header--home \{\s*border-bottom: 0;\s*background: var\(--color-primary\);/)
    assert.match(css, /\.app-header--bare/)
  })
})

describe('글 정보 줄', () => {
  let vite
  let renderPostRows
  let renderPreview
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }, rows, preview] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
      vite.ssrLoadModule('/src/components/board/PostRows.vue'),
      vite.ssrLoadModule('/src/components/price/PostPreviewCards.vue'),
    ])
    const empty = { render: () => null }
    const render = async (component, props) => {
      const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/x/:postId', name: 'post-detail', component: empty }, { path: '/', component: empty }] })
      router.push('/')
      await router.isReady()
      return renderToString(createSSRApp(component, props).use(router))
    }
    renderPostRows = (posts) => render(rows.default, { posts })
    renderPreview = (posts) => render(preview.default, { title: '관련 글', state: { status: 'success', data: posts, error: null }, linkDetail: false })
  })
  after(async () => vite.close())

  const post = (extra = {}) => ({
    postId: 1,
    category: 'PEST',
    item: null,
    title: '제목',
    excerpt: '내용',
    thumbnailUrl: null,
    author: { nickname: '농부김씨', withdrawn: false },
    createdAt: '2026-12-17T01:00:00Z',
    edited: false,
    viewCount: 34,
    likeCount: 5,
    commentCount: 3,
    ...extra,
  })
  const text = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, ' ').replace(/\s+/g, ' ').trim()

  it('게시판·검색·프로필 목록 줄: "이름 시간" + 조회·좋아요·댓글, "·" 글자 없음', async () => {
    const html = await renderPostRows([post()])
    const foot = html.match(/<p class="post-card__foot">([\s\S]*?)<\/p>/)[1]
    assert.match(foot, /^<span class="post-card__by"><span class="post-card__author">농부김씨<\/span> <time/)
    assert.match(foot, /<span class="post-card__stats"><span>조회 34<\/span> <span>좋아요 5<\/span> <span>댓글 3<\/span><\/span>$/)
    // 낭독기·텍스트 추출에서 시간과 조회가 붙지 않도록 두 묶음 사이에 실제 공백이 있다(화면에서는 flex 안이라 보이지 않는다).
    assert.match(foot, /<\/span> <span class="post-card__stats">/)
    assert.ok(!foot.includes('·'))
    assert.match(text(foot), /^농부김씨 .+ 조회 34 좋아요 5 댓글 3$/)
  })

  it('수정된 글도 목록 줄에는 "수정됨"을 붙이지 않는다(상세·댓글에서만 보인다)', async () => {
    const foot = (await renderPostRows([post({ edited: true })])).match(/<p class="post-card__foot">([\s\S]*?)<\/p>/)[1]
    assert.ok(!foot.includes('수정됨'))
    assert.match(text(foot), /^농부김씨 .+ 조회 34 좋아요 5 댓글 3$/)
  })

  it('홈·가격 관련 글 줄도 같은 모양이고, 조회 수가 없으면 조회를 뺀다', async () => {
    const html = await renderPreview([post(), post({ postId: 2, viewCount: undefined })])
    const metas = [...html.matchAll(/<p class="post-card__meta">([\s\S]*?)<\/p>/g)].map((m) => m[1])
    assert.equal(metas.length, 2)
    assert.match(text(metas[0]), /^농부김씨 .+ 조회 34 좋아요 5 댓글 3$/)
    assert.match(text(metas[1]), /^농부김씨 .+ 좋아요 5 댓글 3$/)
    assert.ok(metas.every((m) => !m.includes('·')))
  })

  it('넓은 간격은 글자가 아니라 CSS 여백이고, 내 프로필 글 줄은 작성자를 숨긴다', () => {
    assert.match(css, /\.post-card__meta \{[^}]*gap: 0 12px;/)
    assert.match(css, /\.board \.post-card__foot \{[^}]*gap: 0 12px;/)
    assert.match(css, /\.profile-tabs \.post-card__foot \{[^}]*gap: 0 12px;/)
    assert.match(css, /\.post-card__by \{[^}]*gap: 0 12px;/)
    assert.match(css, /\.post-card__stats \{[^}]*margin-left: auto;[^}]*gap: 0 12px;/)
    // 767px 이하: 사진 있는 줄의 정보 줄은 사진 아래에서 시작하고 전체 폭(오른쪽 여백 없음), 768px 이상은 사진 옆 120px
    assert.match(css, /@media \(max-width: 767px\) \{\s*\.post-rows \.has-photo \{[^}]*flex-direction: column;[^}]*min-height: 101px;[^}]*\}\s*\.post-rows \.has-photo \.post-card__foot \{\s*margin: auto 0 0;\s*padding-top: 6px;/)
    assert.doesNotMatch(css, /\.post-rows \.has-photo \.post-card__foot \{\s*margin-right: 86px;/)
    assert.match(css, /\.post-rows \.has-photo \.post-card__foot \{\s*margin-right: 120px;/)
    assert.match(css, /\.profile-tabs \.post-rows \.has-photo \.post-card__foot \{\s*margin-right: 120px;/)
    // 홈·가격 미리보기: 모바일은 정보 줄에 사진 여백을 두지 않고 사진 아래로 내리며, 조회·좋아요·댓글 글자는 이름·시간과 같다
    assert.match(css, /\.post-preview \.post-card:has\(\.post-card__photo\) :is\(\.post-card__title, \.post-card__excerpt, \.post-card__badges\) \{\s*padding-right: 86px;/)
    assert.match(css, /\.post-preview \.post-card:has\(\.post-card__photo\) \.post-card__meta \{\s*margin-top: auto;\s*padding-top: 6px;/)
    assert.match(css, /\.post-preview \.post-card__stats \{\s*font-size: inherit;/)
    assert.doesNotMatch(css, /post-card__foot > \* \+ \*::before/)
    assert.doesNotMatch(css, /post-card__meta > \* \+ \*::before/)
    assert.match(css, /\.profile-page--mine \.profile-tabs--posts \.post-card__author \{\s*display: none;/)
  })
})

describe('팔로잉·팔로워 수', () => {
  it('숫자만 보이고 접근성 이름에는 "명"이 남는다', () => {
    const summary = read('src/components/profile/ProfileSummary.vue')
    assert.match(summary, /:aria-label="`팔로잉 \$\{profile\.followingCount\}명`">\{\{ profile\.followingCount \}\}<\/RouterLink>/)
    assert.match(summary, /:aria-label="`팔로워 \$\{profile\.followerCount\}명`">\{\{ profile\.followerCount \}\}<\/RouterLink>/)
    assert.doesNotMatch(summary, /\}\}명</)
  })

  it('챌린지 참여자 수의 "명"은 그대로다', () => {
    const ch = walk(join(root, 'src/components/challenges')).map((f) => readFileSync(f, 'utf8')).join('\n')
    assert.match(ch, /\}\}명/)
  })
})
