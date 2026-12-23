<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, onMounted } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import { loginLocation } from '@/auth/routeGuard'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import FormSheet from '@/components/common/FormSheet.vue'
import PageBar from '@/components/common/PageBar.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import PostPhotoLightbox from '@/components/board/PostPhotoLightbox.vue'
import ChallengeProgress from '@/components/challenges/ChallengeProgress.vue'
import CheckinEditPanel from '@/components/challenges/CheckinEditPanel.vue'
import CheckinPhoto from '@/components/challenges/CheckinPhoto.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { registerUnsavedInput } from '@/router/unsavedInput'
import { useAuthStore } from '@/stores/auth'
import { waitForAuthSettled } from '@/features/posts/authReady'
import {
  buildCheckinForm,
  canCheckIn,
  canEditCheckins,
  canJoin,
  canQuit,
  canReadCheckins,
  describeChallengeError,
  detailState,
  formatDayLabel,
  formatMonthDay,
  formatPeriodShort,
  myBadge,
  parseListQuery,
  progressOf,
  statusBadge,
  toListQuery,
  todayKst,
  withRounds,
} from '@/features/challenges/challengeContract'
import { loadChallengeSource, setChallengeFlash, takeChallengeFlash } from '@/features/challenges/challengeSource'
import '@/styles/challenge.css'

