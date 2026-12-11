import type { ReactNode } from 'react'
import { ActionMenu } from '../../components/ActionMenu'

export type LibraryMenuAction = Readonly<{ key: string; label: string; icon?: ReactNode; disabled?: boolean; danger?: boolean; run(): void }>
/** Library commands use the application menu and keep their captured resource identity. */
export function LibraryMenu({ label, actions }: Readonly<{ label: string; actions: readonly LibraryMenuAction[] }>) {
  return <ActionMenu iconOnly label={label} className="library-menu-trigger" items={actions.map((action) => ({
    id: action.key, label: action.label, onSelect: action.run, disabled: action.disabled, danger: action.danger,
  }))} />
}
