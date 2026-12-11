import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { ActionMenu, type ActionMenuItem } from '../ActionMenu'

type DataAttributes = { [key: `data-${string}`]: string | boolean | undefined }

/** Shared task-tree row: the label and its actions belong to one state surface. */
export function WorkspaceItemRow({
  title,
  description,
  icon,
  selected = false,
  onSelect,
  menu,
  className = '',
  rowProps,
  buttonProps,
}: Readonly<{
  title: string
  description: string
  icon: ReactNode
  selected?: boolean
  onSelect: () => void
  menu?: Readonly<{ label: string; items: readonly ActionMenuItem[]; disabled?: boolean }> | undefined
  className?: string
  rowProps?: (HTMLAttributes<HTMLDivElement> & DataAttributes) | undefined
  buttonProps?: (ButtonHTMLAttributes<HTMLButtonElement> & DataAttributes) | undefined
}>) {
  return (
    <div {...rowProps} className={`workspace-item-row ${className}`.trim()} data-selected={selected ? 'true' : 'false'}>
      <button
        {...(selected ? { 'aria-current': 'page' as const } : {})}
        className="workspace-item-select"
        aria-label={title}
        aria-description={description}
        title={`${title} · ${description}`}
        onClick={onSelect}
        type="button"
        {...buttonProps}
      >
        {icon}
        <span className="workspace-item-copy">
          <strong className="workspace-item-title">{title}</strong>
        </span>
      </button>
      {menu ? (
        <ActionMenu
          iconOnly
          className="workspace-actions workspace-item-actions"
          label={menu.label}
          items={menu.items}
          disabled={menu.disabled ?? false}
        />
      ) : (
        <span className="workspace-item-action-slot" aria-hidden="true" />
      )}
    </div>
  )
}
