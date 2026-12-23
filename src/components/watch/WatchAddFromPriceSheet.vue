<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import FormSheet from '@/components/common/FormSheet.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import {
  WATCH_LIMITS,
  describeWatchError,
  itemTitle,
  trimmedCodePointCount,
  validateGroupName,
  validateLabel,
  validateShipDate,
} from '@/features/watch/watchContract'
import { formatDate } from '@/features/prices/priceFormat'
import WatchShipFields from './WatchShipFields.vue'
import '@/styles/watch.css'

/**
 * 가격 화면의 "지켜보기" 시트 (SCRUM-119, 계약 10장 · v5.1 watch_add, SCRUM-133). 품목·지역은 지금 보고 있는 값으로 고정하고(바꾸려면 가격 화면에서 바꾼다),
 * 담을 곳은 기존 그룹(WG-6) 또는 새 그룹(WG-2 + items 1개, 한 트랜잭션)을 고른다. 출하 예정일은 필수, 메모는 선택이다.
 * 저장하면 같은 시트에서 결과와 "그룹에서 보기" 링크를 보인다.
 */
const props = defineProps({
  api: { type: Object, required: true },
  region: { type: Object, required: true }, // { regionCode, name }
  item: { type: Object, required: true }, // { itemId, name, kind, grade, unit }
  today: { type: String, required: true },
})
const emit = defineEmits(['close', 'dirty'])

const NEW = 'new'
const ids = { name: useId(), nameError: useId(), groupError: useId() }
const groups = shallowRef({ status: 'loading', list: [], error: null })
const choice = ref(null) // groupId | 'new'
const newName = ref('')
const shipDate = ref('')
const label = ref('')
const errors = ref({})
const busy = ref(false)
const failure = ref(null)
const failureRef = ref(null)
const done = shallowRef(null) // { groupId, groupName, created }

const dirty = computed(() => done.value === null && (shipDate.value !== '' || label.value.trim() !== '' || newName.value.trim() !== ''))
watch(dirty, (value) => emit('dirty', value), { immediate: true })
const fullGroups = computed(() => new Set(groups.value.list.filter((g) => g.itemCount >= WATCH_LIMITS.itemsPerGroup).map((g) => g.groupId)))
const groupLimit = computed(() => groups.value.list.length >= WATCH_LIMITS.groups)
const itemText = computed(() => [itemTitle(props.item), props.item.unit].filter(Boolean).join(' · '))

let controller = null
async function loadGroups() {
  controller?.abort()
  controller = new AbortController()
  groups.value = { status: 'loading', list: [], error: null }
  try {
    const { groups: list } = await props.api.listGroups({ signal: controller.signal })
    groups.value = { status: 'success', list, error: null }
    // 기본 선택: 가장 최근에 바뀐 그룹(목록 맨 위). 그룹이 없으면 새 그룹.
    if (choice.value === null || (choice.value !== NEW && !list.some((g) => g.groupId === choice.value))) {
      choice.value = list.find((g) => g.itemCount < WATCH_LIMITS.itemsPerGroup)?.groupId ?? NEW
    }
  } catch (error) {
    if (!isAbortError(error)) groups.value = { status: 'error', list: [], error: describeWatchError(error) }
  }
}
onMounted(loadGroups)
onBeforeUnmount(() => controller?.abort())

