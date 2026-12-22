<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { RouterLink } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { IMAGE_ACCEPT_ATTR, describeImageError, precheckImageFile } from '@/features/images/imageContract'
import { loadProfileImageSource } from '@/features/profile/profileImageSource'

/**
 * D 프로필 이미지 교체(M-3)·삭제(M-4) (SCRUM-35). 내 프로필 화면(SCRUM-38)이 재사용하며 성공하면 changed를 알린다.
 * - 고른 파일은 올리기 전 로컬 미리보기(object URL)로 보여 주고, 바꾸거나 화면을 떠나면 해제한다.
 * - 크기·형식 사전 검사는 안내용, 최종 판단은 서버(400 INVALID_IMAGE·413 IMAGE_TOO_LARGE·503).
 * - 올리기는 수정 폼의 "저장"이 upload()로 부른다. 실패해도 고른 파일과 현재 이미지는 그대로 둔다(다시 저장 가능).
 */
const props = defineProps({
  locked: { type: Boolean, default: false }, // 수정 폼이 저장 중
})
const emit = defineEmits(['changed'])
const auth = useAuthStore()
const user = useUserStore()
const source = shallowRef(null)
// 현재 이미지·별명은 사용자 저장소 값을 그대로 따른다 (부모의 새로 고침·다른 화면의 변경이 반영된다).
// 고른 파일의 미리보기(picked)와 진행 중 업로드(busy)는 저장소와 따로라 저장소가 바뀌어도 덮이지 않는다.
const { profile: myProfile, error: loadError } = storeToRefs(user)
const currentUrl = computed(() => myProfile.value?.profileImageUrl ?? null)
const nickname = computed(() => myProfile.value?.nickname ?? '')
// 어느 경우에도 '불러오는 중'에 머물지 않는다: 값이 있으면 ready, 오류면 error, 아니면(불러오는 중·세션이 바뀌어 비워짐) loading이고
// 세션이 다시 계정 데이터를 보여 줄 수 있게 되면(아래 watch) 다시 불러온다.
const status = computed(() => {
  if (myProfile.value && source.value) return 'ready'
  if (loadError.value) return 'error'
  return 'loading'
})

const picked = shallowRef(null)
const pickedPreview = ref(null)
const pickError = ref('')
const actionError = ref('')
const actionApiError = shallowRef(null)
const message = ref('')
const busy = ref(false)
const confirmingRemove = ref(false)

const anonymous = computed(() => auth.status === 'anonymous')

function setPicked(file) {
  if (pickedPreview.value) URL.revokeObjectURL(pickedPreview.value)
  picked.value = file
  pickedPreview.value = file ? URL.createObjectURL(file) : null
}

function load() {
  if (anonymous.value) return
  // 내 정보(M-1)는 전역 사용자 저장소가 한 번 받아 둔 값을 쓴다 (내 프로필 화면이 이미 받았으면 요청하지 않는다).
  return user.ensureLoaded()
}

onMounted(async () => {
  source.value = await loadProfileImageSource()
  await waitForAuthSettled(auth)
  load()
})
// 로그인 요청이 끝나 계정 데이터를 다시 보여 줄 수 있게 되면(다른 계정으로 바뀌어 저장소가 비워진 뒤 포함) 새 계정의 정보를 받는다.
watch(
  () => auth.hasAccountSession,
  (ok) => {
    if (ok) load()
  },
)
watch(
  () => auth.status,
  (next) => {
    if (next === 'anonymous') setPicked(null)
  },
)
onBeforeUnmount(() => setPicked(null))
// 골라 두고 아직 올리지 않은 사진도 떠나면 사라지는 입력이다(이탈 확인이 읽는다). busy 동안에는 수정 상태를 닫지 않는다.
defineExpose({ picked, busy, upload })

function onPick(event) {
  const file = event.target.files?.[0] ?? null
  event.target.value = ''
  message.value = ''
  actionError.value = ''
  actionApiError.value = null
  if (!file) return
  pickError.value = precheckImageFile(file) ?? ''
  setPicked(pickError.value ? null : file)
}

function applyError(err) {
  const text = describeImageError(err)
  // 이미지 오류가 아닌 인증·권한 등은 공통 화면으로
  if (err?.code?.startsWith?.('IMAGE') || err?.code === 'INVALID_IMAGE' || err?.status === 413 || err?.kind === 'network') {
    actionError.value = text
  } else {
    actionApiError.value = err
  }
}

