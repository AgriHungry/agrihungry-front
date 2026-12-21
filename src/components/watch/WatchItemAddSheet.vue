<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { isAbortError } from '@/api/ApiError'
import ItemSheet from '@/components/price/ItemSheet.vue'
import FormSheet from '@/components/common/FormSheet.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { describeWatchError, itemTitle, validateLabel, validateShipDate } from '@/features/watch/watchContract'
import { usePriceCatalogStore } from '@/stores/priceCatalog'
import WatchShipFields from './WatchShipFields.vue'

/**
 * 작물 추가 시트 (SCRUM-119, WG-6 · v5.1 SCRUM-133). 지역은 시안의 고르기 칸(select), 품목은 품목 선택 시트(ItemSheet)를 그대로 쓰고,
 * 지역·품목 목록(I-0·I-1)은 가격 기준 데이터 저장소가 받아 둔 값을 나눠 쓴다. 품목 옆 가격은 최신 개요(I-2)를 받았을 때만 보인다.
 * source가 null이면(가격 정보 미연결) 고를 수 없다는 안내만 보인다. 기준가는 서버가 저장 시점에 정한다(보내지 않는다).
 * save(item)는 부모의 요청 함수다. 그룹이 없어진 오류는 'error'로 부모에게 넘긴다.
 */
const props = defineProps({
  source: { type: Object, default: null },
  today: { type: String, required: true },
  save: { type: Function, required: true },
  initialRegion: { type: String, default: null },
})
const emit = defineEmits(['saved', 'close', 'dirty', 'error'])

const catalog = usePriceCatalogStore()
const regions = shallowRef({ status: 'loading', list: [] })
const items = shallowRef({ status: 'idle', list: [] })
const latestRows = shallowRef(null) // null: 가격 줄을 보이지 않는다
const regionCode = ref(null)
const itemId = ref(null)
const shipDate = ref('')
const label = ref('')
const errors = ref({})
const busy = ref(false)
const failure = ref(null)
const failureRef = ref(null)
const pickerOpen = ref(false)
const pickButton = ref(null)
const ids = { region: useId(), item: useId() }

const region = computed(() => regions.value.list.find((r) => r.regionCode === regionCode.value) ?? null)
const selectedItem = computed(() => items.value.list.find((i) => i.itemId === itemId.value) ?? null)
const itemLabel = (item) => [itemTitle(item), item.unit].filter(Boolean).join(' · ')
const dirty = computed(() => itemId.value !== null || shipDate.value !== '' || label.value.trim() !== '')
watch(dirty, (value) => emit('dirty', value), { immediate: true })

let controller = null
onBeforeUnmount(() => controller?.abort())

async function loadRegions() {
  if (!props.source) return
  regions.value = { status: 'loading', list: [] }
  try {
    const list = await catalog.getRegions(props.source)
    regions.value = { status: Array.isArray(list) && list.length ? 'success' : 'empty', list: Array.isArray(list) ? list : [] }
    const first = list.find((r) => r.regionCode === props.initialRegion) ?? list[0]
    if (first) selectRegion(first.regionCode)
  } catch (error) {
    if (!isAbortError(error)) regions.value = { status: 'error', list: [] }
  }
}

async function selectRegion(code) {
  regionCode.value = code
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  items.value = { status: 'loading', list: [] }
  latestRows.value = null
  try {
    const list = await catalog.getItems(props.source, { region: code, signal })
    if (signal.aborted) return
    const safe = Array.isArray(list) ? list : []
    items.value = { status: safe.length ? 'success' : 'empty', list: safe }
    if (!safe.some((i) => i.itemId === itemId.value)) itemId.value = null
  } catch (error) {
    if (!isAbortError(error) && !signal.aborted) items.value = { status: 'error', list: [] }
    return
  }
  // 최신 가격은 고르는 데 도움만 준다. 실패해도 품목은 고를 수 있다.
  try {
    const latest = await props.source.api.getLatest({ region: code, signal })
    if (!signal.aborted) latestRows.value = Array.isArray(latest?.items) ? latest.items.filter((r) => Number.isInteger(r?.item?.itemId)) : null
  } catch {
    if (!signal.aborted) latestRows.value = null
  }
}

onMounted(loadRegions)

async function closePicker() {
  pickerOpen.value = false
  await nextTick()
  pickButton.value?.focus()
}
function pick(id) {
  itemId.value = Number(id)
  errors.value = { ...errors.value, item: null }
  closePicker()
}

