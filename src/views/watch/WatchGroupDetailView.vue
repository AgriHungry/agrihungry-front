<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import { loginLocation } from '@/auth/routeGuard'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import PageBar from '@/components/common/PageBar.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import WatchGroupManageSheet from '@/components/watch/WatchGroupManageSheet.vue'
import WatchGroupNameSheet from '@/components/watch/WatchGroupNameSheet.vue'
import WatchItemAddSheet from '@/components/watch/WatchItemAddSheet.vue'
import WatchItemCard from '@/components/watch/WatchItemCard.vue'
import WatchItemEditSheet from '@/components/watch/WatchItemEditSheet.vue'
import WatchItemMenuSheet from '@/components/watch/WatchItemMenuSheet.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { useWide } from '@/composables/useWide'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { WATCH_LIMITS, describeWatchError, itemTitle, todayKst } from '@/features/watch/watchContract'
import { loadWatchCatalogSource } from '@/features/watch/watchCatalog'
import { loadNearestPredictions, needsNearest } from '@/features/watch/watchNearest'
import { loadWatchSource, setWatchFlash, takeWatchFlash } from '@/features/watch/watchSource'
import { formatDate } from '@/features/prices/priceFormat'
import { registerUnsavedInput } from '@/router/unsavedInput'
import { useAuthStore } from '@/stores/auth'
import '@/styles/watch.css'
import '@/styles/sheet.css'

