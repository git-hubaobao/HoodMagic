import { FileText, Image as ImageIcon, Music2, Video, WandSparkles, type LucideIcon } from 'lucide-react'
import { type JSX, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { WorkflowSourceHandle, WorkflowTargetHandle } from '@hoodmagic/video-core'
import { CanvasAssistantSelectionContext } from '../../features/canvas/hooks/canvasAssistantSelection'

import { getCopy } from '../../i18n'
import type { CanvasPoint, CanvasPortCreationKind } from '../../workflow/canvasCommandModel'

export type CanvasPortNodeKind = CanvasPortCreationKind

export type CanvasPortCreateMenuState = Readonly<{
  originNodeId: string
  handleId?: string
  assistantAttachmentAvailable?: boolean
  handleType: 'source' | 'target'
  clientPoint: CanvasPoint
  flowPoint: CanvasPoint
}>

export type CanvasPortCreateMenuProps = Readonly<{
  language: 'zh' | 'en'
  disabledReasons?: Partial<Record<CanvasPortNodeKind,string>>
  options: readonly CanvasPortNodeKind[]
  stageElement?: HTMLElement | null
  state: CanvasPortCreateMenuState
  onClose: () => void
  onSelect: (kind: CanvasPortNodeKind) => void
}>

const ICONS: Readonly<Record<CanvasPortNodeKind, LucideIcon>> = {
  text: FileText,
  image: ImageIcon,
  video: Video,
  audio: Music2,
  image_editor: WandSparkles,
  video_editor: WandSparkles,
  video_extender: Video,
}

const MENU_MARGIN = 12
const MENU_OFFSET = 10
const MENU_VERTICAL_OFFSET = -28

export type CanvasPortCreateMenuBounds = Readonly<{
  left: number
  top: number
  width: number
  height: number
}>

type CanvasPortCreateMenuMeasureTarget = Readonly<{
  getBoundingClientRect: () => CanvasPortCreateMenuBounds
}>

type CanvasPortCreateMenuSizeObserver = Readonly<{
  observe: (target: unknown) => void
  disconnect: () => void
}>

const createCanvasPortCreateMenuSizeObserver = (onResize: () => void): CanvasPortCreateMenuSizeObserver => {
  if (typeof ResizeObserver === 'undefined') {
    return { observe: () => undefined, disconnect: () => undefined }
  }
  const observer = new ResizeObserver(onResize)
  return {
    observe: (target) => observer.observe(target as Element),
    disconnect: () => observer.disconnect(),
  }
}

export const resolveCanvasPortCreateMenuPosition = (
  clientPoint: CanvasPoint,
  stage: CanvasPortCreateMenuBounds,
  menu: Readonly<{ width: number; height: number }>,
): CanvasPoint => {
  const preferred = {
    x: clientPoint.x - stage.left + MENU_OFFSET,
    y: clientPoint.y - stage.top + MENU_VERTICAL_OFFSET,
  }
  return {
    x: Math.max(MENU_MARGIN, Math.min(preferred.x, Math.max(MENU_MARGIN, stage.width - menu.width - MENU_MARGIN))),
    y: Math.max(MENU_MARGIN, Math.min(preferred.y, Math.max(MENU_MARGIN, stage.height - menu.height - MENU_MARGIN))),
  }
}

export const observeCanvasPortCreateMenuLayout = (
  stage: CanvasPortCreateMenuMeasureTarget | null,
  menu: CanvasPortCreateMenuMeasureTarget,
  clientPoint: CanvasPoint,
  onPosition: (position: CanvasPoint) => void,
  createObserver: (onResize: () => void) => CanvasPortCreateMenuSizeObserver = createCanvasPortCreateMenuSizeObserver,
): (() => void) => {
  const measure = (): void => {
    const stageBounds = stage?.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      width: typeof window === 'undefined' ? 0 : window.innerWidth,
      height: typeof window === 'undefined' ? 0 : window.innerHeight,
    }
    const menuBounds = menu.getBoundingClientRect()
    onPosition(resolveCanvasPortCreateMenuPosition(clientPoint, stageBounds, menuBounds))
  }

  measure()
  const observer = createObserver(measure)
  if (stage) observer.observe(stage)
  observer.observe(menu)
  const resizeTarget = typeof window === 'undefined' ? undefined : window
  resizeTarget?.addEventListener('resize', measure)
  return () => {
    observer.disconnect()
    resizeTarget?.removeEventListener('resize', measure)
  }
}

