<script setup>
import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { loginLocation } from '@/auth/routeGuard'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { todayKst } from '@/features/watch/watchContract'
import { loadWatchSource } from '@/features/watch/watchSource'
import { registerUnsavedInput } from '@/router/unsavedInput'
import { useAuthStore } from '@/stores/auth'
import WatchAddFromPriceSheet from './WatchAddFromPriceSheet.vue'
import '@/styles/watch.css'

/**
 * 가격 상세의 "지켜보기" (SCRUM-119). VITE_SHIPMENT_WATCH가 켜졌을 때만 가격 화면이 이 컴포넌트를 불러온다(꺼지면 코드도 요청도 없다).
 * 비로그인은 로그인 화면으로 보내고(redirect=지금 가격 주소) 돌아오면 다시 누른다(기존 로그인 안내 관례).
 * 시트에 입력이 남은 채 화면을 떠나면 확인한다.
 */
const props = defineProps({
  region: { type: Object, required: true },
  item: { type: Object, required: true },
})

const route = useRoute()
const auth = useAuthStore()
const open = ref(false)
const dirty = ref(false)
const source = shallowRef(null)
const button = ref(null)
const today = ref(todayKst())

const unregisterUnsaved = registerUnsavedInput(() => open.value && dirty.value)
const { asking, stay, leave } = useLeaveConfirm(() => open.value && dirty.value)
onBeforeUnmount(unregisterUnsaved)

async function start() {
  source.value = await loadWatchSource()
  today.value = todayKst()
  dirty.value = false
  open.value = true
}
async function close() {
  open.value = false
  dirty.value = false
  await nextTick()
  button.value?.focus()
}
</script>

<template>
  <div class="watch-entry">
    <button v-if="auth.isAuthenticated" ref="button" type="button" class="watch-entry__button" aria-haspopup="dialog" data-testid="watch-open" @click="start">
      <span aria-hidden="true">＋</span> 출하 전 시세 지켜보기
    </button>
    <RouterLink v-else-if="!auth.isInitializing" class="watch-entry__button" :to="loginLocation(route.fullPath)" data-testid="watch-login">
      <span aria-hidden="true">＋</span> 로그인하고 시세 지켜보기
    </RouterLink>
    <WatchAddFromPriceSheet
      v-if="open && source"
      :api="source.api"
      :region="props.region"
      :item="props.item"
      :today="today"
      @dirty="dirty = $event"
      @close="close"
    />
    <ConfirmDialog
      v-if="asking"
      title="입력한 내용을 버릴까요?"
      message="이 화면을 나가면 지켜보기에 담으려던 입력이 사라져요."
      cancel-label="계속 입력하기"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </div>
</template>
