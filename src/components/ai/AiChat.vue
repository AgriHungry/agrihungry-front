<script setup>
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import { loginLocation } from '@/auth/routeGuard'
import { env } from '@/config/env'
import { CHAT_LIMITS, PHOTO_ACCEPT, exampleQuestions, usageBlock } from '@/features/ai/aiContract'
import { launcher } from '@/features/ai/aiLauncher'
import { aiChat } from '@/features/ai/appAiChat'
import { MANAGE_PATH, aiLoginMessage, aiPlusOffer } from '@/features/subscription/subscriptionContract'
import { useAuthStore } from '@/stores/auth'
import { useSubscriptionStore } from '@/stores/subscription'
import { isFocusLost } from '@/utils/focus'
import AiEvidence from './AiEvidence.vue'
import AiIcon from './AiIcon.vue'
import AiPhotoEntry from './AiPhotoEntry.vue'
import AiPlusOffer from './AiPlusOffer.vue'
import AiStateCard from './AiStateCard.vue'
import AiWaiting from './AiWaiting.vue'
import '@/styles/ai.css'

/** AI 농사 도우미 화면 (시안 AI-M2~M8). variant 'page'는 /ai 화면, 'panel'은 PC 오른쪽 패널. */
const props = defineProps({ variant: { type: String, default: 'page' } })
const emit = defineEmits(['close'])

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { state } = aiChat
const ids = { title: useId(), question: useId() }

const signedIn = computed(() => auth.status === 'authenticated')
const chatUsage = computed(() => state.usage.data?.chat ?? null)
const photoUsage = computed(() => state.usage.data?.photo ?? null)
const chatBlock = computed(() => usageBlock(chatUsage.value))
const photoBlock = computed(() => usageBlock(photoUsage.value))
// 용도 단위의 제한 카드. 둘 다 같은 이유면 한 번만 보인다.
const blocks = computed(() => {
  const list = []
  for (const [reason, label] of [
    [chatBlock.value, '시세 질문'],
    [photoBlock.value, '사진 코칭'],
  ]) {
    // 마지막 카드가 이미 같은 안내를 보이면 되풀이하지 않는다. 어느 쪽이 남았는지는 위 횟수 줄이 말한다.
    if (!reason || reason === state.entries.at(-1)?.failure) continue
    const same = list.find((b) => b.reason === reason)
    if (same) same.label = '시세 질문·사진 코칭'
    else list.push({ reason, label })
  }
  return list
})
const usageLine = computed(() => {
  const part = (name, p) => (p ? `${name} ${p.available ? `${p.remaining}/${p.dailyLimit}회` : '사용 불가'}` : null)
  const parts = [part('질문', chatUsage.value), part('사진', photoUsage.value)].filter(Boolean)
  if (parts.length) return `오늘 남음: ${parts.join(' · ')}`
  return state.usage.status === 'error' ? '남은 횟수를 확인하지 못했어요' : '남은 횟수를 확인하는 중이에요'
})

const title = computed(() => (state.entries.at(-1)?.type === 'photo' ? '출하 준비 코칭' : 'AI 농사 도우미'))
const examples = computed(() => exampleQuestions(launcher.context))
const exampleTitle = computed(() =>
  launcher.context ? `${launcher.context.regionName} · ${launcher.context.itemName} 기준 예시 질문` : '예시 질문',
)

const question = ref('')
function send(text) {
  if (aiChat.ask(text)) question.value = ''
}

const fileInput = ref(null)
const photoDisabled = computed(() => state.busy || photoBlock.value !== null)
function pickPhoto() {
  fileInput.value?.click()
}
function onFile(event) {
  const [file] = event.target.files ?? []
  event.target.value = '' // 같은 파일을 다시 골라도 change가 난다
  if (file) aiChat.uploadPhoto(file, { regionCode: launcher.regionCode })
}

// EXP-subscription: 스위치(VITE_SUBSCRIPTION)가 꺼져 있으면 저장소를 만들지 않아 요청도 문구 변화도 없다.
const subscription = env.subscription ? useSubscriptionStore() : null
const loginMessage = computed(() => (subscription ? aiLoginMessage(subscription.plan) : null))
const plusOffer = computed(() => (subscription && signedIn.value ? aiPlusOffer(subscription.plan, subscription.mine) : null))
const pastDue = computed(() => signedIn.value && subscription?.mine?.status === 'PAST_DUE')
function loadSubscription() {
  if (!subscription) return
  subscription.ensurePlan()
  if (signedIn.value) subscription.loadMine()
}
onMounted(loadSubscription)
watch(signedIn, loadSubscription)

