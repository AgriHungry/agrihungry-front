<script setup>
import { nextTick, ref, useId } from 'vue'
import { RouterLink } from 'vue-router'
import { CROP_MAX, checkCropName, groupChecklist } from '@/features/ai/aiContract'
import AiEvidence from './AiEvidence.vue'
import AiIcon from './AiIcon.vue'
import AiPlusOffer from './AiPlusOffer.vue'
import AiStateCard from './AiStateCard.vue'
import AiWaiting from './AiWaiting.vue'

/** 사진 한 장의 흐름: 확인 중 → 후보 고르기(M5) → 코칭(M6·M7)·작물 아님·오류. notice는 서버 문구 그대로 보인다. */
const props = defineProps({
  entry: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  photoBlocked: { type: Boolean, default: false },
  plusOffer: { type: String, default: null },
})
const emit = defineEmits(['confirm', 'retry', 'repick', 'cancel'])

const inputId = useId()
const manual = ref(false)
const crop = ref('')
const cropError = ref('')
const cropInput = ref(null)

async function openManual() {
  manual.value = true
  await nextTick()
  cropInput.value?.focus()
}
function submitCrop() {
  cropError.value = checkCropName(crop.value) ?? ''
  if (!cropError.value) emit('confirm', crop.value)
}
</script>