async function submit() {
  if (busy.value || done.value) return
  failure.value = null
  const next = {
    group: choice.value === null ? '담을 그룹을 골라 주세요.' : null,
    name: choice.value === NEW ? validateGroupName(newName.value) : null,
    shipDate: validateShipDate(shipDate.value, props.today),
    label: validateLabel(label.value),
  }
  errors.value = next
  if (Object.values(next).some(Boolean)) return
  const entry = { regionCode: props.region.regionCode, itemId: props.item.itemId, shipDate: shipDate.value, label: label.value }
  busy.value = true
  try {
    if (choice.value === NEW) {
      const detail = await props.api.createGroup({ name: newName.value, items: [entry] })
      done.value = { groupId: detail.groupId, groupName: detail.name, created: true }
    } else {
      const groupId = choice.value
      await props.api.addItem(groupId, entry)
      done.value = { groupId, groupName: groups.value.list.find((g) => g.groupId === groupId)?.name ?? '', created: false }
    }
    emit('dirty', false)
  } catch (error) {
    if (isAbortError(error)) return
    const info = describeWatchError(error)
    if (info.code === 'WATCH_GROUP_NAME_DUPLICATED') errors.value = { name: `${info.title}. ${info.message}` }
    else if (info.code === 'WATCH_ITEM_DUPLICATED') errors.value = { shipDate: `${info.title}. ${info.message}` }
    else {
      failure.value = info
      // 고른 그룹이 사라졌으면 목록을 다시 읽는다(다른 탭에서 삭제 등).
      if (info.list) await loadGroups()
      await nextTick()
      failureRef.value?.focus()
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <FormSheet :title="done ? '지켜보기에 담았어요' : '출하 지켜보기에 담기'" :busy="busy" @close="emit('close')">
    <!-- 저장 결과 -->
    <div v-if="done" class="watch-done" role="status" data-testid="watch-done">
      <p class="watch-done__text">
        <strong>{{ itemText }} · {{ region.name }}</strong>({{ formatDate(shipDate) }} 출하)을
        <template v-if="done.created">새 그룹 "{{ done.groupName }}"에 담았어요.</template>
        <template v-else>"{{ done.groupName }}" 그룹에 담았어요.</template>
      </p>
      <p class="v-note">지금의 최신 소매 시세가 기준가가 됐어요. 이후 시세 변화는 그룹 화면에서 볼 수 있어요.</p>
      <RouterLink class="button v-button v-button--block" :to="{ name: 'watch-group', params: { groupId: done.groupId } }" data-autofocus>그룹에서 보기</RouterLink>
      <button type="button" class="button v-button v-button--block v-button--outline" @click="emit('close')">가격 화면으로 돌아가기</button>
    </div>

    <form v-else class="watch-form" novalidate @submit.prevent="submit">
      <div v-if="failure" ref="failureRef" class="form-error" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
      </div>

      <div class="watch-target">
        <p class="watch-target__label">지켜볼 작물</p>
        <p class="watch-target__value">{{ itemText }} · {{ region.name }}</p>
        <p class="visually-hidden">품목·지역을 바꾸려면 가격 화면에서 먼저 바꿔 주세요.</p>
      </div>

      <fieldset class="watch-choice" :aria-describedby="errors.group ? ids.groupError : undefined">
        <legend class="v-label">담을 그룹</legend>
        <SkeletonBlock v-if="groups.status === 'loading'" variant="watch-choice" label="내 관찰 그룹을 불러오는 중이에요…" :count="2" />
        <div v-else-if="groups.status === 'error'" class="form-error" role="alert">
          <strong>{{ groups.error.title }}</strong> 그룹 목록을 불러오지 못했어요. 새 그룹으로 담거나 다시 시도해 주세요.
          <button type="button" class="button button--secondary button--small" @click="loadGroups">다시 시도</button>
        </div>
        <template v-if="groups.status !== 'loading'">
          <label v-for="g in groups.list" :key="g.groupId" class="watch-choice__option" :class="{ 'is-disabled': fullGroups.has(g.groupId) }">
            <input v-model="choice" type="radio" name="watch-group-choice" :value="g.groupId" :disabled="fullGroups.has(g.groupId) || busy" />
            <span class="watch-choice__text">
              <span class="watch-choice__name">{{ g.name }}</span>
              <small>작물 {{ g.itemCount }}개<template v-if="fullGroups.has(g.groupId)"> · 가득 참({{ WATCH_LIMITS.itemsPerGroup }}개)</template></small>
            </span>
          </label>
          <label class="watch-choice__option" :class="{ 'is-disabled': groupLimit }">
            <input v-model="choice" type="radio" name="watch-group-choice" :value="NEW" :disabled="groupLimit || busy" data-testid="choice-new" />
            <span class="watch-choice__text">
              <span class="watch-choice__name">새 그룹 만들기</span>
              <small>{{ groupLimit ? `그룹은 ${WATCH_LIMITS.groups}개까지 만들 수 있어요` : `그룹은 ${WATCH_LIMITS.groups}개까지 (${groups.list.length} / ${WATCH_LIMITS.groups})` }}</small>
            </span>
          </label>
        </template>
        <p v-if="errors.group" :id="ids.groupError" class="field-message field-message--error" role="alert">{{ errors.group }}</p>
      </fieldset>

      <div v-if="choice === NEW" class="v-field">
        <div class="v-label">
          <label :for="ids.name">새 그룹 이름 <span class="watch-field__req">필수</span></label>
          <span class="v-count">{{ trimmedCodePointCount(newName) }}/{{ WATCH_LIMITS.name }}자</span>
        </div>
        <input
          :id="ids.name"
          v-model="newName"
          type="text"
          class="v-input"
          autocomplete="off"
          placeholder="예: 12월 출하 예정"
          :aria-invalid="errors.name ? 'true' : undefined"
          :aria-describedby="errors.name ? ids.nameError : undefined"
        />
        <p v-if="errors.name" :id="ids.nameError" class="field-message field-message--error" role="alert">{{ errors.name }}</p>
      </div>

      <WatchShipFields class="watch-fields--pair" v-model:ship-date="shipDate" v-model:label="label" :today="today" :errors="errors" :disabled="busy" />
      <p class="v-note">지금의 최신 소매 시세가 기준가가 돼요.</p>

      <div class="v-actions">
        <button type="button" class="button v-button v-button--outline v-cancel" @click="emit('close')">취소</button>
        <button type="submit" class="button v-button watch-submit" :aria-disabled="busy ? 'true' : undefined" data-testid="watch-submit">
          {{ busy ? '담는 중…' : '지켜보기에 담기' }}
        </button>
      </div>
    </form>
  </FormSheet>
</template>
