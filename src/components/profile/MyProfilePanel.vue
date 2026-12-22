<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { storeToRefs } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { env } from '@/config/env'
import { badgeText } from '@/features/notifications/notificationModel'
import { MY_TABS, parseProfileQuery } from '@/features/profile/profileContract'
import { backToMyProfile } from '@/router/profileBack'
import { useNotificationStore } from '@/stores/notification'
import ProfileEditForm from './ProfileEditForm.vue'
import ProfileImageSection from './ProfileImageSection.vue'
import ProfileSummary from './ProfileSummary.vue'
import ProfileTabPanel from './ProfileTabPanel.vue'

/** 본인 화면(M-1). 로그인 상태일 때만 렌더링하므로 로그아웃하면 본인 전용 데이터와 함께 사라진다. */
const props = defineProps({ api: { type: Object, required: true } })
// SCRUM-130: 플러스 표시·진입점. 스위치(VITE_SUBSCRIPTION)가 꺼져 있으면 만들지 않는다.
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
function onImageChanged() {
  revision.value += 1
  user.refresh()
}

// 팔로워·팔로잉은 같은 주소의 query지만 시안에서는 따로 있는 화면이다: 767px 이하에서 위 줄(별명)과 목록만 남는다.
const route = useRoute()
const router = useRouter()
const relations = computed(() => ['followers', 'followings'].includes(parseProfileQuery(route.query, MY_TABS).tab))

// 계정 메뉴의 읽지 않은 알림 수: 헤더의 종과 같은 저장소 값(여기서 새로 요청하지 않는다).
const notifications = useNotificationStore()
const unreadBadge = computed(() => (notifications.active ? badgeText(notifications.unread.count ?? 0) : null))
const shipmentWatch = env.shipmentWatch

// 프로필 수정은 요약 카드가 그 자리에서 바뀌는 상태다(SCRUM-169, 라우트 없음). 수정 부품은 열려 있는 동안에만 있으므로
// 닫으면 저장하지 않은 입력과 올리지 않은 사진 선택이 함께 버려진다.
const editing = ref(false)
const editButton = ref(null)
const editForm = ref(null)
const photo = ref(null)
const savedMessage = ref('') // 저장 안내는 수정 상태가 닫힌 뒤에도 남는다(읽어 주기용)
async function openEditor() {
  savedMessage.value = ''
  editing.value = true
  await nextTick()
  editForm.value?.focus()
}
async function closeEditor() {
  editing.value = false
  await nextTick()
  editButton.value?.focus()
}
// next가 없으면 사진만 저장한 것이다(사진의 반영은 onImageChanged가 이미 했다).
function onSaved(next) {
  if (next) {
    user.replace(next)
    revision.value += 1 // 목록의 작성자 표시를 다시 받는다
  }
  savedMessage.value = '내 정보를 저장했습니다.'
  return closeEditor()
}
// 다른 계정으로 바뀌면 수정 상태를 이어 가지 않는다.
watch(
  () => profile.value?.memberId,
  () => (editing.value = false),
)

// 저장하지 않은 별명·소개, 올리지 않은 사진을 두고 다른 화면으로 가면 확인을 받는다.
// 세션이 끝난 경우에는 이 화면의 입력을 지킬 수 없으므로(패널이 내려간다) 묻지 않는다.
const unsaved = computed(() => Boolean(editForm.value?.changed || photo.value?.picked))
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => auth.status === 'authenticated' && unsaved.value)

</script>

