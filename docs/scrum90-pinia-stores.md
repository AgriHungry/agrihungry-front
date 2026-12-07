# Pinia 저장소 구조 (SCRUM-90 2/2)

`pinia` 4.1.0(고정). 로그인 상태·내 정보·알림·가격 기준 데이터를 `src/stores/`의 저장소로 둔다. 영속화 플러그인은 없다(HTTP 클라이언트 Axios는 SCRUM-95, README).

## 저장소별 책임

| 저장소 | 파일 | 담는 것 | 동작 |
| --- | --- | --- | --- |
| `useAuthStore` | `stores/auth.js` | `status`·`busy`·`notice`와 파생 값(`isAuthenticated`·`isInitializing`·`isAnonymous`·`isBusy`·`loginUnconfirmed`·`hasAccountSession`) | `login`·`logout`·`refresh`·`changePassword`·`dismissNotice`·`clearLocalSession`·`isExternalLoginPending`·`currentState` (모두 세션 모듈에 위임) |
| `useUserStore` | `stores/user.js` | 내 정보 M-1(`profile`)과 `status`·`error`·`refreshError` | `ensureLoaded`(없으면 한 번, 진행 중이면 공유)·`load`·`refresh`·`replace`(M-2 응답)·`patch`(이미지 M-3·M-4)·`reset` |
| `useNotificationStore` | `stores/notification.js` | 미읽음 수·목록·읽음 표시 (getter) | `createNotificationStore` 팩토리를 한 번 만들어 노출(`openList`·`markRead`·`markAllRead`…) |
| `usePriceCatalogStore` | `stores/priceCatalog.js` | 지역 목록 I-0, 지역별 품목 목록 I-1 | `getRegions`·`getItems`·`apiFor(source)`·`invalidate` |
| `connectStores` | `stores/connect.js` | 저장소 사이의 연결 (한 곳) | 세션이 끝나거나 다른 계정으로 바뀌면 user를 즉시 비움 |

## 세션 모듈과의 관계: 감싸고 비추기만 한다

`src/auth/session.js`(`createAuthSession`)는 프레임워크와 무관하며 여러 탭·Web Locks·재발급 장벽·비밀번호 변경·탈퇴 규칙과 그 테스트를 가진다. 저장소는 그 로직을 다시 쓰지 않는다.
auth 저장소는 `authSession.subscribe`로 상태를 비추고 동작을 그대로 위임한다. 라우터 가드는 계속 `authSession.getState/subscribe`만 읽는다(컴포넌트 밖이라 pinia를 넘길 곳이 없다).
`appSession.js`는 세션 인스턴스와 `authInterceptors`를 만드는 곳으로 남고, 예전 `useAuthState()`는 없앴다(호출처를 모두 저장소로 옮겼고, 되돌려 부르면 저장소↔appSession 순환 import가 생기기 때문).

## 토큰을 저장소에 두지 않는 이유

Pinia 상태는 개발 도구에 보이고 직렬화된다. access token·refresh 관련 값·비밀번호는 세션 모듈의 클로저 메모리에만 있다. auth 저장소 상태는 `status`·`busy`·`notice`뿐이며 만료 시각(`expiresAt`)도 담지 않는다.
영속화 플러그인은 쓰지 않는다. 탭 간 공유는 세션 모듈의 BroadcastChannel·Web Locks 그대로다. `tests/piniaStores.test.mjs`가 `JSON.stringify(pinia.state.value)`에 토큰 문자열이 없음을 확인한다.

## 정책

- **내 정보**: 로그인만으로 M-1을 부르지 않고 화면이 쓸 때 `ensureLoaded()`. 로그아웃·만료·다른 탭 종료·탈퇴·로그인 요청 시작(`hasAccountSession`이 바뀜) 때 `connectStores`가 `flush: 'sync'`로 즉시 `reset()`: 값을 비우고 진행 중 요청을 취소하며 늦은 응답은 버린다.
- **알림**: 팩토리가 세션을 직접 구독해 스스로 비우므로 연결이 필요 없다. 저장소가 하나라 구독·SSE·폴링 타이머도 하나다.
- **가격 기준 데이터**: 5분(`CATALOG_STALE_MS`) 안이면 재사용, 지나면 다시 받음. 같은 키(소스 종류+시나리오[+지역])의 진행 중 요청은 공유. 실패·빈 목록·잘못된 모양은 저장하지 않아 재시도가 새로 요청. 호출자별 `AbortSignal`: 일부가 중단해도 나머지는 계속, 모두 떠나면 실제 요청 취소. 가격 시계열·예측·최신 개요·관련 글은 조건마다 달라 옮기지 않았다.

## 새 화면에서 쓰는 법

```js
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
const auth = useAuthStore()      // auth.status, auth.isAuthenticated, auth.logout()
const user = useUserStore()      // onMounted(() => user.ensureLoaded()); user.profile, user.status
```

컴포넌트 밖에서는 `useXStore(pinia)`로 pinia를 넘긴다. 저장소 정의 파일은 HMR 경계가 아니다(`acceptHMRUpdate` 없음): 바뀌면 페이지가 다시 로드되어 세션 구독이 쌓이지 않는다. 테스트는 `createPinia()` 뒤 끝에 `disposePinia(pinia)`로 구독·타이머를 정리한다.
