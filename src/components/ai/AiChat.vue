<script setup>
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import { loginLocation } from '@/auth/routeGuard'
import { env } from '@/config/env'
import { CHAT_LIMITS, PHOTO_ACCEPT, exampleQuestions, usageBlock } from '@/features/ai/aiContract'
import { launcher } from '@/features/ai/aiLauncher'
import { aiChat } from '@/features/ai/appAiChat'
import { MANAGE_PATH, PLUS_PATH, aiLoginMessage, aiPlusOffer } from '@/features/subscription/subscriptionContract'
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
import { vSegSlider } from '@/features/ui/segmentSlider'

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
// 시안의 두 칸(시세 질문·사진 코칭): 대화는 한 목록이고 보고 있는 칸의 것만 보인다. 새 카드가 생기면 그 칸으로 옮긴다.
const MODES = [
  { id: 'chat', label: '시세 질문' },
  { id: 'photo', label: '사진 코칭' },
]
const modeOf = (entry) => (entry?.type === 'chat' ? 'chat' : 'photo')
const mode = ref(state.entries.length ? modeOf(state.entries.at(-1)) : 'chat')
watch(
  () => state.entries.at(-1)?.id,
  (id, before) => {
    if (id !== undefined && (before === undefined || id > before)) mode.value = modeOf(state.entries.at(-1))
  },
)
const shownEntries = computed(() => state.entries.filter((e) => modeOf(e) === mode.value).length)

// 보고 있는 칸의 남은 횟수 (등급마다 다른 하루 한도는 /ai/usage의 값)
const usageLine = computed(() => {
  const [name, p] = mode.value === 'chat' ? ['질문', chatUsage.value] : ['사진', photoUsage.value]
  if (p) return p.available ? `오늘 남은 ${name} ${p.remaining}/${p.dailyLimit}회` : `지금은 ${name} 기능을 쓸 수 없어요`
  return state.usage.status === 'error' ? '남은 횟수를 확인하지 못했어요' : '남은 횟수를 확인하는 중이에요'
})
const examples = computed(() => exampleQuestions(launcher.context))
// 시안의 머리는 "예시 질문"이다. 어느 지역·품목 기준인지는 질문 글에 보이므로 머리에는 읽히는 글로만 둔다.
const exampleContext = computed(() =>
  launcher.context ? `${launcher.context.regionName} · ${launcher.context.itemName} 기준 ` : '',
)

