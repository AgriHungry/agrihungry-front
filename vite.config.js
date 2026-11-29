import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ command, isPreview }) => ({
  plugins: [vue()],
  define: {
    // 개발 서버(vite / npm run dev)에서만 true인 컴파일 타임 상수.
    // import.meta.env.DEV는 NODE_ENV로 바뀔 수 있으므로(NODE_ENV=development vite build),
    // 개발 전용 코드(mock 진입점)는 이 값으로만 분기한다. vite build / vite preview에서는 항상 false.
    __AGRIHUNGRY_DEV_SERVER__: JSON.stringify(command === 'serve' && !isPreview),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
}))
