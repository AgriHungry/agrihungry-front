<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import PageBar from '@/components/common/PageBar.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import WatchGroupCard from '@/components/watch/WatchGroupCard.vue'
import WatchGroupNameSheet from '@/components/watch/WatchGroupNameSheet.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { useWide } from '@/composables/useWide'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { WATCH_LIMITS, todayKst } from '@/features/watch/watchContract'
import { loadWatchSource, setWatchFlash, takeWatchFlash } from '@/features/watch/watchSource'
import { registerUnsavedInput } from '@/router/unsavedInput'
import { useAuthStore } from '@/stores/auth'
import '@/styles/watch.css'
import '@/styles/sheet.css'

/**
 * 관찰 그룹 목록 (SCRUM-119, WG-1·WG-2). 회원 전용 경로다(가드가 로그인으로 보낸다. 로그인 확인이 안 되면 안내만).
 * 새 그룹은 이름만으로 만든다(빈 그룹 허용). 만든 뒤 바로 그 그룹 화면으로 가서 작물을 추가한다.
 * 모양은 v5.1 watch_groups(SCRUM-133)를 따른다(docs/scrum119-shipment-watch.md).
 */
const router = useRouter()
const auth = useAuthStore()

const source = shallowRef(null)
const state = ref('loading') // loading | ready | error
const loadError = shallowRef(null)
const groups = ref([])
const flash = ref(takeWatchFlash() ?? '')
const today = ref(todayKst())
const creating = ref(false)
const createDirty = ref(false)
const newButton = ref(null)
const wide = useWide()

const atLimit = computed(() => groups.value.length >= WATCH_LIMITS.groups)

const unregisterUnsaved = registerUnsavedInput(() => creating.value && createDirty.value)
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => creating.value && createDirty.value)

let controller = null
async function load() {
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  state.value = 'loading'
  today.value = todayKst()
  try {
    const result = await source.value.api.listGroups({ signal })
    groups.value = result.groups
    state.value = 'ready'
  } catch (error) {
    if (isAbortError(error)) return
    loadError.value = error
    state.value = 'error'
  }
}

onMounted(async () => {
  source.value = await loadWatchSource()
  await waitForAuthSettled(auth)
  if (auth.isAuthenticated) await load()
})
// 다른 탭에서 로그인·로그아웃하면 목록 주인이 바뀐다. 로그인 상태가 되면 다시 읽는다(로그아웃은 가드가 화면을 옮긴다).
watch(
  () => auth.hasAccountSession,
  (now) => {
    if (now && source.value) load()
  },
)
onBeforeUnmount(() => {
  controller?.abort()
  unregisterUnsaved()
})

async function closeCreate() {
  creating.value = false
  createDirty.value = false
  await nextTick()
  newButton.value?.focus()
}
const createGroup = (name) => source.value.api.createGroup({ name })
function onCreated(detail) {
  creating.value = false
  createDirty.value = false
  setWatchFlash(`"${detail.name}" 그룹을 만들었어요. 지켜볼 작물을 추가해 보세요.`)
  router.push({ name: 'watch-group', params: { groupId: detail.groupId } })
}
</script>

<template>
  <section class="page watch-page watch-list" aria-labelledby="page-title" data-page="watch-groups">
    <PageBar to="/" label="홈" history>
      <div class="sub-bar__title watch-head__title"><h1 id="page-title" class="page-title">출하 지켜보기</h1></div>
    </PageBar>
    <p class="watch-lead">출하할 작물의 소매 시세가 등록할 때보다 어떻게 바뀌었는지 그룹별로 지켜봐요.<span class="visually-hidden"> 내 그룹은 나만 볼 수 있어요.</span></p>
    <button
      v-if="wide && state === 'ready' && groups.length > 0"
      ref="newButton"
      type="button"
      class="button v-button watch-head__new"
      :aria-disabled="atLimit ? 'true' : undefined"
      data-testid="new-group"
      @click="!atLimit && (creating = true)"
    >
      새 그룹 만들기
    </button>

    <p v-if="flash" class="notice" role="status">{{ flash }}</p>
    <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>

    <SkeletonBlock v-if="auth.isInitializing || (state === 'loading' && !auth.loginUnconfirmed)" variant="watch-groups" label="관찰 그룹을 불러오는 중이에요…" :count="3" />
    <LoginUnconfirmedState v-else-if="auth.loginUnconfirmed" />
    <ApiErrorState v-else-if="state === 'error'" :error="loadError" @retry="load" />
    <EmptyState
      v-else-if="groups.length === 0"
      title="아직 만든 관찰 그룹이 없어요"
      description="그룹을 만들고 출하할 작물과 출하 예정일을 담으면, 등록할 때의 소매 시세와 지금 시세를 비교해 보여 드려요. 가격 화면의 &quot;지켜보기&quot;로도 담을 수 있어요."
    >
      <button ref="newButton" type="button" class="button" data-testid="new-group" @click="creating = true">새 그룹 만들기</button>
      <RouterLink to="/prices" class="button button--secondary">가격 화면으로 가기</RouterLink>
    </EmptyState>
    <template v-else>
      <ul class="watch-groups" aria-label="내 관찰 그룹">
        <WatchGroupCard v-for="g in groups" :key="g.groupId" :group="g" :today="today" />
      </ul>
      <button
        v-if="!wide"
        ref="newButton"
        type="button"
        class="button v-button v-button--outline watch-new-bottom"
        :aria-disabled="atLimit ? 'true' : undefined"
        data-testid="new-group"
        @click="!atLimit && (creating = true)"
      >
        새 그룹 만들기
      </button>
      <p class="watch-limit">그룹은 {{ WATCH_LIMITS.groups }}개까지 만들 수 있어요 ({{ groups.length }} / {{ WATCH_LIMITS.groups }}).<template v-if="atLimit"> 새로 만들려면 쓰지 않는 그룹을 지워 주세요.</template></p>
    </template>

    <WatchGroupNameSheet
      v-if="creating"
      mode="create"
      :save="createGroup"
      @dirty="createDirty = $event"
      @saved="onCreated"
      @close="closeCreate"
    />
    <ConfirmDialog
      v-if="leaveAsking"
      title="입력한 내용을 버릴까요?"
      message="이 화면을 나가면 입력한 그룹 이름이 사라져요."
      cancel-label="계속 입력하기"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </section>
</template>