async function submit() {
  if (busy.value) return
  failure.value = null
  const next = {
    item: itemId.value === null ? '품목을 골라 주세요.' : null,
    shipDate: validateShipDate(shipDate.value, props.today),
    label: validateLabel(label.value),
  }
  errors.value = next
  if (next.item || next.shipDate || next.label) return
  busy.value = true
  try {
    const saved = await props.save({ regionCode: regionCode.value, itemId: itemId.value, shipDate: shipDate.value, label: label.value })
    emit('dirty', false)
    emit('saved', saved)
  } catch (error) {
    if (isAbortError(error)) return
    const info = describeWatchError(error)
    if (info.list || info.refresh) {
      emit('dirty', false)
      emit('error', error)
      return
    }
    if (info.code === 'WATCH_ITEM_DUPLICATED') {
      errors.value = { shipDate: `${info.title}. ${info.message}` }
    } else {
      failure.value = info
      await nextTick()
      failureRef.value?.focus()
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <FormSheet title="작물 추가" :busy="busy" @close="emit('close')">
    <div v-if="!source" class="state state--empty" role="status" data-testid="catalog-off">
      <p class="state-title">지금은 작물을 고를 수 없어요</p>
      <p class="state-message">가격 정보가 아직 연결되지 않아 지역·품목 목록을 불러올 수 없어요. 그룹 이름 변경·삭제와 출하일 수정은 할 수 있어요.</p>
    </div>
    <form v-else class="watch-form" novalidate @submit.prevent="submit">
      <div v-if="failure" ref="failureRef" class="form-error" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
      </div>

      <SkeletonBlock v-if="regions.status === 'loading'" variant="watch-pick" label="지역 목록을 불러오는 중이에요…" :count="2" />
      <div v-else-if="regions.status !== 'success'" class="form-error" role="alert">
        지역 목록을 불러오지 못했어요.
        <button type="button" class="button button--secondary button--small" @click="loadRegions">다시 시도</button>
      </div>
      <template v-else>
        <div class="v-field">
          <label class="v-label" :for="ids.region"><span>지역 <span class="watch-field__req">필수</span></span></label>
          <select :id="ids.region" class="v-input" :value="regionCode" @change="selectRegion($event.target.value)">
            <option v-for="r in regions.list" :key="r.regionCode" :value="r.regionCode">{{ r.name }}</option>
          </select>
        </div>
        <div class="v-field" role="group" :aria-labelledby="ids.item">
          <span :id="ids.item" class="v-label"><span>품목 <span class="watch-field__req">필수</span></span></span>
          <!-- 품목 칸(SCRUM-167): 목록을 받았으면 칸 전체가 버튼 하나다(중첩 버튼 없음). 불러오는 중·빈 목록·오류에서는 지금처럼 글자 칸(+다시 시도)이다. -->
          <button
            v-if="items.status === 'success'"
            ref="pickButton"
            type="button"
            class="watch-pick watch-pick--button v-input"
            aria-haspopup="dialog"
            data-testid="pick-item"
            @click="pickerOpen = true"
          >
            <span class="watch-pick__name">
              <span class="visually-hidden">선택한 품목: </span>{{ selectedItem ? itemLabel(selectedItem) : '아직 고르지 않았어요' }}
            </span>
            <span class="watch-pick__change">{{ selectedItem ? '바꾸기' : '고르기' }}</span>
          </button>
          <div v-else class="watch-pick v-input">
            <p class="watch-pick__name">
              <span class="visually-hidden">선택한 품목: </span>
              <template v-if="items.status === 'loading'">불러오는 중…</template>
              <template v-else-if="items.status === 'error'">품목을 불러오지 못했어요</template>
              <template v-else-if="items.status === 'empty'">이 지역에서 고를 수 있는 품목이 없어요</template>
            </p>
            <button v-if="items.status === 'error'" type="button" class="watch-pick__change" @click="selectRegion(regionCode)">다시 시도</button>
          </div>
          <p v-if="errors.item" class="field-message field-message--error" role="alert">{{ errors.item }}</p>
        </div>
      </template>

      <WatchShipFields v-model:ship-date="shipDate" v-model:label="label" :today="today" :errors="errors" />
      <p class="v-note">저장할 때의 최신 소매 시세가 이 항목의 기준가가 돼요.<span class="visually-hidden"> 기준가는 나중에 바뀌지 않아요.</span></p>
      <div class="v-actions">
        <button type="button" class="button v-button v-button--outline v-cancel" @click="emit('close')">취소</button>
        <button type="submit" class="button v-button" :aria-disabled="busy || regions.status !== 'success' ? 'true' : undefined" data-testid="add-submit">
          {{ busy ? '추가하는 중…' : '이 작물 추가하기' }}
        </button>
      </div>
    </form>

    <!-- 품목 선택 시트는 body로 옮긴다: 이 시트 안에 두면 Esc가 바깥 시트까지 닫는다. -->
    <Teleport to="body">
      <ItemSheet
        v-if="pickerOpen"
        class="watch-sheet"
        :items="items.list"
        :selected-id="itemId"
        :rows="latestRows ?? []"
        :show-price="latestRows !== null"
        :region-name="region?.name ?? ''"
        price-word="소매가격"
        :item-label="itemLabel"
        :close-on-wide="false"
        @select="pick"
        @close="closePicker"
      />
    </Teleport>
  </FormSheet>
</template>