/**
 * 챌린지 상세 (CH-3 + 내 참여·인증 CH-5·CH-6·CH-8~CH-11, 관리자 삭제 CH-4). v5.1 challenge_detail·challenge_join (SCRUM-133).
 * 화면 상태는 detailState()의 서버 값(my.status, status, checkedInToday)을 따른다.
 * 409·404 오류 뒤에는 상세·인증 기록을 서버 값으로 다시 읽어 화면을 맞춘다.
 * 사진 수정 중 저장하지 않은 변경은 작성 중 이탈 보호가 막는다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const challengeId = computed(() => Number(route.params.challengeId))
// 목록에서 들어온 주소의 탭·상태·페이지(목록 query)를 그대로 되돌려 준다 (SCRUM-166)
const listQuery = computed(() => toListQuery(parseListQuery(route.query)))
const source = shallowRef(null)
const loadState = ref('loading') // loading | ready | gone | error
const loadError = shallowRef(null)
const challenge = shallowRef(null)
const checkins = ref([])
const checkinsFailed = ref(false)

const busy = ref(null) // join | quit | checkin | delete
const notice = ref(takeChallengeFlash() ?? '')
const failure = ref(null)
const failureRef = ref(null)
const editing = ref(null) // { mode: 'create' } | { checkinId, mode: 'edit' | 'append' }
const editDirty = ref(false)
const confirmQuit = ref(false)
const confirmDelete = ref(false)
const managing = ref(false)
const viewer = ref(null) // 크게 볼 사진 [{ imageId, url }]
const manageButton = ref(null)
const panelTitle = ref(null)
let opener = null

const authenticated = computed(() => auth.isAuthenticated)
const state = computed(() => (challenge.value ? detailState(challenge.value, { authenticated: authenticated.value }) : null))
const progress = computed(() => (challenge.value?.my ? progressOf(challenge.value.goalCount, challenge.value.my.checkinCount) : null))
const rounds = computed(() => withRounds(checkins.value))
const latest = computed(() => rounds.value[0] ?? null)
const editTarget = computed(() => {
  if (!editing.value) return null
  if (editing.value.mode === 'create') return { checkinId: null, date: todayKst(), memo: null, imageUrl: null, round: rounds.value.length + 1 }
  return rounds.value.find((k) => k.checkinId === editing.value.checkinId) ?? null
})
const hasManage = computed(() => loadState.value === 'ready' && challenge.value !== null && (canQuit(challenge.value) || challenge.value.canDelete))
const statusInfo = computed(() => (challenge.value ? statusBadge(challenge.value) : null))
const myInfo = computed(() => (challenge.value ? myBadge(challenge.value) : null))
const showCheckIn = computed(() => challenge.value !== null && canCheckIn(challenge.value))
const goalAfterDelete = computed(() => {
  const my = challenge.value?.my
  if (!my) return ''
  const next = progressOf(challenge.value.goalCount, Math.max(0, my.checkinCount - 1))
  return `${next.shown} / ${next.goal}회`
})
const progressTone = computed(() => (state.value === 'completed' ? 'done' : state.value === 'failed' || state.value === 'quit' ? 'muted' : 'default'))

// 저장하지 않은 변경(메모·사진 수정 중)이 있으면 화면을 떠날 때 묻는다. 세션이 끝나도 가드가 입력을 말없이 버리지 않는다.
const unregisterUnsaved = registerUnsavedInput(() => editing.value !== null && editDirty.value)
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => editing.value !== null && editDirty.value)

// ---------------------------------------------------------------- 읽기

let requestId = 0
let controller = null
async function load({ silent = false } = {}) {
  if (!source.value) return
  const current = ++requestId
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  if (!silent) loadState.value = 'loading'
  const { api } = source.value
  try {
    const next = await api.get(challengeId.value, { signal })
    let list = []
    let listFailed = false
    if (canReadCheckins(next)) {
      try {
        list = await api.listCheckins(challengeId.value, { signal })
      } catch (error) {
        if (isAbortError(error)) throw error
        // 참여한 적이 없다고 서버가 답한 경우(CHALLENGE_NOT_JOINED, 다른 탭에서 상태가 바뀐 때 등)는 기록 없이 보이고, 그 밖의 실패는 기록 영역에만 안내한다.
        listFailed = describeChallengeError(error).code !== 'CHALLENGE_NOT_JOINED'
      }
    }
    if (current !== requestId) return
    challenge.value = next
    checkins.value = list
    checkinsFailed.value = listFailed
    loadError.value = null
    loadState.value = 'ready'
    if (editing.value && editing.value.mode !== 'create' && !list.some((k) => k.checkinId === editing.value.checkinId)) editing.value = null
  } catch (error) {
    if (current !== requestId || isAbortError(error)) return
    if (describeChallengeError(error).code === 'CHALLENGE_NOT_FOUND') {
      loadState.value = 'gone'
      editing.value = null
      return
    }
    if (silent && loadState.value === 'ready') return // 보이던 화면은 그대로 두고, 다음 동작이 다시 알려 준다
    loadError.value = error
    loadState.value = 'error'
  }
}

onMounted(async () => {
  source.value = await loadChallengeSource()
  await waitForAuthSettled(auth)
  await load()
})
watch(challengeId, () => {
  editing.value = null
  managing.value = false
  confirmQuit.value = false // 확인 창은 연 챌린지의 것이다
  confirmDelete.value = false
  viewer.value = null
  notice.value = ''
  failure.value = null
  load()
})
// 로그인 상태가 바뀌면(다른 탭) 내 참여 정보가 달라지므로 다시 읽는다.
watch(
  () => auth.hasAccountSession,
  () => {
    if (source.value && loadState.value !== 'loading') load({ silent: true })
  },
)
onBeforeUnmount(() => {
  requestId += 1
  controller?.abort()
  unregisterUnsaved()
})

// ---------------------------------------------------------------- 동작

async function showFailure(info) {
  failure.value = info
  await nextTick()
  failureRef.value?.focus()
}
/** 동작 하나를 실행한다. 실패하면 안내를 보이고, 상태가 어긋난 오류(409·404)는 서버 값으로 다시 맞춘다. */
async function act(kind, fn) {
  if (busy.value) return
  busy.value = kind
  failure.value = null
  notice.value = ''
  try {
    await fn(source.value.api)
  } catch (error) {
    if (isAbortError(error)) return
    await handleError(error)
  } finally {
    busy.value = null
  }
}
async function handleError(error) {
  const info = describeChallengeError(error)
  await showFailure(info)
  if (info.list) {
    loadState.value = 'gone'
    editing.value = null
  } else if (info.refresh) {
    editing.value = null
    await load({ silent: true })
  }
}

const join = () =>
  act('join', async (api) => {
    const rejoin = state.value === 'quit'
    challenge.value = await api.join(challengeId.value)
    await load({ silent: true })
    notice.value = rejoin
      ? '다시 참여했어요. 이전 인증 기록이 이어져요.'
      : challenge.value.status === 'UPCOMING'
        ? `참여했어요. 인증은 ${formatMonthDay(challenge.value.startDate)}부터 할 수 있어요.`
        : '참여했어요. 오늘 했으면 "오늘 인증하기"를 눌러 주세요.'
  })

