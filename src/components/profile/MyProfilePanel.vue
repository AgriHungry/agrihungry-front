<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { storeToRefs } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { env } from '@/config/env'
import { MY_TABS } from '@/features/profile/profileContract'
import ProfileEditForm from './ProfileEditForm.vue'
import ProfileImageSection from './ProfileImageSection.vue'
import ProfileSummary from './ProfileSummary.vue'
import ProfileTabPanel from './ProfileTabPanel.vue'

/** 본인 화면(M-1). 로그인 상태일 때만 렌더링하므로 로그아웃하면 본인 전용 데이터와 함께 사라진다. */
const props = defineProps({ api: { type: Object, required: true } })
// EXP-subscription: 플러스 표시·진입점. 스위치(VITE_SUBSCRIPTION)가 꺼져 있으면 만들지 않는다.
const ProfileSubscription = env.subscription ? defineAsyncComponent(() => import('@/components/subscription/ProfileSubscription.vue')) : null

// 내 정보(M-1)는 전역 사용자 저장소에 둔다. 이미 받아 둔 값이 있으면 그대로 보이고 다시 받아 맞춘다(실패해도 값을 유지).
const auth = useAuthStore()
const user = useUserStore()
const { status, profile, error, refreshError } = storeToRefs(user)
onMounted(() => (user.status === 'success' ? user.refresh() : user.ensureLoaded()))
// 로그인 요청이 끝나 계정 데이터를 보여 줄 수 있게 되면(다른 계정으로 바뀌어 저장소가 비워진 뒤 포함) 새 계정의 정보를 받는다.
// 이게 없으면 비워진 저장소(idle)가 다시 채워지지 않아 '불러오는 중'에 머문다.
watch(
  () => auth.hasAccountSession,
  (ok) => {
    if (ok) user.ensureLoaded()
  },
)

const revision = ref(0)
function onSaved(next) {
  user.replace(next)
  revision.value += 1 // 목록의 작성자 표시를 다시 받는다
}
function onImageChanged() {
  revision.value += 1
  user.refresh()
}

// 프로필 수정은 같은 화면 안의 상태다(라우트 없음). 767px 이하에서는 열린 동안 CSS가 헤더·탭과 나머지 내용을 숨겨 시안 D4 화면이 된다.
const manage = ref(null)
const manageSummary = ref(null)
const editTitle = ref(null)
const editForm = ref(null)
const photo = ref(null)
const editing = ref(false)
const isNarrow = () => globalThis.matchMedia?.('(max-width: 767px)').matches === true
async function onManageToggle(event) {
  const open = event.target.open
  if (open === editing.value) return
  editing.value = open
  if (!isNarrow()) return
  // 누른 버튼(summary)이 화면에서 사라지므로 초점을 수정 화면 제목으로, 닫으면 다시 버튼으로 옮긴다.
  await nextTick()
  if (open) globalThis.window?.scrollTo?.(0, 0)
  ;(open ? editTitle.value : manageSummary.value)?.focus()
}
function closeManage() {
  // 접기만 한다: 입력은 폼에 그대로 남는다.
  if (manage.value) manage.value.open = false
}

// 저장하지 않은 별명·소개, 올리지 않은 사진을 두고 다른 화면으로 가면 확인을 받는다.
// 세션이 끝난 경우에는 이 화면의 입력을 지킬 수 없으므로(패널이 내려간다) 묻지 않는다.
const unsaved = computed(() => Boolean(editForm.value?.changed || photo.value?.picked))
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => auth.status === 'authenticated' && unsaved.value)

// 시안 D1 맨 아래의 로그아웃. 헤더의 로그아웃과 같은 동작이고, 성공하면 라우터 가드가 로그인 화면으로 옮긴다.
function onLogout() {
  return auth.logout().catch(() => null)
}
</script>

<template>
  <AsyncContent
    :status="status"
    :data="profile"
    :error="error"
    loading-message="내 정보를 불러오는 중입니다…"
    @retry="user.load"
  >
    <div class="profile-page profile-page--mine">
      <h1 class="profile-page__title">프로필</h1>
      <ProfileSummary :profile="profile" title-id="profile-title">
        <template #meta>
          <p class="muted">{{ profile.email }} · 가입일 {{ profile.createdAt.slice(0, 10) }}</p>
        </template>
      </ProfileSummary>
      <!-- 시안 D4: "프로필 수정하기"를 누르면 사진·별명·소개 수정이 열린다. 접어 두어도 안의 화면은 그대로 만들어져 요청 흐름은 같다. -->
      <details ref="manage" class="profile-manage" @toggle="onManageToggle">
        <summary ref="manageSummary">프로필 수정하기</summary>
        <div class="profile-manage__body">
          <AuthTopBar class="profile-edit-topbar" @back="closeManage">
            <h1 ref="editTitle" class="page-title post-topbar__title" tabindex="-1">프로필 수정</h1>
            <button
              type="submit"
              form="profile-edit-form"
              class="button post-topbar__action"
              :disabled="!editForm?.changed || editForm?.busy"
            >
              {{ editForm?.busy ? '저장 중…' : '저장' }}
            </button>
          </AuthTopBar>
          <ProfileImageSection ref="photo" @changed="onImageChanged" />
          <ProfileEditForm ref="editForm" :api="api" :profile="profile" @saved="onSaved" />
          <!-- 비밀번호가 없는 소셜 전용 계정에는 보이지 않는다 (M-5 PASSWORD_NOT_SET) -->
          <RouterLink v-if="profile.hasPassword !== false" :to="{ name: 'profile-password' }" class="profile-password-link">
            비밀번호 변경하기 <span aria-hidden="true">›</span>
          </RouterLink>
          <!-- 시안 D4: 수정 화면 맨 아래의 눈에 띄지 않는 보조 버튼. 비밀번호가 없는 계정에는 이 화면에서 못 한다는 안내가 나온다. -->
          <RouterLink :to="{ name: 'profile-withdrawal' }" class="profile-withdrawal-link">회원 탈퇴 안내 보기</RouterLink>
        </div>
      </details>
      <component :is="ProfileSubscription" v-if="ProfileSubscription" />
      <p v-if="unsaved && !editing" class="profile-unsaved" role="status">저장하지 않은 수정 내용이 있습니다.</p>
      <ApiErrorState v-if="refreshError" :error="refreshError" @retry="user.refresh" />
      <ProfileTabPanel
        :api="api"
        :member-id="profile.memberId"
        :tabs="MY_TABS"
        :revision="revision"
        :authenticated="true"
        :own="true"
        :counts="{ followers: profile.followerCount, followings: profile.followingCount }"
        @follow-changed="user.refresh"
      />
      <p class="profile-links">
        <RouterLink :to="{ name: 'member-profile', params: { memberId: profile.memberId } }">공개 프로필 보기</RouterLink>
        <RouterLink :to="{ name: 'notifications' }">알림으로 이동</RouterLink>
      </p>
      <button type="button" class="button button--secondary profile-logout" :disabled="auth.busy === 'logging-out'" @click="onLogout">
        {{ auth.busy === 'logging-out' ? '로그아웃 중…' : '로그아웃' }}
      </button>
    </div>
  </AsyncContent>
  <ConfirmDialog
    v-if="leaveAsking"
    title="수정 중인 내용을 버릴까요?"
    message="저장하지 않은 프로필 수정 내용이 사라집니다."
    cancel-label="계속 수정"
    confirm-label="나가기"
    @cancel="stay"
    @confirm="leave"
  />
</template>
