<script setup>
import { RouterLink } from 'vue-router'
import { env, isMockEnabled, mockEntryPath } from '@/config/env'

/**
 * 개발 진단 푸터(API 경로·모드·mock)와 개발용 상태 확인 링크 (SCRUM-86: 메뉴 줄 밖에 둔다).
 * App.vue가 `__AGRIHUNGRY_DEV_SERVER__`가 true일 때만 동적 import하므로, 빌드 결과물에는 이 파일의 문구가 들어가지 않는다.
 */
</script>

<template>
  <footer class="app-footer">
    <div class="container footer-inner">
      <span>API 기본 경로: <code data-testid="env-api-base">{{ env.apiBaseUrl }}</code></span>
      <span>모드: <code data-testid="env-mode">{{ env.mode }}</code></span>
      <span>
        mock: <code data-testid="env-mock">{{ isMockEnabled ? 'on' : 'off' }}</code>
      </span>
      <RouterLink v-if="mockEntryPath" :to="mockEntryPath" class="nav-link nav-link--dev" exact-active-class="is-active">
        DEV 상태 확인
      </RouterLink>
    </div>
  </footer>
</template>