export const CanvasPortCreateMenu = ({
  language,
  options,
  disabledReasons,
  stageElement,
  state,
  onClose,
  onSelect,
}: CanvasPortCreateMenuProps): JSX.Element => {
  const rootRef = useRef<HTMLDivElement>(null)
  const attachSelection = useContext(CanvasAssistantSelectionContext)
  const [attaching, setAttaching] = useState(false)
  const menuVisit = useRef({ state })
  const pendingAttachment = useRef<object | undefined>(undefined)
  useLayoutEffect(() => {
    if (menuVisit.current.state === state) return
    menuVisit.current = { state }
    pendingAttachment.current = undefined
    setAttaching(false)
  }, [state])
  const [position, setPosition] = useState<CanvasPoint>({
    x: MENU_MARGIN,
    y: MENU_MARGIN,
  })
  const t = getCopy(language).canvas

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    return observeCanvasPortCreateMenuLayout(stageElement ?? null, root, state.clientPoint, setPosition)
  }, [stageElement, state.clientPoint.x, state.clientPoint.y, options.length])

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) onClose()
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); stageElement?.focus({ preventScroll: true }) }
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [onClose])

  const title = state.handleType === 'target' ? t.portCreateAddContext : t.portCreateGenerateFromNode

  return (
    <div
      aria-label={title}
      className="canvas-port-create-menu popover-surface action-menu-popover"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        const buttons = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
        buttons[next]?.focus()
      }}
      ref={rootRef}
      role="menu"
      style={{ left: position.x, top: position.y }}
    >
      <div className="canvas-port-create-options">
        {attachSelection && state.assistantAttachmentAvailable && state.handleId && <button
          className="action-menu-item"
          disabled={attaching}
          role="menuitem"
          type="button"
          onClick={() => {
            const root = rootRef.current
            const handle = state.handleId
            const visit = menuVisit.current
            if (!root || !handle || visit.state !== state || pendingAttachment.current) return
            const ownsMenu = () => menuVisit.current === visit && rootRef.current === root && root.isConnected
            pendingAttachment.current = visit
            setAttaching(true)
            void attachSelection({
              nodeId: state.originNodeId,
              target: state.handleType === 'source'
                ? { type: 'port', direction: 'source', handle: handle as WorkflowSourceHandle }
                : { type: 'port', direction: 'target', handle: handle as WorkflowTargetHandle },
              canContinue: ownsMenu,
            }).then(attached => {
              if (attached && ownsMenu()) onClose()
            }).catch(() => undefined).finally(() => {
              if (pendingAttachment.current === visit) pendingAttachment.current = undefined
              if (ownsMenu()) setAttaching(false)
            })
          }}
        >{language === 'zh' ? '附加此端口' : 'Attach this port'}</button>}
        {options.map((kind, index) => {
          const copy = t.portCreateOptions[kind]
          const Icon = ICONS[kind]
          return (
            <button className="action-menu-item" disabled={Boolean(disabledReasons?.[kind])} title={disabledReasons?.[kind]} autoFocus={index === 0} key={kind} onClick={() => onSelect(kind)} role="menuitem" type="button">
              <span className="canvas-port-create-icon">
                <Icon aria-hidden="true" size={17} />
              </span>
              <span className="canvas-port-create-copy">
                <strong>{copy.label}</strong>
                <small>{disabledReasons?.[kind] ?? copy.description}</small>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
