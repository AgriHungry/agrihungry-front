<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import PublicProfilePanel from '@/components/profile/PublicProfilePanel.vue'
import { useAuthStore } from '@/stores/auth'
import { loadProfileSource } from '@/features/profile/profileSource'
import { leaveMemberProfile } from '@/router/profileBack'

/** D 공개 프로필 (SCRUM-38). 게스트도 볼 수 있다. 첫 재발급이 끝난 뒤 조회해 조회자 기준 값을 맞춘다. */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const memberId = computed(() => Number(route.params.memberId))
const authenticated = computed(() => auth.status === 'authenticated')
const source = shallowRef(null)
// 위 줄 제목: 조회가 끝나야 남(이웃)인지 나인지 안다. 불러오는 중·오류(탈퇴한 회원 등)에는 중립 제목이다.
const isMe = ref(null)
const title = computed(() => (isMe.value === null ? '회원 프로필' : isMe.value ? '내 공개 프로필' : '이웃 프로필'))
watch([memberId, authenticated], () => (isMe.value = null))
onMounted(async () => {
  source.value = await loadProfileSource()
})
</script>

<template>
  <section class="profile-page profile-screen" aria-label="회원 프로필">
    <AuthTopBar class="profile-quiet-topbar" @back="leaveMemberProfile(router, { signedIn: authenticated })">
      <h1 class="page-title post-topbar__title">{{ title }}</h1>
    </AuthTopBar>
    <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>
    <LoadingState v-if="!source || auth.status === 'initializing'" message="프로필을 준비하는 중입니다…" />
    <!-- 다른 화면으로 떠나는 중(memberId 없음)에는 요청하지 않는다 -->
    <PublicProfilePanel
      v-else-if="Number.isSafeInteger(memberId) && memberId > 0"
      :key="`${memberId}:${authenticated}`"
      :api="source.api"
      :member-id="memberId"
      :authenticated="authenticated"
      @viewer="isMe = $event"
    />
  </section>
</template>
