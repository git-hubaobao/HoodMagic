import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { ActionMenu } from '../../components/ActionMenu'

export type LibraryMenuAction = Readonly<{ key: string; label: string; icon?: ReactNode; disabled?: boolean; danger?: boolean; run(): void }>
function openCardMenu(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
  const button = event.currentTarget.querySelector<HTMLButtonElement>('.library-menu-trigger > button:not(:disabled)')
  if (!button) return
  event.preventDefault()
  event.stopPropagation()
  if (button.getAttribute('aria-expanded') === 'true') return
  button.focus({ preventScroll: true })
  button.click()
}

export const cardMenuEvents = {
  onContextMenu: openCardMenu,
  onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.repeat) return
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openCardMenu(event)
  },
}

/** Library commands use the application menu and keep their captured resource identity. */
export function LibraryMenu({ label, actions }: Readonly<{ label: string; actions: readonly LibraryMenuAction[] }>) {
  return <ActionMenu iconOnly label={label} className="library-menu-trigger" items={actions.map((action) => ({
    id: action.key, label: action.label, onSelect: action.run, disabled: action.disabled, danger: action.danger,
  }))} />
}
