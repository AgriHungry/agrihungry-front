<script setup>
import { ref, shallowRef, watch } from 'vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { changeFollow } from '@/features/profile/profileContract'

/** 팔로우(M-12)·해제(M-13). 로그인한 사용자가 남을 볼 때만 부모가 렌더링한다. 실패하면 상태를 바꾸지 않는다. */
const props = defineProps({
  api: { type: Object, required: true },
  memberId: { type: Number, required: true },
  nickname: { type: String, required: true },
  following: { type: Boolean, required: true },
  /** 팔로우 중일 때 보이는 글자 (프로필 화면은 시안의 "팔로잉") */
  followingLabel: { type: String, default: '팔로우 해제' },
  /** 요청 중에도 글자를 바꾸지 않는다: 누른 자리에서 결과만 바뀐다(깜빡임 없음). 중복 요청 방지와 aria-disabled는 같다. */
  steady: { type: Boolean, default: false },
})
const emit = defineEmits(['changed'])

const isFollowing = ref(props.following)
watch(
  () => props.following,
  (next) => {
    isFollowing.value = next
  },
)
const busy = ref(false)
const error = shallowRef(null)

async function toggle() {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const result = await changeFollow(props.api, props.memberId, !isFollowing.value)
    isFollowing.value = result.isFollowing
    emit('changed', result)
  } catch (err) {
    error.value = err
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="follow-control">
    <!-- disabled 대신 aria-disabled: 요청 중에도 키보드 포커스를 잃지 않는다. 중복 요청은 toggle이 막는다. -->
    <button
      type="button"
      class="button button--small"
      :class="{ 'button--secondary': isFollowing, 'is-steady': steady }"
      :aria-disabled="busy ? 'true' : undefined"
      :aria-label="`${nickname} ${isFollowing ? (followingLabel === '팔로우 해제' ? '팔로우 해제' : `${followingLabel}, 팔로우 해제`) : '팔로우'}`"
      @click="toggle"
    >
      {{ busy && !steady ? '처리 중…' : isFollowing ? followingLabel : '팔로우' }}
    </button>
    <ApiErrorState v-if="error" :error="error" :retryable="false" />
  </div>
</template>