const disclaimer = computed(() =>
  mode.value === 'chat' ? 'AI 답변은 참고용이에요. 언제 팔지 권하지 않아요.' : '품질을 판정하거나 언제 팔지 권하지 않아요.',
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

// SCRUM-130: 스위치(VITE_SUBSCRIPTION)가 꺼져 있으면 저장소를 만들지 않아 요청도 문구 변화도 없다.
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
        <component :is="variant === 'page' ? 'h1' : 'h2'" :id="ids.title" class="ai-head__title" tabindex="-1">AI 농사 도우미</component>
        <button v-if="variant === 'panel'" type="button" class="ai-head__button ai-head__close" @click="emit('close')">
          <AiIcon name="close" /><span class="visually-hidden">닫기</span>
        </button>
      </header>
      <div v-if="signedIn" class="ai-modes">
        <div v-seg-slider class="seg" role="group" aria-label="도우미 기능">
          <button
            v-for="m in MODES"
            :key="m.id"
            type="button"
            class="seg__item"
            :class="{ 'is-active': mode === m.id }"
            :aria-pressed="mode === m.id ? 'true' : 'false'"
            @click="mode = m.id"
          >
            {{ m.label }}
          </button>
        </div>
      </div>
    </div>

    <p v-if="pastDue" class="ai-note ai-pastdue" role="status" data-testid="ai-past-due">
      <AiIcon name="warning" />
      <span>Agrimate 플러스 결제에 실패했어요. <RouterLink :to="MANAGE_PATH">구독 관리</RouterLink></span>
    </p>

    <p class="visually-hidden" role="status" aria-live="polite" data-testid="ai-live">{{ state.announcement }}</p>

    <div class="ai-body">
      <SkeletonBlock v-if="auth.status === 'initializing'" variant="comments" label="로그인 상태를 확인하는 중입니다…" :count="2" />
      <LoginUnconfirmedState v-else-if="auth.loginUnconfirmed" />
      <AiStateCard v-else-if="!signedIn" state="login" :message="loginMessage">
        <RouterLink :to="loginLocation(route.fullPath)" class="ai-button ai-button--primary">로그인 하러 가기</RouterLink>
        <!-- SCRUM-153: 요금제는 가입 전에도 볼 수 있다. 스위치가 꺼져 있으면(subscription === null) 보이지 않는다. -->
        <RouterLink v-if="subscription" :to="PLUS_PATH" class="ai-button ai-button--outline" data-testid="ai-plus-preview">Agrimate 플러스 보기</RouterLink>
      </AiStateCard>

      <template v-else>
        <p class="ai-usage" data-testid="ai-usage">{{ usageLine }}</p>

        <div v-if="!shownEntries && mode === 'chat'" class="ai-card ai-intro">
          <h2 class="ai-card__title">무엇을 도와드릴까요?</h2>
          <p class="ai-card__text">우리 지역 농산물 소매가 변화를 쉬운 말로 설명해 드려요.</p>
        </div>
        <div v-else-if="!shownEntries" class="ai-card ai-intro">
          <h2 class="ai-card__title">사진으로 출하 준비 코칭 받기</h2>
          <p class="ai-card__text">작물 사진을 올리면 보관·선별·포장 점검표를 알려 드려요. (품질 판정 제외)</p>
        </div>

        <ol v-if="state.entries.length" v-show="shownEntries" ref="list" class="ai-list" aria-label="대화">
          <li v-for="entry in state.entries" v-show="modeOf(entry) === mode" :key="entry.id" class="ai-entry" tabindex="-1">
            <template v-if="entry.type === 'chat'">
              <p class="ai-mine__label visually-hidden">내 질문</p>
              <p class="ai-mine">{{ entry.question }}</p>
              <AiWaiting v-if="entry.status === 'loading'" @cancel="aiChat.cancel()" />
              <article v-else-if="entry.status === 'done'" class="ai-card ai-card--answer" data-testid="ai-answer">
                <p class="ai-by"><strong>Agrimate AI</strong><span class="ai-badge ai-badge--accent">참고용</span></p>
                <p class="ai-answer">{{ entry.result.answer }}</p>
                <AiEvidence :evidence="entry.result.evidence" :links="entry.result.links" />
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

        <!-- 예시 질문은 답 아래에도 남는다(시안). 기다리는 동안에는 자리를 둔 채 누를 수 없다. -->
        <div v-if="mode === 'chat'" class="ai-examples">
          <p class="ai-examples__title"><span v-if="exampleContext" class="visually-hidden">{{ exampleContext }}</span>예시 질문</p>
          <button
            v-for="example in examples"
            :key="example"
            type="button"
            class="ai-example"
            :disabled="state.busy || chatBlock !== null"
            @click="send(example)"
          >
            {{ example }}
          </button>
        </div>
        <p v-if="variant === 'page'" class="ai-disclaimer">{{ disclaimer }}</p>
      </template>
    </div>

    <form v-if="signedIn" class="ai-composer" @submit.prevent="send(question)">
      <p v-if="variant === 'panel'" class="ai-disclaimer">{{ disclaimer }}</p>
      <input ref="fileInput" type="file" class="visually-hidden" :accept="PHOTO_ACCEPT" tabindex="-1" aria-hidden="true" @change="onFile" />
      <div v-if="mode === 'chat'" class="ai-composer__row">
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
        <button type="submit" class="ai-composer__send" :disabled="state.busy || chatBlock !== null || !question.trim()">
          <AiIcon name="send" /><span class="visually-hidden">전송</span>
        </button>
      </div>
      <button v-else type="button" class="ai-button ai-button--primary ai-composer__photo" :disabled="photoDisabled" @click="pickPhoto">
        <AiIcon name="camera" />작물 사진 올리기
      </button>
    </form>
  </section>
</template>