/**
 * 관찰 그룹 상세 (SCRUM-119, WG-3~WG-8). 항목 카드(실측 비교·예측), 그룹 관리(이름 바꾸기·삭제), 항목 관리(출하일·메모 고치기·제거), 작물 추가.
 * 그룹이 없거나 다른 회원의 것이면(404 WATCH_GROUP_NOT_FOUND) 안내를 남기고 목록으로 돌아간다.
 * 항목이 이미 없어진 오류(404 WATCH_ITEM_NOT_FOUND)는 서버 값으로 다시 읽어 맞춘다. 요청 중에는 같은 동작을 다시 받지 않는다.
 * 시트에 입력이 남아 있으면 화면을 떠날 때 확인한다(useLeaveConfirm). 모양은 v5.1 watch_group(SCRUM-133)를 따른다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const groupId = computed(() => Number(route.params.groupId))
const source = shallowRef(null)
const catalogSource = shallowRef(undefined) // undefined: 아직 고르지 않음, null: 가격 정보 미연결
const loadState = ref('loading') // loading | ready | error
const loadError = shallowRef(null)
const group = shallowRef(null)
const today = ref(todayKst())

const busy = ref(null) // deleteGroup | removeItem
const notice = ref(takeWatchFlash() ?? '')
const failure = ref(null)
const failureRef = ref(null)
const sheet = ref(null) // manage | rename | add | itemMenu | itemEdit
const confirm = ref(null) // deleteGroup | removeItem
const target = shallowRef(null) // 메뉴·수정·제거 대상 항목
const dirty = ref(false)
const heading = ref(null)
let opener = null
const wide = useWide()

const items = computed(() => group.value?.items ?? [])
const currency = computed(() => group.value?.currency ?? 'KRW')
const priceOff = computed(() => items.value.length > 0 && items.value.every((i) => i.actual.status === 'UNAVAILABLE'))
const atItemLimit = computed(() => items.value.length >= WATCH_LIMITS.itemsPerGroup)

// ---------------------------------------------------------------- 가까운 날짜 예측 (SCRUM-152)
// 예측이 NO_DATA·OUT_OF_RANGE인 항목만 기존 가격 예측 API(I-4)로 받아 가장 가까운 날짜의 값을 참고로 보여 준다.
// 카드는 먼저 그려지고 예측 상자만 나중에 채워진다. 실패·빈 응답이면 서버 상태 문구 그대로다.
const nearest = shallowRef({}) // watchItemId → 화면 모델
const nearestApi = computed(() => source.value?.predictionApi ?? catalogSource.value?.api ?? null)
const nearestSignature = (i) => [i.shipDate, i.prediction.status, i.prediction.baseDate, i.region.regionCode, i.item.itemId].join('|')
let nearestController = null
let nearestRun = 0
function refreshNearest() {
  nearestController?.abort()
  nearestController = null
  const api = nearestApi.value
  if (!api || !group.value) {
    nearest.value = {}
    return
  }
  const current = items.value.filter((i) => needsNearest(i, today.value))
  // 같은 항목(같은 출하일·상태·기준일)의 이미 받은 값은 그대로 두고, 바뀌었거나 없는 것만 다시 받는다.
  const kept = {}
  for (const i of current) {
    const old = nearest.value[i.watchItemId]
    if (old && old.signature === nearestSignature(i)) kept[i.watchItemId] = old
  }
  nearest.value = kept
  const pending = current.filter((i) => !kept[i.watchItemId])
  if (pending.length === 0) return
  const controller = new AbortController()
  nearestController = controller
  const run = ++nearestRun
  const signatures = new Map(pending.map((i) => [i.watchItemId, nearestSignature(i)]))
  loadNearestPredictions(pending, {
    getPredictions: (query) => api.getPredictions(query),
    today: today.value,
    currency: currency.value,
    signal: controller.signal,
    onResult: (watchItemId, view) => {
      if (run !== nearestRun || controller.signal.aborted) return
      nearest.value = { ...nearest.value, [watchItemId]: { ...view, signature: signatures.get(watchItemId) } }
    },
  })
}
watch(
  () => [nearestApi.value, today.value, items.value.map(nearestSignature).join(',')],
  () => refreshNearest(),
)

const unregisterUnsaved = registerUnsavedInput(() => sheet.value !== null && dirty.value)
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => sheet.value !== null && dirty.value)

// ---------------------------------------------------------------- 읽기

let requestId = 0
let controller = null
async function load({ silent = false } = {}) {
  if (!source.value) return
  const current = ++requestId
  controller?.abort()
  controller = new AbortController()
  if (!silent) loadState.value = 'loading'
  today.value = todayKst()
  try {
    const detail = await source.value.api.getGroup(groupId.value, { signal: controller.signal })
    if (current !== requestId) return
    group.value = detail
    loadState.value = 'ready'
  } catch (error) {
    if (current !== requestId || isAbortError(error)) return
    const info = describeWatchError(error)
    if (info.list) return goList(info)
    if (silent && loadState.value === 'ready') return
    loadError.value = error
    loadState.value = 'error'
  }
}

function goList(info) {
  closeAll()
  setWatchFlash(`${info.title}. ${info.message}`)
  router.replace({ name: 'watch-groups' })
}

onMounted(async () => {
  source.value = await loadWatchSource()
  await waitForAuthSettled(auth)
  if (auth.isAuthenticated) await load()
  catalogSource.value = await loadWatchCatalogSource()
})
watch(groupId, () => {
  closeAll()
  notice.value = ''
  failure.value = null
  load()
})
watch(
  () => auth.hasAccountSession,
  (now) => {
    if (now && source.value && loadState.value !== 'loading') load({ silent: loadState.value === 'ready' })
  },
)
onBeforeUnmount(() => {
  requestId += 1
  controller?.abort()
  nearestRun += 1
  nearestController?.abort()
  unregisterUnsaved()
})

// ---------------------------------------------------------------- 시트·확인 창

function open(kind, item = null) {
  // 읽는 중·읽기 실패에는 앞 그룹의 이름이 남아 있을 수 있다. 동작 대상은 주소의 그룹이므로 열지 않는다.
  if (busy.value || loadState.value !== 'ready') return
  if (!sheet.value && !confirm.value) opener = document.activeElement
  failure.value = null
  target.value = item ?? target.value
  dirty.value = false
  sheet.value = kind
}
function ask(kind) {
  sheet.value = null
  dirty.value = false
  confirm.value = kind
}
function closeAll() {
  sheet.value = null
  confirm.value = null
  dirty.value = false
}
async function closeAndRestore() {
  closeAll()
  await nextTick()
  if (opener?.isConnected) opener.focus()
  else heading.value?.focus()
  opener = null
}

async function showFailure(info) {
  failure.value = info
  await nextTick()
  failureRef.value?.focus()
}
/** 시트가 넘긴 오류(그룹·항목이 없어짐) 또는 화면 동작의 오류를 처리한다. */
async function handleError(error) {
  const info = describeWatchError(error)
  if (info.list) return goList(info)
  closeAll()
  await showFailure(info)
  if (info.refresh) await load({ silent: true })
}

const sortItems = (list) => [...list].sort((a, b) => (a.shipDate < b.shipDate ? -1 : a.shipDate > b.shipDate ? 1 : a.watchItemId - b.watchItemId))

