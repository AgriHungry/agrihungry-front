import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { authMockPlugin } from './mock-server/viteAuthMockPlugin.js'
import {
  DEV_API_PROXY_ENV,
  DEV_API_PROXY_ENV_PREFIX,
  devApiProxyPlugin,
  resolveDevApiProxy,
} from './dev-server/devApiProxy.js'
import { DEV_SYNTHETIC_PRICE_ENV, devSyntheticPricePlugin, resolveDevSyntheticPrice } from './dev-server/devSyntheticPrice.js'
import { resolveSignupDocuments, signupDocumentsProblemMessage } from './src/auth/signupDocuments.js'
import { kstDate } from './src/legal/signupDocumentBundle.js'

export default defineConfig(({ command, mode, isPreview }) => {
  const isDevServer = command === 'serve' && !isPreview
  const root = fileURLToPath(new URL('.', import.meta.url))
  // 셸 환경 변수 > .env.[mode].local > ... > .env (Vite와 같은 규칙)
  const viteEnv = loadEnv(mode, root, 'VITE_')
  const useMock = String(viteEnv.VITE_USE_MOCK ?? '').trim().toLowerCase() === 'true'
  const apiBaseUrl = viteEnv.VITE_API_BASE_URL || '/api/v1'

  // 가입 문서 설정 (SCRUM-21): 불완전하거나 허용되지 않는 설정(초안·시행일 전 문서 포함)이면 빌드를 실패시킨다.
  // 개발 서버는 경고하고 화면에서 가입을 막는다. 시행일 도래는 빌드(개발 서버 시작) 날짜로 판단하고 화면도 같은 날짜를 쓴다.
  const buildDate = kstDate()
  const signupDocuments = resolveSignupDocuments(viteEnv, undefined, buildDate)
  if (signupDocuments.status === 'invalid') {
    if (command === 'build') throw new Error(signupDocumentsProblemMessage(signupDocuments))
    if (isDevServer) console.warn(signupDocumentsProblemMessage(signupDocuments))
  }

  // 개발 전용 /api 프록시 (SCRUM-76): 개발 서버 + AGRIHUNGRY_DEV_API_PROXY_TARGET 설정 시에만. 기본 꺼짐.
  // VITE_ 접두사가 아니므로 대상 주소는 브라우저 번들에 들어가지 않는다. build·preview에서는 읽지 않는다.
  const devApiProxy = isDevServer
    ? resolveDevApiProxy({
        isDevServer,
        useMock,
        apiBaseUrl,
        rawTarget: loadEnv(mode, root, DEV_API_PROXY_ENV_PREFIX)[DEV_API_PROXY_ENV],
      })
    : null

  // 개발 전용 합성 가격 시연 (SCRUM-77): 개발 서버 + AGRIHUNGRY_DEV_SYNTHETIC_PRICE=true + live + 로컬 프록시일 때만. 기본 꺼짐.
  // build·preview에서는 읽지 않고 항상 false.
  const devSyntheticPrice = isDevServer
    ? resolveDevSyntheticPrice({
        isDevServer,
        raw: loadEnv(mode, root, DEV_API_PROXY_ENV_PREFIX)[DEV_SYNTHETIC_PRICE_ENV],
        useMock,
        priceApi: viteEnv.VITE_PRICE_API,
        hasLocalProxy: devApiProxy !== null,
      })
    : false

  // 테스트(node --test)가 띄우는 개발 서버는 의존성 사전 번들을 하지 않는다(SCRUM-105). 병렬로 뜬 서버들이 같은
  // node_modules/.vite/deps를 동시에 바꿔 ENOTEMPTY로 간헐 실패했다. 테스트는 ssrLoadModule과 HTTP 응답만 써서 사전 번들이 필요 없다.
  // NODE_TEST_CONTEXT는 Node 테스트 실행기가 테스트 프로세스에 넣는 값이다. npm run dev·build·preview는 그대로다.
  const isTestServer = isDevServer && Boolean(process.env.NODE_TEST_CONTEXT)

  return {
    ...(isTestServer ? { optimizeDeps: { noDiscovery: true, include: [] } } : {}),
    plugins: [
      vue(),
      // 개발 전용 인증 mock (SCRUM-23): 개발 서버 + VITE_USE_MOCK=true에서만 연결. 빌드·preview에는 없음.
      ...(isDevServer && useMock ? [authMockPlugin({ basePath: apiBaseUrl })] : []),
      ...(devApiProxy ? [devApiProxyPlugin(devApiProxy)] : []),
      ...(devSyntheticPrice ? [devSyntheticPricePlugin()] : []),
    ],
    // server.proxy만 설정한다. preview.proxy는 server.proxy를 물려받으므로 preview(isDevServer=false)에서는 비어 있다.
    ...(devApiProxy ? { server: { proxy: devApiProxy.proxy } } : {}),
    define: {
      // 개발 서버(vite / npm run dev)에서만 true인 컴파일 타임 상수.
      // import.meta.env.DEV는 NODE_ENV로 바뀔 수 있으므로(NODE_ENV=development vite build),
      // 개발 전용 코드(mock 진입점)는 이 값으로만 분기한다. vite build / vite preview에서는 항상 false.
      __AGRIHUNGRY_DEV_SERVER__: JSON.stringify(isDevServer),
      __AGRIHUNGRY_BUILD_DATE__: JSON.stringify(buildDate),
      // 개발 서버의 합성 가격 시연 모드에서만 true. vite build 결과물에서는 항상 false라 합성 소스 모듈이 제거된다.
      __AGRIHUNGRY_DEV_SYNTHETIC_PRICE__: JSON.stringify(devSyntheticPrice),
    },
    build: {
      // 글꼴 조각(woff2·woff)은 base64로 CSS에 끼워 넣지 않고 별도 파일로 둔다: 필요한 조각만 받는 방식을 지키려는 설정이다. 그 밖의 자산은 기본 규칙.
      // woff도 뺀다(SCRUM-161): @fontsource/gowun-dodum CSS는 woff2와 함께 woff(예비 형식)도 참조하므로, 작은 woff 조각이 CSS에 인라인되지 않게 한다.
      assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  }
})