/** 고른 사진을 올린다(M-3). 성공하면 true, 실패하면 오류를 이 부품에 보이고 false. */
async function upload() {
  if (!picked.value || busy.value) return false
  busy.value = true
  actionError.value = ''
  actionApiError.value = null
  message.value = ''
  try {
    const result = await source.value.api.replace(picked.value)
    user.patch({ profileImageUrl: result.profileImageUrl })
    setPicked(null)
    message.value = '프로필 이미지를 바꿨습니다.'
    emit('changed')
    return true
  } catch (err) {
    applyError(err)
    return false
  } finally {
    busy.value = false
  }
}

async function onRemove() {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  actionApiError.value = null
  message.value = ''
  try {
    await source.value.api.remove()
    user.patch({ profileImageUrl: null })
    message.value = '프로필 이미지를 삭제했습니다.'
    emit('changed')
  } catch (err) {
    applyError(err)
  } finally {
    busy.value = false
    confirmingRemove.value = false
  }
}
</script>

<template>
  <!-- 감싸는 상자는 배치에서 빠진다(display: contents): 사진과 사진 버튼은 별명 옆, 안내·확인은 그 아래 전체 폭 (SCRUM-169). -->
  <div class="profile-photo" role="group" aria-label="프로필 이미지">
    <div v-if="!anonymous" class="profile-photo__pickarea">
      <!-- 고른 사진이 있으면 그 미리보기를 같은 자리에 보인다(아직 올리기 전). -->
      <div class="profile-photo__current">
        <img v-if="pickedPreview" class="avatar" :src="pickedPreview" alt="올릴 프로필 이미지 미리보기" />
        <img v-else-if="currentUrl" class="avatar" :src="currentUrl" :alt="`${nickname} 프로필 이미지`" />
        <template v-else>
          <span class="avatar avatar--empty" aria-hidden="true"><UiIcon name="user" :size="36" /></span>
          <p class="visually-hidden">등록된 프로필 이미지가 없습니다.</p>
        </template>
        <span class="profile-photo__badge" aria-hidden="true"><UiIcon name="camera" :size="14" :stroke="2" /></span>
      </div>
      <!-- "사진 바꾸기": 파일 입력은 화면에서만 숨기고 라벨이 버튼 모양이다(키보드 초점은 입력에 있다). -->
      <div class="profile-photo__pick">
        <input
          id="profile-image-input"
          type="file"
          :accept="IMAGE_ACCEPT_ATTR"
          :disabled="busy || locked || status !== 'ready'"
          :aria-invalid="pickError ? 'true' : undefined"
          aria-describedby="profile-image-hint profile-image-msg"
          @change="onPick"
        />
        <label for="profile-image-input" class="profile-photo__link">사진 바꾸기</label>
      </div>
      <!-- "사진 지우기"는 사진 칸에 두고, 누른 뒤의 확인은 아래 전체 폭 자리에 보인다. -->
      <button v-if="currentUrl && !confirmingRemove" type="button" class="profile-photo__remove" :disabled="busy || locked" @click="confirmingRemove = true">
        사진 지우기
      </button>
    </div>

    <div class="profile-photo__extra">
      <p v-if="source?.notice" class="notice">{{ source.notice }}</p>
      <p v-if="anonymous">프로필 이미지를 바꾸려면 <RouterLink :to="{ name: 'login' }">로그인</RouterLink>해 주세요.</p>
      <template v-else>
        <ApiErrorState v-if="status === 'error'" :error="loadError" @retry="user.load" />
        <p v-if="pickedPreview" class="profile-photo__note">저장을 누르면 이 사진으로 바뀝니다.</p>
        <p id="profile-image-hint" class="profile-photo__hint" :class="{ 'visually-hidden': !picked && !pickError && !actionError }">JPEG·PNG·WebP, 20MB(20,000,000바이트) 이하. 형식은 서버가 최종 확인합니다.</p>
        <p id="profile-image-msg" class="field-message field-message--error" role="status">{{ pickError || actionError }}</p>
        <div v-if="picked || (currentUrl && confirmingRemove)" class="profile-photo__actions">
          <button v-if="picked" type="button" class="button button--secondary" :disabled="busy || locked" @click="setPicked(null)">
            선택 취소
          </button>
          <template v-if="currentUrl && confirmingRemove">
            <span>프로필 이미지를 삭제할까요?</span>
            <button type="button" class="button button--danger-solid" :disabled="busy || locked" @click="onRemove">삭제</button>
            <button type="button" class="button button--secondary" :disabled="busy || locked" @click="confirmingRemove = false">취소</button>
          </template>
        </div>
        <p v-if="message" class="field-hint" role="status">{{ message }}</p>
        <ApiErrorState v-if="actionApiError" :error="actionApiError" :retryable="false" />
      </template>
    </div>
  </div>
</template>
