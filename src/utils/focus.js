/**
 * 포커스 소유권 판단 도우미.
 * 비동기 상태 변화(로딩 → 오류 등)가 사용자가 조작 중인 다른 컨트롤의 포커스를 빼앗지 않도록,
 * "지금 포커스를 옮겨도 되는가"를 판단한다.
 */

/** 사용자가 특정 컨트롤을 잡고 있지 않은 상태인지 (body, 사라진 요소, 화면 전환 시 포커스된 main) */
function isFocusUnowned(active) {
  return (
    !active ||
    active === document.body ||
    !active.isConnected ||
    active.id === 'main-content'
  )
}

/**
 * scope 영역이 포커스를 가져가도 되는지.
 * 포커스가 비어 있거나 이미 scope 안(영역 자체 포함)에 있을 때만 true.
 * @param {Element | null | undefined} scope
 */
export function canTakeFocus(scope) {
  const active = document.activeElement
  return isFocusUnowned(active) || Boolean(scope?.contains(active))
}

/**
 * 포커스가 scope 내부의 컨트롤에 있는지 (scope 자체는 제외).
 * @param {Element | null | undefined} scope
 */
export function hasFocusWithin(scope) {
  const active = document.activeElement
  return Boolean(scope && active && active !== scope && scope.contains(active))
}

/** 이전에 포커스된 요소가 사라져 포커스가 비었는지 */
export function isFocusLost() {
  const active = document.activeElement
  return !active || active === document.body || !active.isConnected
}