// 오늘 인증: 시트에서 메모·사진(선택)을 받아 한 번에 보낸다(CH-9). 오류는 시트가 받고, 화면은 서버 값으로 그 자리에서 바뀐다.
async function checkIn({ memo, image }) {
  // 안내 문장은 시트를 열 때(open) 이미 지운다. 여기서 또 지우면 저장 중에 카드가 한 번 줄었다 늘어난다.
  failure.value = null
  await source.value.api.checkIn(challengeId.value, buildCheckinForm({ memo, image }))
  await load({ silent: true })
}

async function doQuit() {
  confirmQuit.value = false
  await act('quit', async (api) => {
    await api.quit(challengeId.value)
    await load({ silent: true })
    notice.value = '챌린지를 그만뒀어요. 종료 전에 다시 참여하면 이전 인증 기록이 이어져요.'
  })
}
async function doDelete() {
  await act('delete', async (api) => {
    await api.remove(challengeId.value)
    confirmDelete.value = false
    setChallengeFlash('챌린지를 삭제했어요.')
    await router.replace({ name: 'challenges' })
  })
  confirmDelete.value = false
}

// 확인 창·관리 시트를 닫으면 초점을 연 버튼(관리)으로 돌려 놓는다.
async function closeConfirm() {
  confirmQuit.value = false
  confirmDelete.value = false
  managing.value = false
  await nextTick()
  manageButton.value?.focus({ preventScroll: true })
}
function ask(which) {
  managing.value = false
  if (which === 'quit') confirmQuit.value = true
  else confirmDelete.value = true
}

function open(target) {
  opener = document.activeElement
  notice.value = ''
  failure.value = null
  editing.value = target
}
const startCheckin = () => open({ mode: 'create' })
const startEdit = (checkin, mode = 'edit') => open({ checkinId: checkin.checkinId, mode })
async function closeEdit() {
  editing.value = null
  editDirty.value = false
  await nextTick()
  // 인증을 마쳐 연 버튼이 없어졌으면 내 진행 제목으로 옮긴다.
  if (opener?.isConnected) opener.focus({ preventScroll: true })
  else panelTitle.value?.focus({ preventScroll: true })
  opener = null
}
function openViewer(checkin, url) {
  opener = document.activeElement
  viewer.value = [{ imageId: checkin.checkinId, url }]
}
async function closeViewer() {
  viewer.value = null
  await nextTick()
  opener?.focus?.({ preventScroll: true })
  opener = null
}
const loadPhoto = (checkin) => (signal) => source.value.api.checkinImage(challengeId.value, checkin.checkinId, { signal })
const savePatch = (checkin) => (body) => source.value.api.updateCheckin(challengeId.value, checkin.checkinId, body)
const removeCheckin = (checkin) => () => source.value.api.removeCheckin(challengeId.value, checkin.checkinId)

async function onSaved(updated) {
  const created = editing.value?.mode === 'create'
  if (!created) checkins.value = checkins.value.map((k) => (k.checkinId === updated.checkinId ? updated : k))
  notice.value = created ? '오늘 인증했어요.' : '저장했어요.'
  await closeEdit()
}
async function onRemoved() {
  await load({ silent: true })
  notice.value = '인증을 삭제했어요.'
  await closeEdit()
}
// 패널이 보여 주는 입력·사진 오류는 패널 안에서 다룬다. 서버 상태가 어긋난 오류만 화면 전체를 다시 맞춘다.
async function onEditError(error) {
  const info = describeChallengeError(error)
  if (info.refresh || info.list) {
    editDirty.value = false
    await handleError(error)
  }
}
</script>