// 이름 바꾸기 (WG-4)
const renameGroup = (name) => source.value.api.renameGroup(groupId.value, name)
async function onRenamed(detail) {
  group.value = detail
  notice.value = '그룹 이름을 바꿨어요.'
  await closeAndRestore()
}

// 그룹 삭제 (WG-5)
async function deleteGroup() {
  if (busy.value) return
  busy.value = 'deleteGroup'
  const { name } = group.value
  const count = items.value.length
  try {
    await source.value.api.removeGroup(groupId.value)
    closeAll()
    setWatchFlash(count > 0 ? `"${name}" 그룹과 작물 ${count}개를 삭제했어요.` : `"${name}" 그룹을 삭제했어요.`)
    await router.replace({ name: 'watch-groups' })
  } catch (error) {
    if (!isAbortError(error)) await handleError(error)
  } finally {
    busy.value = null
  }
}

// 작물 추가 (WG-6)
const addItem = (item) => source.value.api.addItem(groupId.value, item)
async function onAdded(item) {
  // 그룹 updatedAt·정렬을 서버 값으로 맞추기 위해 다시 읽는다. 다시 읽기에 실패하면 받은 항목만 넣는다.
  group.value = { ...group.value, items: sortItems([...items.value.filter((i) => i.watchItemId !== item.watchItemId), item]) }
  notice.value = `${itemTitle(item.item)}(${item.region.name}, ${formatDate(item.shipDate)} 출하)\u2060을 추가했어요.`
  await closeAndRestore()
  await load({ silent: true })
}

// 출하일·메모 고치기 (WG-7)
const updateItem = (patch) => source.value.api.updateItem(groupId.value, target.value.watchItemId, patch)
async function onUpdated(item) {
  group.value = { ...group.value, items: sortItems(items.value.map((i) => (i.watchItemId === item.watchItemId ? item : i))) }
  notice.value = '출하일·메모를 고쳤어요. 기준가는 그대로예요.'
  await closeAndRestore()
}

// 항목 제거 (WG-8)
async function removeItem() {
  if (busy.value || !target.value) return
  busy.value = 'removeItem'
  const item = target.value
  try {
    await source.value.api.removeItem(groupId.value, item.watchItemId)
    group.value = { ...group.value, items: items.value.filter((i) => i.watchItemId !== item.watchItemId) }
    notice.value = `${itemTitle(item.item)}(${formatDate(item.shipDate)} 출하)\u2060을 목록에서 뺐어요.`
    await closeAndRestore()
  } catch (error) {
    if (!isAbortError(error)) await handleError(error)
  } finally {
    busy.value = null
  }
}

const deleteMessage = computed(() => {
  const count = items.value.length
  return count > 0
    ? `이 그룹의 항목 ${count}개도 함께 삭제되며 다른 그룹에는 영향이 없습니다.`
    : '빈 그룹을 삭제합니다. 다른 그룹에는 영향이 없습니다.'
})
const removeMessage = computed(() => {
  const item = target.value
  if (!item) return ''
  return `${itemTitle(item.item)} · ${item.region.name} · ${formatDate(item.shipDate)} 출하 항목을 뺍니다. 다시 추가하면 그때의 시세가 새 기준가가 돼요.`
})
</script>