<template>
  <div class="ai-photo" :data-photo-status="entry.status">
    <div v-if="entry.previewUrl && entry.status !== 'coached'" class="ai-card">
      <div class="ai-card__head">
        <h2 class="ai-card__label">올린 작물 사진 미리보기</h2>
        <button type="button" class="ai-chip-button" :disabled="busy || photoBlocked" @click="emit('repick')">다시 고르기</button>
      </div>
      <img class="ai-photo__preview" :src="entry.previewUrl" alt="올린 작물 사진" />
    </div>

    <AiWaiting
      v-if="entry.status === 'loading'"
      :label="entry.stage === 'confirm' ? '출하 준비 안내를 만들고 있어요' : '사진을 확인하고 있어요'"
      :note="entry.stage === 'confirm' ? '취소하면 사진을 다시 올려야 할 수 있어요.' : '이미 보낸 사진은 취소해도 횟수에 포함될 수 있어요.'"
      @cancel="emit('cancel')"
    />

    <div v-else-if="entry.status === 'candidates'" class="ai-card ai-card--accent">
      <p class="ai-badge ai-badge--accent"><AiIcon name="info" />작물 확인 필요</p>
      <h2 class="ai-card__title">어떤 작물인지 눌러서 골라 주세요</h2>
      <p class="ai-card__text">{{ entry.notice }}</p>
      <ul class="ai-candidates">
        <li v-for="(c, i) in entry.candidates" :key="c.name">
          <button
            type="button"
            class="ai-candidate"
            :class="{ 'ai-candidate--supported': c.supportedItemId != null }"
            :disabled="busy"
            @click="emit('confirm', c.name)"
          >
            <span>
              <strong>{{ i + 1 }}. {{ c.name }}</strong>
              <small>{{ c.supportedItemId != null ? '지원 품목 · 출하 점검표와 시세 안내' : '출하 점검표 안내' }}</small>
            </span>
            <AiIcon name="next" />
          </button>
        </li>
      </ul>
      <button v-if="!manual" type="button" class="ai-button ai-button--outline" :disabled="busy" @click="openManual">
        <AiIcon name="pencil" />목록에 없어요 · 직접 입력
      </button>
      <form v-else class="ai-manual" novalidate @submit.prevent="submitCrop">
        <label :for="inputId">작물 이름</label>
        <input
          :id="inputId"
          ref="cropInput"
          v-model="crop"
          class="ai-input"
          type="text"
          autocomplete="off"
          :maxlength="CROP_MAX"
          :aria-invalid="cropError ? 'true' : undefined"
          :aria-describedby="cropError ? `${inputId}-error` : undefined"
          placeholder="예: 대파"
        />
        <p v-if="cropError" :id="`${inputId}-error`" class="ai-error-text" role="alert">{{ cropError }}</p>
        <button type="submit" class="ai-button ai-button--primary" :disabled="busy">이 작물로 안내받기</button>
      </form>
    </div>

    <template v-else-if="entry.status === 'coached'">
      <div class="ai-card" :class="entry.result.priceSupported ? 'ai-card--answer' : 'ai-card--accent'">
        <p v-if="entry.result.priceSupported" class="ai-badge ai-badge--primary"><AiIcon name="check" />지원 품목</p>
        <p v-else class="ai-badge ai-badge--accent"><AiIcon name="info" />AI가 만든 일반 정보</p>
        <h2 class="ai-card__title ai-card__title--crop">{{ entry.result.crop }}</h2>
        <img v-if="entry.previewUrl" class="ai-photo__preview" :src="entry.previewUrl" alt="올린 작물 사진" />
        <p class="ai-note"><AiIcon name="info" /><span>{{ entry.notice }}</span></p>
      </div>

      <div v-if="entry.result.checklist.length" class="ai-card">
        <h2 class="ai-card__title">보관 · 선별 · 포장 체크리스트</h2>
        <section v-for="group in groupChecklist(entry.result.checklist)" :key="group.id" class="ai-checklist">
          <h3>{{ group.label }}</h3>
          <ul>
            <li v-for="(text, i) in group.items" :key="i"><AiIcon name="check" /><span>{{ text }}</span></li>
          </ul>
        </section>
      </div>

      <div v-if="entry.result.marketNote" class="ai-card ai-card--answer">
        <h2 class="ai-card__title">지금 시세 흐름에서 확인할 점</h2>
        <p class="ai-card__text">{{ entry.result.marketNote.text }}</p>
        <AiEvidence :evidence="entry.result.marketNote.evidence" :links="entry.result.marketNote.links" />
      </div>
      <RouterLink v-else-if="!entry.result.priceSupported" to="/prices" class="ai-button ai-button--outline">
        <AiIcon name="chart" />소매가격 화면 보기
      </RouterLink>
    </template>

    <div v-else-if="entry.status === 'not-crop'" class="ai-card ai-card--accent">
      <p class="ai-badge ai-badge--accent"><AiIcon name="camera" />작물을 찾지 못함</p>
      <p class="ai-card__text">{{ entry.notice }}</p>
      <button type="button" class="ai-button ai-button--accent" :disabled="busy || photoBlocked" @click="emit('repick')">
        <AiIcon name="camera" />사진 다시 올리기
      </button>
    </div>

    <p v-else-if="entry.status === 'cancelled'" class="ai-cancelled">사진 확인을 취소했어요.</p>

    <AiStateCard v-if="entry.failure && (entry.status === 'error' || entry.status === 'candidates')" :state="entry.failure">
      <RouterLink v-if="entry.failure === 'quota' || entry.failure === 'unavailable'" to="/prices" class="ai-button ai-button--outline">
        소매가격 화면으로 이동
      </RouterLink>
      <button
        v-else-if="entry.failure === 'timeout' && entry.status === 'error'"
        type="button"
        class="ai-button ai-button--accent"
        :disabled="busy || photoBlocked"
        @click="emit('retry')"
      >
        같은 사진 다시 보내기
      </button>
      <button
        v-else-if="entry.failure === 'photo-file' || entry.failure === 'photo-retake' || entry.failure === 'input'"
        v-show="entry.status === 'error'"
        type="button"
        class="ai-button ai-button--accent"
        :disabled="busy || photoBlocked"
        @click="emit('repick')"
      >
        <AiIcon name="camera" />사진 다시 올리기
      </button>
      <AiPlusOffer v-if="entry.failure === 'quota'" :text="plusOffer" />
    </AiStateCard>
  </div>
</template>