<template>
  <AsyncContent :status="status" :data="profile" :error="error" @retry="user.load">
    <template #loading>
      <SkeletonBlock variant="profile" label="내 정보를 불러오는 중입니다…" :count="2" />
    </template>
    <div class="profile-page profile-page--mine" :class="{ 'profile-page--relations': relations }">
      <h1 class="profile-page__title">프로필</h1>
      <AuthTopBar v-if="relations" class="profile-relations-topbar" @back="backToMyProfile(router)">
        <h2 class="page-title post-topbar__title">{{ profile.nickname }}</h2>
      </AuthTopBar>
      <div class="profile-side">
        <section v-if="editing" class="profile-editor" aria-labelledby="profile-editor-title">
          <h2 id="profile-editor-title" class="visually-hidden">프로필 수정</h2>
          <ProfileImageSection ref="photo" :locked="Boolean(editForm?.busy)" @changed="onImageChanged" />
          <!-- 사진을 올리거나 지우는 동안에는 닫지 않는다(닫으면 결과를 화면에 반영하지 못한다). -->
          <ProfileEditForm
            ref="editForm"
            :api="api"
            :profile="profile"
            :locked="Boolean(photo?.busy)"
            :photo-picked="Boolean(photo?.picked)"
            :upload-photo="() => photo.upload()"
            @saved="onSaved"
            @cancel="closeEditor"
          />
        </section>
        <ProfileSummary v-else :profile="profile" title-id="profile-title">
          <template #action>
            <button ref="editButton" type="button" class="profile-edit-button" @click="openEditor">
              <UiIcon name="pen" :size="14" :stroke="2" />수정
            </button>
          </template>
          <template v-if="ProfileSubscription" #badge>
            <component :is="ProfileSubscription" part="badge" />
          </template>
          <template #meta>
            <p class="profile-head__meta">가입일 {{ profile.createdAt.slice(0, 10).replaceAll('-', '.') }}</p>
            <p class="profile-head__meta">{{ profile.email }}</p>
          </template>
        </ProfileSummary>
        <p class="visually-hidden" role="status">{{ savedMessage }}</p>
        <ApiErrorState v-if="refreshError" :error="refreshError" @retry="user.refresh" />
        <nav class="profile-menu" aria-label="계정 메뉴">
          <ul>
            <li v-if="shipmentWatch">
              <RouterLink to="/watch" class="profile-menu__row">출하 지켜보기<UiIcon name="chev" :size="16" :stroke="2" /></RouterLink>
            </li>
            <component :is="ProfileSubscription" v-if="ProfileSubscription" part="row" />
            <li>
              <RouterLink :to="{ name: 'notifications' }" class="profile-menu__row">
                알림
                <span v-if="unreadBadge" class="profile-menu__badge">{{ unreadBadge }}<span class="visually-hidden">개 읽지 않음</span></span>
                <UiIcon name="chev" :size="16" :stroke="2" />
              </RouterLink>
            </li>
            <li>
              <RouterLink :to="{ name: 'member-profile', params: { memberId: profile.memberId } }" class="profile-menu__row">
                공개 프로필 보기<UiIcon name="chev" :size="16" :stroke="2" />
              </RouterLink>
            </li>
            <!-- 비밀번호가 없는 소셜 전용 계정에는 보이지 않는다 (M-5 PASSWORD_NOT_SET) -->
            <li v-if="profile.hasPassword !== false">
              <RouterLink :to="{ name: 'profile-password' }" class="profile-menu__row">비밀번호 변경<UiIcon name="chev" :size="16" :stroke="2" /></RouterLink>
            </li>
          </ul>
        </nav>
        <!-- SCRUM-169: 로그아웃은 헤더의 계정 메뉴에 있다. 그 자리에는 회원 탈퇴 안내로 가는 작은 링크를 둔다(폭마다 하나만 보인다).
             비밀번호가 없는 계정에는 이동한 화면에서 못 한다는 안내가 나온다. -->
        <RouterLink :to="{ name: 'profile-withdrawal' }" class="profile-withdrawal-link profile-withdrawal-link--side">회원 탈퇴 안내 보기</RouterLink>
      </div>
      <div class="profile-main">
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
      </div>
      <RouterLink :to="{ name: 'profile-withdrawal' }" class="profile-withdrawal-link profile-withdrawal-link--bottom">회원 탈퇴 안내 보기</RouterLink>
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