<template>
  <section class="page watch-page watch-detail" aria-label="관찰 그룹" data-page="watch-group">
    <PageBar :to="{ name: 'watch-groups' }" label="관찰 그룹 목록">
      <div v-if="group" class="sub-bar__title watch-head__title"><h1 id="watch-title" ref="heading" class="page-title" tabindex="-1">{{ group.name }}</h1></div>
      <div v-if="group" class="sub-bar__action watch-head__actions">
        <button type="button" class="watch-head__manage" aria-haspopup="dialog" data-testid="group-manage" @click="open('manage')">그룹 관리</button>
        <button
          v-if="wide && items.length > 0"
          type="button"
          class="button v-button watch-head__add"
          :aria-disabled="atItemLimit ? 'true' : undefined"
          data-testid="add-item"
          @click="!atItemLimit && open('add')"
        >
          작물 추가
        </button>
      </div>
    </PageBar>

    <SkeletonBlock v-if="auth.isInitializing || (loadState === 'loading' && !auth.loginUnconfirmed)" variant="watch-items" label="관찰 그룹을 불러오는 중이에요…" :count="2" />
    <LoginUnconfirmedState v-else-if="auth.loginUnconfirmed && !group" />
    <ApiErrorState v-else-if="loadState === 'error'" :error="loadError" @retry="load()" />

    <template v-else-if="group">
      <p class="watch-lead">작물 {{ items.length }}개<span class="only-wide"> · 소매 시세(KAMIS) 기준, 원 단위</span><span class="only-narrow visually-hidden">, 소매 시세(KAMIS) 기준, 원 단위</span><span class="visually-hidden">. 등록할 때의 시세를 기준가로 비교해요.</span></p>

      <p v-if="notice" class="notice notice--result" role="status">{{ notice }}</p>
      <div v-if="failure" ref="failureRef" class="form-error watch-failure" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
        <RouterLink v-if="failure.auth" :to="loginLocation(route.fullPath)">로그인하러 가기</RouterLink>
      </div>
      <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>
      <p v-if="priceOff" class="notice watch-off" role="note">지금은 서버에서 시세를 확인할 수 없어요. 작물 추가는 잠시 뒤 다시 해 주세요. 출하일·메모 수정과 삭제는 할 수 있어요.</p>

      <EmptyState v-if="items.length === 0" title="아직 담은 작물이 없어요" description="출하할 작물과 지역, 출하 예정일을 담으면 등록할 때의 소매 시세와 지금 시세를 비교해 보여 드려요.">
        <button type="button" class="button" data-testid="add-item" @click="open('add')">작물 추가</button>
      </EmptyState>
      <template v-else>
        <ul class="watch-items" aria-label="지켜보는 작물">
          <WatchItemCard
            v-for="item in items"
            :key="item.watchItemId"
            :item="item"
            :today="today"
            :currency="currency"
            :busy="busy !== null"
            :nearest="nearest[item.watchItemId] ?? null"
            @menu="open('itemMenu', $event)"
          />
        </ul>
        <button
          v-if="!wide"
          type="button"
          class="button v-button v-button--outline watch-add"
          :aria-disabled="atItemLimit ? 'true' : undefined"
          data-testid="add-item"
          @click="!atItemLimit && open('add')"
        >
          작물 추가
        </button>
        <p class="watch-limit">한 그룹에 작물 {{ WATCH_LIMITS.itemsPerGroup }}개까지 담을 수 있어요 ({{ items.length }} / {{ WATCH_LIMITS.itemsPerGroup }}).</p>
      </template>
    </template>

    <WatchGroupManageSheet
      v-if="sheet === 'manage' && group"
      :group-name="group.name"
      :item-count="items.length"
      @rename="open('rename')"
      @delete="ask('deleteGroup')"
      @close="closeAndRestore"
    />
    <WatchGroupNameSheet
      v-if="sheet === 'rename' && group"
      mode="rename"
      :initial-name="group.name"
      :save="renameGroup"
      @dirty="dirty = $event"
      @saved="onRenamed"
      @error="handleError"
      @close="closeAndRestore"
    />
    <WatchItemAddSheet
      v-if="sheet === 'add' && catalogSource !== undefined"
      :source="catalogSource"
      :today="today"
      :save="addItem"
      :initial-region="items[0]?.region.regionCode ?? null"
      @dirty="dirty = $event"
      @saved="onAdded"
      @error="handleError"
      @close="closeAndRestore"
    />
    <WatchItemMenuSheet v-if="sheet === 'itemMenu' && target" :item="target" @edit="open('itemEdit')" @remove="ask('removeItem')" @close="closeAndRestore" />
    <WatchItemEditSheet
      v-if="sheet === 'itemEdit' && target"
      :item="target"
      :today="today"
      :save="updateItem"
      @dirty="dirty = $event"
      @saved="onUpdated"
      @error="handleError"
      @close="closeAndRestore"
    />

    <ConfirmDialog
      v-if="confirm === 'deleteGroup' && group"
      :title="`'${group.name}' 그룹을 삭제할까요?`"
      :message="deleteMessage"
      :busy="busy === 'deleteGroup'"
      @cancel="closeAndRestore"
      @confirm="deleteGroup"
    />
    <ConfirmDialog
      v-if="confirm === 'removeItem' && target"
      title="이 항목을 제거할까요?"
      :message="removeMessage"
      confirm-label="제거하기"
      busy-label="제거하는 중…"
      :busy="busy === 'removeItem'"
      @cancel="closeAndRestore"
      @confirm="removeItem"
    />
    <ConfirmDialog
      v-if="leaveAsking"
      title="입력한 내용을 버릴까요?"
      message="이 화면을 나가면 저장하지 않은 입력이 사라져요."
      cancel-label="계속 입력하기"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </section>
</template>
