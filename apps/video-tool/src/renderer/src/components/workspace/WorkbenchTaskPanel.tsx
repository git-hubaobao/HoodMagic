import { PanelLeftClose, Plus } from 'lucide-react'
import { type RefObject, useCallback, useEffect, useRef } from 'react'
import { getCopy } from '../../i18n'
import { WORKBENCH_PANEL_MAX_WIDTH, WORKBENCH_PANEL_MIN_WIDTH } from './WorkbenchPanelPreferences'
import { WorkspaceSidebar } from './WorkspaceSidebar'
import type { WorkspaceSidebarProps } from './WorkspaceSidebarContracts'

type WorkbenchTaskPanelProps = WorkspaceSidebarProps &
  Readonly<{
    id: string
    hidden: boolean
    width: number
    newTaskTriggerRef: RefObject<HTMLButtonElement | null>
    onNewTask(): void
    onCollapse(): void
    onResize(width: number, persist?: boolean): void
    onCommitResize(): void
    saveFailed: boolean
    onRetrySave(): void
  }>

export function WorkbenchTaskPanel({
  id,
  hidden,
  width,
  newTaskTriggerRef,
  onNewTask,
  onCollapse,
  onResize,
  onCommitResize,
  saveFailed,
  onRetrySave,
  ...sidebar
}: WorkbenchTaskPanelProps) {
  const copy = getCopy(sidebar.language)
  const handleRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null)
  const cancelResize = useCallback(() => {
    const start = drag.current
    if (!start) return
    drag.current = null
    onResize(start.width, false)
    if (handleRef.current?.hasPointerCapture(start.pointerId)) handleRef.current.releasePointerCapture(start.pointerId)
  }, [onResize])
  useEffect(() => {
    const cancelForEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return
      event.preventDefault()
      event.stopPropagation()
      cancelResize()
    }
    window.addEventListener('blur', cancelResize)
    window.addEventListener('keydown', cancelForEscape, true)
    return () => {
      window.removeEventListener('blur', cancelResize)
      window.removeEventListener('keydown', cancelForEscape, true)
    }
  }, [cancelResize])
  useEffect(() => {
    if (hidden) cancelResize()
  }, [hidden, cancelResize])
  return (
    <aside id={id} className="workbench-task-panel" hidden={hidden} inert={hidden} aria-label={copy.workspace.title}>
      <header className="workbench-task-panel-header">
        <button
          className="primary-button new-task-button"
          aria-label={copy.workspace.newTask}
          title={copy.workspace.newTask}
          onClick={onNewTask}
          ref={newTaskTriggerRef}
          type="button"
        >
          <Plus aria-hidden="true" size={16} />
          <span>{copy.workspace.newTask}</span>
        </button>
        <button
          className="icon-button workbench-task-panel-collapse"
          aria-label={copy.app.collapseTaskPanel}
          title={copy.app.collapseTaskPanel}
          onClick={onCollapse}
          type="button"
        >
          <PanelLeftClose aria-hidden="true" size={16} />
        </button>
      </header>
      <WorkspaceSidebar {...sidebar} />
      {saveFailed ? (
        <div className="workbench-panel-save-error" role="alert">
          <span>{copy.app.panelSaveFailed}</span>
          <button type="button" className="secondary-button" onClick={onRetrySave}>
            {copy.common.retry}
          </button>
        </div>
      ) : null}
      {/* biome-ignore lint/a11y/useSemanticElements: Interactive ARIA window splitter has pointer capture and value/keyboard semantics. */}
      <div
        className="workbench-task-panel-resize"
        role="separator"
        tabIndex={0}
        aria-label={copy.app.resizeTaskPanel}
        aria-controls={id}
        aria-orientation="vertical"
        aria-valuemin={WORKBENCH_PANEL_MIN_WIDTH}
        aria-valuemax={WORKBENCH_PANEL_MAX_WIDTH}
        aria-valuenow={width}
        ref={handleRef}
        onKeyDown={(event) => {
          const next =
            event.key === 'Home'
              ? WORKBENCH_PANEL_MIN_WIDTH
              : event.key === 'End'
                ? WORKBENCH_PANEL_MAX_WIDTH
                : event.key === 'ArrowLeft'
                  ? width - 8
                  : event.key === 'ArrowRight'
                    ? width + 8
                    : undefined
          if (next === undefined) return
          event.preventDefault()
          onResize(next)
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary || drag.current) return
          event.preventDefault()
          event.currentTarget.focus()
          drag.current = { pointerId: event.pointerId, x: event.clientX, width }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const start = drag.current
          if (start?.pointerId === event.pointerId) onResize(start.width + event.clientX - start.x, false)
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return
          onCommitResize()
          drag.current = null
          event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={cancelResize}
        onLostPointerCapture={cancelResize}
      />
    </aside>
  )
}
