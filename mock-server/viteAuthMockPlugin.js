// Vite 개발 서버 전용 플러그인: 인증 mock 미들웨어를 연결한다.
// vite.config.js가 `vite`(serve, preview 아님) + VITE_USE_MOCK=true일 때만 이 플러그인을 넣는다.
// apply: 'serve'로 vite build에는 적용되지 않고, configurePreviewServer가 없어 vite preview에도 연결되지 않는다.
import { createAuthMock } from './authMock.js'

export const AUTH_MOCK_PLUGIN_NAME = 'agrihungry-dev-auth-mock'

export function authMockPlugin({ basePath }) {
  return {
    name: AUTH_MOCK_PLUGIN_NAME,
    apply: 'serve',
    configureServer(server) {
      const mock = createAuthMock({ basePath })
      server.middlewares.use((req, res, next) => {
        mock.handle(req, res, next).catch(next)
      })
      server.config.logger.info(`  [dev auth mock] ${mock.basePath}/auth/*, /__mock-auth (VITE_USE_MOCK=true)`)
    },
  }
}
