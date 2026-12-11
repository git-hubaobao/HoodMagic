/** Every portaled child names its parent so pointer and Escape ownership survives DOM separation. */
const isOwnedByParameterPanel = (element: HTMLElement, panel: HTMLElement): boolean => {
  const visited = new Set<string>()
  let ownerId = element.dataset.parameterPanelOwner
  while (ownerId && !visited.has(ownerId)) {
    if (ownerId === panel.id) return true
    visited.add(ownerId)
    ownerId = panel.ownerDocument.getElementById(ownerId)?.dataset.parameterPanelOwner
  }
  return false
}

/** Only a connected, explicitly owned modal can retain a popup whose anchor is background-inert. */
export const hasOwnedParameterModal = (panel: HTMLElement | null): boolean =>
  Boolean(panel?.id && [...panel.ownerDocument.querySelectorAll<HTMLElement>('[aria-modal="true"][data-parameter-panel-owner]')]
    .some(modal => modal.isConnected && isOwnedByParameterPanel(modal, panel)))

export const ownsParameterEvent = (event: Event, panel: HTMLElement | null): boolean => {
  if (!panel) return false
  if (event.composedPath().includes(panel)) return true
  const owner = event
    .composedPath()
    .find((entry) => entry instanceof HTMLElement && entry.dataset.parameterPanelOwner) as HTMLElement | undefined
  return Boolean(owner && isOwnedByParameterPanel(owner, panel))
}

export const consumeParameterEscape = (event: KeyboardEvent, panel: HTMLElement | null): boolean => {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || !panel) return false
  const layers = [...panel.ownerDocument.querySelectorAll<HTMLElement>('[data-composer-popup="true"]')]
  const leaves = layers.filter((layer) => !layers.some((child) => child.dataset.parameterPanelOwner === layer.id))
  if (leaves.at(-1) !== panel) return false
  event.preventDefault()
  event.stopImmediatePropagation()
  return true
}