<template>
  <section class="page ch-page ch-detail" aria-label="챌린지 상세" data-page="challenge-detail">
    <PageBar :to="{ name: 'challenges', query: listQuery }" label="챌린지 목록" history list-on-wide>
      <p class="sub-bar__title only-narrow">챌린지</p>
      <button v-if="hasManage" ref="manageButton" type="button" class="sub-bar__action ch-manage" aria-haspopup="dialog" data-testid="manage" @click="managing = true">관리</button>
    </PageBar>

    <SkeletonBlock v-if="loadState === 'loading'" variant="ch-detail" label="챌린지를 불러오는 중이에요…" :count="2" />

    <EmptyState v-else-if="loadState === 'gone'" title="삭제된 챌린지예요" description="관리자가 삭제했거나 없는 챌린지예요. 이미 참여한 챌린지라면 내 챌린지 목록에 인증 기록이 남아 있어요.">
      <RouterLink :to="{ name: 'challenges' }" class="button">챌린지 목록으로</RouterLink>
      <RouterLink :to="{ name: 'challenges', query: { tab: 'mine' } }" class="button button--secondary">내 챌린지 보기</RouterLink>
    </EmptyState>

    <ApiErrorState v-else-if="loadState === 'error'" :error="loadError" @retry="load()" />

    <template v-else-if="challenge">
      <div v-if="failure" ref="failureRef" class="form-error ch-failure" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
        <RouterLink v-if="failure.auth" :to="loginLocation(route.fullPath)">로그인하러 가기</RouterLink>
      </div>

      <div class="ch-columns" :class="{ 'ch-columns--records': canReadCheckins(challenge) }">
        <article class="ch-hero" :class="`ch-hero--${state}`">
          <div class="ch-hero__cover">
            <img v-if="challenge.imageUrl" :src="challenge.imageUrl" alt="" class="ch-card__img" />
            <UiIcon v-else name="image" :stroke="1.6" />
          </div>
          <div class="ch-hero__body">
            <p class="ch-card__badges">
              <span class="ch-badge" :class="`ch-badge--${statusInfo.key}`" data-testid="status-badge">{{ statusInfo.label }}</span>
              <span class="ch-badge ch-badge--type">영농 인증</span>
              <span v-if="myInfo" class="ch-badge" :class="`ch-badge--my-${myInfo.key}`" data-testid="my-badge">{{ myInfo.label }}</span>
            </p>
            <h1 class="ch-hero__title">{{ challenge.title }}</h1>
            <p class="ch-hero__desc">{{ challenge.description }}</p>
            <dl class="ch-facts">
              <div><dt>기간</dt><dd>{{ formatPeriodShort(challenge.startDate, challenge.endDate) }}</dd></div>
              <div><dt>목표</dt><dd>{{ challenge.goalCount }}회 인증</dd></div>
              <div><dt>참여자</dt><dd>{{ challenge.participantCount }}명</dd></div>
            </dl>
          </div>
        </article>

        <!-- 참여 전: 참여하기 · 비로그인은 로그인하러 가기 · 종료된 챌린지는 안내 -->
        <section v-if="state === 'join' || state === 'guest' || state === 'closed'" class="ch-panel ch-panel--invite" :class="`ch-panel--${state}`" aria-labelledby="ch-join-title" data-testid="state-join">
          <p v-if="notice" class="ch-panel__notice" role="status">{{ notice }}</p>
          <template v-if="state === 'closed'">
            <h2 id="ch-join-title" class="ch-panel__title">이미 종료된 챌린지예요</h2>
            <p class="ch-panel__text">종료일이 지나서 새로 참여하거나 인증을 추가할 수 없어요.</p>
            <RouterLink class="button v-button v-button--block v-button--outline ch-panel__action" :to="{ name: 'challenges', query: { status: 'ONGOING' } }">진행 중인 챌린지 보기</RouterLink>
          </template>
          <template v-else-if="state === 'guest'">
            <h2 id="ch-join-title" class="ch-panel__title">로그인이 필요해요</h2>
            <p class="ch-panel__text">챌린지 안내와 참여자 수는 누구나 볼 수 있지만, 참여하기와 인증은 회원만 할 수 있어요.</p>
            <RouterLink class="button v-button v-button--block ch-panel__action" :to="loginLocation(route.fullPath)" data-testid="login-join">로그인하고 참여하기</RouterLink>
          </template>
          <template v-else>
            <h2 id="ch-join-title" class="ch-panel__title">{{ challenge.status === 'UPCOMING' ? '미리 참여할 수 있어요' : '지금 참여할 수 있어요' }}</h2>
            <p class="ch-panel__text">
              <template v-if="challenge.status === 'UPCOMING'">시작일 전에도 미리 참여해 둘 수 있어요. 인증은 {{ formatMonthDay(challenge.startDate) }}부터 할 수 있어요.</template>
              <template v-else>참여하면 진행 중인 날에 하루 한 번 인증할 수 있어요.</template>
            </p>
            <button type="button" class="button v-button v-button--block ch-panel__action" :aria-disabled="busy === 'join' ? 'true' : undefined" data-testid="join" @click="join">
              {{ busy === 'join' ? '참여하는 중…' : challenge.status === 'UPCOMING' ? '미리 참여하기' : '참여하기' }}
            </button>
          </template>
        </section>

        <!-- 참여한 적이 있는 상태: 달성도 + 상태별 안내 -->
        <section v-else class="ch-panel ch-panel--mine" :class="`ch-panel--${state}`" aria-labelledby="ch-my-title" :data-testid="`state-${state}`">
          <h2 id="ch-my-title" ref="panelTitle" class="ch-panel__title" tabindex="-1">
            <template v-if="state === 'completed'">목표를 모두 채웠어요</template>
            <template v-else-if="state === 'failed'">기간이 끝났어요 · 목표를 채우지 못했어요</template>
            <template v-else-if="state === 'quit'">그만둔 챌린지예요</template>
            <template v-else-if="state === 'upcoming'">참여 중 · 아직 시작 전이에요</template>
            <template v-else>내 진행</template>
          </h2>
          <ChallengeProgress
            variant="summary"
            :goal="challenge.goalCount"
            :count="challenge.my.checkinCount"
            :label="state === 'failed' ? '최종 기록' : state === 'completed' ? '달성도' : '내 달성도'"
            :tone="progressTone"
          />
          <p v-if="state === 'completed'" class="ch-panel__text">
            목표 {{ challenge.goalCount }}회를 모두 채웠어요. 남긴 인증 기록은 언제든 다시 볼 수 있어요.<template v-if="challenge.status === 'ONGOING'"> 기간 안에는 계속 인증할 수 있어요.</template>
          </p>
          <p v-if="state === 'failed'" class="ch-panel__text">챌린지 기간이 끝나 추가 인증은 닫혔어요. 그동안 남긴 {{ challenge.my.checkinCount }}회 인증 기록은 그대로 보관돼요.</p>
          <p v-if="state === 'upcoming'" class="ch-panel__text">미리 참여했어요. 인증은 {{ formatMonthDay(challenge.startDate) }}부터 열려요.</p>

          <template v-if="state === 'quit'">
            <p v-if="canJoin(challenge)" class="ch-panel__text">종료 전이라 다시 참여할 수 있어요. 다시 참여하면 이전 인증 기록이 이어져요.</p>
            <p v-else class="ch-panel__text">종료된 챌린지라 다시 참여할 수 없어요.</p>
            <button v-if="canJoin(challenge)" type="button" class="button v-button v-button--block ch-panel__action" :aria-disabled="busy === 'join' ? 'true' : undefined" data-testid="rejoin" @click="join">
              {{ busy === 'join' ? '참여하는 중…' : '다시 참여하기' }}
            </button>
          </template>

          <!-- 오늘 인증: 진행 중일 때만. 시트에서 메모·사진(선택)을 적고 저장한다. -->
          <template v-if="showCheckIn">
            <button v-if="!challenge.my.checkedInToday" type="button" class="button v-button v-button--block ch-checkin" aria-haspopup="dialog" data-testid="checkin" @click="startCheckin">
              오늘 인증하기
            </button>
            <div v-else class="ch-done" data-testid="checked-today">
              <button type="button" class="button v-button v-button--block ch-checkin ch-checkin--done" disabled>오늘 인증했어요</button>
              <button v-if="latest" type="button" class="button v-button v-button--block v-button--outline ch-append" aria-haspopup="dialog" data-testid="append" @click="startEdit(latest, 'append')">메모·사진 덧붙이기</button>
            </div>
            <p class="ch-panel__hint">하루에 한 번 인증할 수 있어요</p>
          </template>
          <p v-if="notice" class="ch-panel__notice" role="status">{{ notice }}</p>
        </section>

        <!-- 내 인증 기록: 참여한 적 있는 회원(그만둔 회원도 읽기만 한다. 수정·삭제·인증은 참여 중일 때만) -->
        <section v-if="canReadCheckins(challenge)" class="ch-records-card" aria-labelledby="ch-records-title" data-testid="records">
          <div class="ch-records__head">
            <h2 id="ch-records-title" class="ch-panel__title">내 인증 기록<span class="visually-hidden"> ({{ checkins.length }}건)</span></h2>
            <span class="ch-lock">나만 보기</span>
          </div>

          <p v-if="checkinsFailed" class="field-message field-message--error" role="alert">인증 기록을 불러오지 못했어요. 화면을 새로 고친 뒤 다시 시도해 주세요.</p>
          <p v-else-if="checkins.length === 0" class="ch-panel__text">아직 인증 기록이 없어요.</p>
          <ul v-else class="ch-records">
            <li v-for="k in rounds" :key="k.checkinId" class="ch-record" :data-round="k.round">
              <div class="ch-record__body">
                <p class="ch-record__title">{{ formatDayLabel(k.date) }} · <span class="ch-record__round">{{ k.round }}회차</span></p>
                <p class="ch-record__memo">{{ k.memo || '메모 없음' }}</p>
                <button
                  v-if="canEditCheckins(challenge)"
                  type="button"
                  class="ch-record__edit"
                  :aria-label="`${formatDayLabel(k.date)} ${k.round}회차 기록 수정`"
                  aria-haspopup="dialog"
                  @click="startEdit(k)"
                >
                  수정
                </button>
              </div>
              <CheckinPhoto
                v-if="k.imageUrl"
                zoomable
                :load="loadPhoto(k)"
                :version="k.updatedAt"
                :alt="`${formatMonthDay(k.date)} ${k.round}회차 인증 사진`"
                @open="openViewer(k, $event)"
              />
            </li>
          </ul>
          <p v-if="state === 'quit' && checkins.length > 0" class="ch-panel__text ch-records__hint">그만둔 챌린지라 기록은 볼 수만 있어요. 다시 참여하면 고치거나 지울 수 있어요.</p>
          <p v-else-if="!canEditCheckins(challenge) && checkins.length > 0" class="ch-panel__text ch-records__hint">챌린지가 진행 중일 때만 기록을 고치거나 지울 수 있어요.</p>
        </section>
      </div>
    </template>

    <CheckinEditPanel
      v-if="editTarget && challenge"
      :key="editTarget.checkinId ?? 'new'"
      :checkin="editTarget"
      :round="editTarget.round"
      :mode="editing.mode"
      :challenge-title="challenge.title"
      :load-photo="editing.mode === 'create' ? null : loadPhoto(editTarget)"
      :save="editing.mode === 'create' ? checkIn : savePatch(editTarget)"
      :remove="editing.mode === 'create' ? null : removeCheckin(editTarget)"
      :goal-after-delete="goalAfterDelete"
      @dirty="editDirty = $event"
      @saved="onSaved"
      @removed="onRemoved"
      @cancel="closeEdit"
      @error="onEditError"
    />
    <PostPhotoLightbox v-if="viewer" :images="viewer" @close="closeViewer" />

    <FormSheet v-if="managing && challenge" title="챌린지 관리" :subtitle="challenge.title" narrow @close="closeConfirm">
      <div class="post-sheet__list">
        <button v-if="canQuit(challenge)" type="button" class="post-sheet__option" data-testid="quit" @click="ask('quit')">챌린지 그만두기</button>
        <button v-if="challenge.canDelete" type="button" class="post-sheet__option post-sheet__option--danger" data-testid="delete" @click="ask('delete')">챌린지 삭제하기</button>
      </div>
    </FormSheet>

    <ConfirmDialog
      v-if="confirmQuit"
      title="챌린지를 그만둘까요?"
      message="그만둬도 지금까지의 인증 기록은 남아요. 종료 전에 다시 참여하면 이어서 쓸 수 있어요. 그만두는 동안에는 기록을 볼 수만 있고 고치거나 지울 수는 없어요."
      confirm-label="그만두기"
      @cancel="closeConfirm"
      @confirm="doQuit"
    />
    <ConfirmDialog
      v-if="confirmDelete"
      title="이 챌린지를 삭제할까요?"
      message="참여자의 기록은 남지만 챌린지는 더 보이지 않아요. 삭제하면 목록과 상세에서 사라져요."
      :busy="busy === 'delete'"
      @cancel="closeConfirm"
      @confirm="doDelete"
    />
    <ConfirmDialog
      v-if="leaveAsking"
      title="고친 내용을 버릴까요?"
      message="이 화면을 나가면 저장하지 않은 메모와 사진이 사라져요."
      cancel-label="계속 고치기"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </section>
</template>
