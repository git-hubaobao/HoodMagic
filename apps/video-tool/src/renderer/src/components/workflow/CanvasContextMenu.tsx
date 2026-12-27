import { type JSX, type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getCopy } from '../../i18n'
import { WandSparkles } from 'lucide-react'
import { useLegacyChatResultConversion } from '../../features/canvasTransfer/useLegacyChatResultConversion'
import {
  type CanvasCommand,
  type CanvasMenuState,
  clampMenuPosition,
  nextMenuIndex,
} from '../../workflow/canvasCommandModel'

export type CanvasContextMenuProps = Readonly<{
  language: 'zh' | 'en'
  mutationsDisabled: boolean
  state: CanvasMenuState
  stageElement?: HTMLElement | null | undefined
  stageRect?: CanvasStageBounds | undefined
  isCommandDisabled?: ((command: CanvasCommand) => boolean) | undefined
  onCommand: (command: CanvasCommand) => void
  onClose: (options: Readonly<{ restoreFocus: boolean }>) => void
}>

import { canvasMenuItems } from './canvasContextMenuItems'
import { usePluginNodeMenu } from '../../features/canvas/plugins/CanvasPluginSurface'
import {
  CANVAS_MENU_RUNTIME,
  type CanvasStageBounds,
  DEFAULT_STAGE_RECT,
  stageBounds,
} from './canvasContextMenuRuntime'

export type { CanvasStageBounds } from './canvasContextMenuRuntime'
export {
  CANVAS_MENU_RUNTIME,
  focusCanvasMenuAvailability,
  observeCanvasStageBounds,
} from './canvasContextMenuRuntime'

export const CanvasContextMenu = ({
  language,
  mutationsDisabled,
  state,
  stageElement,
  stageRect = DEFAULT_STAGE_RECT,
  isCommandDisabled,
  onCommand,
  onClose,
}: CanvasContextMenuProps): JSX.Element => {
  const rootRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const commandItems = useMemo(() => canvasMenuItems(state, language), [language, state])
  const legacy = useLegacyChatResultConversion(
    state.target.kind === 'node' && (state.target.nodeType === 'image_result' || state.target.nodeType === 'imported_result') ? state.target.id : undefined,
    mutationsDisabled,
  )
  const pluginItems = usePluginNodeMenu(state.flowPoint, mutationsDisabled)
  const items = [
    ...(legacy.menuItem ? [{ key: legacy.menuItem.id, label: legacy.menuItem.label, icon: WandSparkles,
      disabled: Boolean(legacy.menuItem.disabled), danger: false, select: legacy.menuItem.onSelect }] : []),
    ...commandItems.map((item) => ({
      ...item, key: `${item.command.type}-${'mediaType' in item.command ? item.command.mediaType : ''}`,
      disabled: Boolean((mutationsDisabled && item.mutates) || isCommandDisabled?.(item.command)),
      select: () => onCommand(item.command),
    })),
    ...(state.target.kind === 'pane' ? pluginItems : []),
  ]
  const enabled = items.map((item) => !item.disabled)
  const [size, setSize] = useState({
    width: 220,
    height: items.length * 40 + 12,
  })
  const [liveStageRect, setLiveStageRect] = useState<CanvasStageBounds>(() =>
    stageElement ? stageBounds(stageElement) : stageRect,
  )
  const position = clampMenuPosition(
    {
      x: state.clientPoint.x - liveStageRect.left,
      y: state.clientPoint.y - liveStageRect.top,
    },
    liveStageRect,
    size,
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: Main provenance can add/remove a command asynchronously, changing the measured menu height.
  useEffect(() => {
    const bounds = rootRef.current?.getBoundingClientRect()
    if (bounds && (bounds.width !== size.width || bounds.height !== size.height)) {
      setSize({ width: bounds.width, height: bounds.height })
    }
  }, [size.height, size.width, items.length])

  useLayoutEffect(() => {
    if (!stageElement) {
      setLiveStageRect(stageRect)
      return
    }
    return CANVAS_MENU_RUNTIME.observeStageBounds(stageElement, setLiveStageRect)
  }, [stageElement, stageRect])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (root) {
      CANVAS_MENU_RUNTIME.focusAvailability(enabled, itemRefs.current, root)
    }
  }, [enabled])

  useEffect(() => {
    const handleOutsidePointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        onClose({ restoreFocus: false })
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer, true)
  }, [onClose])

  const activate = (index: number): void => {
    const item = items[index]
    if (!item || !enabled[index]) {
      return
    }
    item.select()
    onClose({ restoreFocus: false })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      onClose({ restoreFocus: true })
      return
    }
    const navigationKey =
      event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End'
        ? event.key
        : undefined
    const activeIndex = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement | null)
    if (navigationKey) {
      event.preventDefault()
      const origin = activeIndex >= 0 ? activeIndex : navigationKey === 'ArrowUp' ? 0 : enabled.length - 1
      const next = nextMenuIndex(origin, navigationKey, enabled)
      itemRefs.current[next]?.focus({ preventScroll: true })
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activate(activeIndex)
    }
  }

  return (
    <div
      aria-label={getCopy(language).contextMenu.label}
      className="canvas-context-menu nokey popover-surface action-menu-popover"
      data-target-kind={state.target.kind}
      data-target-id={state.target.kind === 'pane' ? undefined : state.target.id}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={handleKeyDown}
      ref={rootRef}
      role="menu"
      style={{ left: position.x, top: position.y, maxHeight: Math.max(1, liveStageRect.height - 16), overflowY:'auto' }}
      tabIndex={-1}
    >
      {items.map((item, index) => {
        const Icon = item.icon
        const disabled = !enabled[index]
        return (
          <button
            aria-disabled={disabled}
            className="action-menu-item"
            data-danger={item.danger || undefined}
            disabled={disabled}
            key={item.key}
            onClick={() => activate(index)}
            ref={(element) => {
              itemRefs.current[index] = element
            }}
            role="menuitem"
            tabIndex={-1}
            type="button"
          >
            <Icon aria-hidden="true" size={15} />
            <span>{item.label}</span>
          </button>
        )
      })}
    </div>
  )
}