// 남은 횟수는 화면에 들어올 때와 각 요청 뒤(controller) 다시 읽는다.
onMounted(() => signedIn.value && aiChat.refreshUsage())
watch(signedIn, (value) => value && aiChat.refreshUsage())

// 새 카드가 생기거나 결과가 오면 그 카드의 처음이 보이게 하고, 누른 버튼이 사라져 초점을 잃었으면 카드로 옮긴다.
const list = ref(null)
watch(
  () => state.entries.map((e) => `${e.id}:${e.status ?? ''}`).join('|'),
  async (now, before) => {
    if (!now || now === before) return
    await nextTick()
    const last = list.value?.lastElementChild
    if (!last) return
    last.scrollIntoView?.({ block: 'start' })
    if (before && isFocusLost()) last.focus({ preventScroll: true })
  },
)
onMounted(() => list.value?.lastElementChild?.scrollIntoView?.({ block: 'start' }))

// 앱 안에서 들어온 이력이 없으면(주소 직접 입력) 홈으로 간다.
const goBack = () => (window.history.state?.back ? router.back() : router.push('/'))
</script>

<template>
  <section class="ai-chat" :class="`ai-chat--${variant}`" :aria-labelledby="ids.title">
    <div class="ai-top">
      <header class="ai-head">
        <button v-if="variant === 'page'" type="button" class="ai-head__button" aria-label="뒤로" @click="goBack">
          <AiIcon name="back" />
        </button>
        <span v-else class="ai-head__mark"><AiIcon name="sprout" /></span>
        <div class="ai-head__text">
          <component :is="variant === 'page' ? 'h1' : 'h2'" :id="ids.title" class="ai-head__title" tabindex="-1">{{ title }}</component>
          <p>agrimate · 회원 전용</p>
        </div>
        <span class="ai-badge ai-badge--accent">참고용</span>
        <button v-if="variant === 'panel'" type="button" class="ai-head__button ai-head__close" @click="emit('close')">
          <AiIcon name="close" />닫기
        </button>
      </header>
      <p v-if="signedIn" class="ai-usage" data-testid="ai-usage"><AiIcon name="sprout" />{{ usageLine }}</p>
    </div>

    <p v-if="pastDue" class="ai-note ai-pastdue" role="status" data-testid="ai-past-due">
      <AiIcon name="warning" />
      <span>agrimate 플러스 결제에 실패했어요. <RouterLink :to="MANAGE_PATH">구독 관리</RouterLink></span>
    </p>

    <p class="visually-hidden" role="status" aria-live="polite" data-testid="ai-live">{{ state.announcement }}</p>

    <div class="ai-body">
      <LoadingState v-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
      <LoginUnconfirmedState v-else-if="auth.loginUnconfirmed" />
      <AiStateCard v-else-if="!signedIn" state="login" :message="loginMessage">
        <RouterLink :to="loginLocation(route.fullPath)" class="ai-button ai-button--primary">로그인 하러 가기</RouterLink>
      </AiStateCard>

      <template v-else>
        <template v-if="!state.entries.length">
          <div class="ai-card">
            <h2 class="ai-card__title"><AiIcon name="sprout" />무엇을 도와드릴까요?</h2>
            <p class="ai-card__text">
              우리 지역 농산물 소매가 변화를 쉬운 말로 설명해 드리고, 작물 사진을 올리면 출하 전 점검할 점을 알려 드려요.
            </p>
          </div>
          <div class="ai-examples">
            <p class="ai-examples__title">{{ exampleTitle }}</p>
            <button
              v-for="example in examples"
              :key="example"
              type="button"
              class="ai-example"
              :disabled="state.busy || chatBlock !== null"
              @click="send(example)"
            >
              <AiIcon name="chat" /><span>{{ example }}</span><AiIcon name="next" />
            </button>
          </div>
          <div class="ai-card ai-card--cream">
            <h2 class="ai-card__label ai-card__label--accent">사진으로 출하 준비 코칭 받기</h2>
            <button type="button" class="ai-button ai-button--accent" :disabled="photoDisabled" @click="pickPhoto">
              <AiIcon name="camera" />작물 사진 올리기
            </button>
            <p class="ai-card__sub">보관·선별·포장 점검표 안내 (품질 판정 제외)</p>
          </div>
          <p class="ai-note ai-note--sand">
            <AiIcon name="info" /><span>AI 답변은 참고용이에요. 시세 예측이나 언제 팔지 권유는 하지 않아요.</span>
          </p>
        </template>

        <ol v-else ref="list" class="ai-list" aria-label="대화">
          <li v-for="entry in state.entries" :key="entry.id" class="ai-entry" tabindex="-1">
            <template v-if="entry.type === 'chat'">
              <p class="ai-mine__label">내 질문</p>
              <p class="ai-mine">{{ entry.question }}</p>
              <AiWaiting v-if="entry.status === 'loading'" @cancel="aiChat.cancel()" />
              <article v-else-if="entry.status === 'done'" class="ai-card ai-card--answer" data-testid="ai-answer">
                <p class="ai-badge ai-badge--primary"><AiIcon name="sprout" />agrimate AI 답변</p>
                <p class="ai-answer">{{ entry.result.answer }}</p>
                <AiEvidence :evidence="entry.result.evidence" :links="entry.result.links" />
                <p class="ai-card__sub">AI 답변은 참고용이며 언제 팔지 권유하지 않아요.</p>
              </article>
              <p v-else-if="entry.status === 'cancelled'" class="ai-cancelled">질문을 취소했어요.</p>
              <AiStateCard v-else :state="entry.failure">
                <RouterLink
                  v-if="entry.failure === 'quota' || entry.failure === 'unavailable'"
                  to="/prices"
                  class="ai-button ai-button--outline"
                >
                  소매가격 화면으로 이동
                </RouterLink>
                <button
                  v-if="entry.failure === 'timeout' || entry.failure === 'unavailable'"
                  type="button"
                  class="ai-button ai-button--accent"
                  :disabled="state.busy || chatBlock !== null"
                  @click="aiChat.retryQuestion(entry.id)"
                >
                  같은 질문 다시 보내기
                </button>
                <AiPlusOffer v-if="entry.failure === 'quota'" :text="plusOffer" />
              </AiStateCard>
            </template>
            <AiPhotoEntry
              v-else-if="entry.type === 'photo'"
              :entry="entry"
              :busy="state.busy"
              :photo-blocked="photoBlock !== null"
              :plus-offer="plusOffer"
              @confirm="aiChat.confirmCrop(entry.id, $event)"
              @retry="aiChat.retryPhoto(entry.id)"
              @repick="pickPhoto"
              @cancel="aiChat.cancel()"
            />
            <AiStateCard v-else state="photo-file">
              <button type="button" class="ai-button ai-button--accent" :disabled="photoDisabled" @click="pickPhoto">
                <AiIcon name="camera" />다른 사진 다시 고르기
              </button>
            </AiStateCard>
          </li>
        </ol>

        <AiStateCard v-for="block in blocks" :key="block.reason" :state="block.reason">
          <p class="ai-card__sub">해당 기능: {{ block.label }}</p>
          <AiPlusOffer v-if="block.reason === 'quota'" :text="plusOffer" />
          <RouterLink to="/prices" class="ai-button ai-button--outline">소매가격 화면으로 이동</RouterLink>
        </AiStateCard>
      </template>
    </div>

    <form v-if="signedIn" class="ai-composer" @submit.prevent="send(question)">
      <input ref="fileInput" type="file" class="visually-hidden" :accept="PHOTO_ACCEPT" tabindex="-1" aria-hidden="true" @change="onFile" />
      <button type="button" class="ai-composer__camera" aria-label="작물 사진 올리기" :disabled="photoDisabled" @click="pickPhoto">
        <AiIcon name="camera" />
      </button>
      <label :for="ids.question" class="visually-hidden">궁금한 시세</label>
      <input
        :id="ids.question"
        v-model="question"
        class="ai-input"
        type="text"
        autocomplete="off"
        enterkeyhint="send"
        :maxlength="CHAT_LIMITS.user"
        :disabled="chatBlock !== null"
        :placeholder="state.busy ? '답변 뒤에 입력해요' : chatBlock ? '지금은 질문할 수 없어요' : '시세를 물어보세요'"
      />
      <button type="submit" class="ai-composer__send" :disabled="state.busy || chatBlock !== null || !question.trim()">전송</button>
    </form>
  </section>
</template>
