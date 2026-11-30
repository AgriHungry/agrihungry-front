import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { authMockPlugin } from './mock-server/viteAuthMockPlugin.js'

export default defineConfig(({ command, mode, isPreview }) => {
  const isDevServer = command === 'serve' && !isPreview
  // 셸 환경 변수 > .env.[mode].local > ... > .env (Vite와 같은 규칙)
  const viteEnv = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_')
  const useMock = String(viteEnv.VITE_USE_MOCK ?? '').trim().toLowerCase() === 'true'

  return {
    plugins: [
      vue(),
      // 개발 전용 인증 mock (SCRUM-23): 개발 서버 + VITE_USE_MOCK=true에서만 연결. 빌드·preview에는 없음.
      ...(isDevServer && useMock ? [authMockPlugin({ basePath: viteEnv.VITE_API_BASE_URL || '/api/v1' })] : []),
    ],
    define: {
      // 개발 서버(vite / npm run dev)에서만 true인 컴파일 타임 상수.
      // import.meta.env.DEV는 NODE_ENV로 바뀔 수 있으므로(NODE_ENV=development vite build),
      // 개발 전용 코드(mock 진입점)는 이 값으로만 분기한다. vite build / vite preview에서는 항상 false.
      __AGRIHUNGRY_DEV_SERVER__: JSON.stringify(isDevServer),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  }
})
