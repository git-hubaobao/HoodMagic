import { GripVertical } from 'lucide-react'
import type { DragEvent, RefObject } from 'react'

export type ProviderOrderDrag = { group: string; id: string } | null
type Props = { id: string; group: string; label: string; ids: readonly string[]; disabled: boolean; language: 'zh' | 'en'; drag: RefObject<ProviderOrderDrag>; move(group: string, source: string, target: string): Promise<void> }
export function providerOrderDrop(event: DragEvent, group: string, id: string, drag: RefObject<ProviderOrderDrag>, move: Props['move'], disabled: boolean) {
  if (disabled || drag.current?.group !== group) return
  event.preventDefault()
  event.stopPropagation()
  const source = drag.current.id
  drag.current = null
  void move(group, source, id)
}
export function providerOrderOver(event: DragEvent, group: string, drag: RefObject<ProviderOrderDrag>, disabled: boolean) {
  if (disabled || drag.current?.group !== group) return
  event.preventDefault()
  event.stopPropagation()
  event.dataTransfer.dropEffect = 'move'
}
export function ProviderOrderHandle({ id, group, label, ids, disabled, language, drag, move }: Props) {
  const zh = language === 'zh'
  return <button className="settings-provider-order-handle" type="button" disabled={disabled}
    aria-label={zh ? `排序 ${label}` : `Reorder ${label}`} title={zh ? '拖动排序，或按上下方向键移动' : 'Drag to reorder, or use Up and Down keys'}
    draggable={!disabled} data-provider-order-handle={id} data-provider-order-group={group}
    onClick={event => event.stopPropagation()}
    onDragStart={event => { event.stopPropagation(); drag.current = { group, id }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-hoodmagic-provider-order', JSON.stringify({ group, id })) }}
    onDragEnd={() => { drag.current = null }}
    onKeyDown={event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      event.preventDefault(); event.stopPropagation()
      const target = ids[ids.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1)]
      if (target) void move(group, id, target)
    }}><GripVertical size={14} aria-hidden="true" /></button>
}
