import type { InterfaceLanguage } from '@hoodmagic/storage'
import { CloudOff, Redo2, RefreshCw, Save, Undo2 } from 'lucide-react'
import { type JSX, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { getCopy } from '../../../i18n'
import type { CanvasCommand } from '../../../workflow/canvasCommandModel'
import type { CanvasReloadPhase } from '../application/CanvasSurfaceReloadCoordinator'
import { CanvasSaveFailureDialog } from './CanvasSaveFailureDialog'

type ToolbarLabels = Readonly<{
  undo: string
  redo: string
}>

export type CanvasToolbarProps = Readonly<{
  language: InterfaceLanguage
  labels: ToolbarLabels
  persistenceStatus: 'idle' | 'dirty' | 'saving' | 'error' | 'offline' | 'conflict'
  persistenceLabel: string
  saveFailure?: Readonly<{
    errorCode?: string
    retry(): Promise<unknown>
    locate?(): void
  }>
  activeRunsLabel: string
  mutationsDisabled: boolean
  pastCount: number
  futureCount: number
  execute: (command: CanvasCommand) => void
  onOpenTaskHistory?: () => void
  projectActions?: ReactNode
  assistantAction?: ReactNode
  reloadPhase?: CanvasReloadPhase
  onReload?: () => Promise<void>
  reloadDisabled?: boolean
}>

export const CanvasToolbar = ({
  language,
  labels,
  persistenceStatus,
  persistenceLabel,
  saveFailure,
  activeRunsLabel,
  mutationsDisabled,
  pastCount,
  futureCount,
  execute,
  onOpenTaskHistory,
  projectActions,
  assistantAction,
  reloadPhase = 'idle',
  onReload,
  reloadDisabled = false,
}: CanvasToolbarProps): JSX.Element => {
  const [failureOpen, setFailureOpen] = useState(false)
  const failureOpener = useRef<HTMLButtonElement>(null)
  const toolbarRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    const workbench = toolbar?.closest<HTMLElement>('.canvas-workbench')
    if (!toolbar || !workbench) return
    // Stage overlays avoid the controls even when a narrow window wraps them.
    const measure = () => workbench.style.setProperty('--canvas-toolbar-height', `${toolbar.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar)
    return () => {
      observer.disconnect()
      workbench.style.removeProperty('--canvas-toolbar-height')
    }
  }, [])
  const copy = getCopy(language).canvas
  const reloading = reloadPhase === 'preparing' || reloadPhase === 'loading'
  return (
    <header className="canvas-toolbar" ref={toolbarRef}>
      <div className="canvas-operations-island">
        <div className="canvas-toolbar-group canvas-toolbar-icons canvas-view-island">
          <button
            aria-label={labels.undo}
            disabled={mutationsDisabled || pastCount === 0}
            onClick={() => execute({ type: 'undo' })}
            title={labels.undo}
            type="button"
          >
            <Undo2 aria-hidden="true" size={15} />
          </button>
          <button
            aria-label={labels.redo}
            disabled={mutationsDisabled || futureCount === 0}
            onClick={() => execute({ type: 'redo' })}
            title={labels.redo}
            type="button"
          >
            <Redo2 aria-hidden="true" size={15} />
          </button>
          <button
            aria-label={reloading ? copy.reloading : copy.reload}
            aria-busy={reloading}
            disabled={!onReload || reloading || reloadDisabled}
            onClick={() => void onReload?.()}
            title={reloading ? copy.reloading : copy.reloadHint}
            type="button"
          >
            <RefreshCw aria-hidden="true" className={reloading ? 'canvas-reload-spinning' : undefined} size={15} />
          </button>
        </div>
        {projectActions}
        {assistantAction}
      </div>
      <div className="canvas-toolbar-spacer" />
      {saveFailure && (persistenceStatus === 'error' || persistenceStatus === 'offline') ? (
        <button
          type="button"
          ref={failureOpener}
          className="canvas-save-indicator"
          data-status={persistenceStatus}
          onClick={() => setFailureOpen(true)}
          aria-label={language === 'zh' ? '处理画板保存失败' : 'Resolve Canvas save failure'}
        >
          <Save aria-hidden="true" size={13} />
          <span>{persistenceLabel}</span>
        </button>
      ) : (
        <output
          aria-label={persistenceLabel}
          className={`canvas-save-indicator${persistenceStatus === 'offline' ? ' canvas-state-badge' : ''}`}
          data-canvas-state={persistenceStatus === 'offline' ? 'offline' : undefined}
          data-status={persistenceStatus}
          title={persistenceLabel}
        >
          {persistenceStatus === 'saving' ? (
            <RefreshCw aria-hidden="true" size={13} />
          ) : persistenceStatus === 'offline' ? (
            <CloudOff aria-hidden="true" size={13} />
          ) : (
            <Save aria-hidden="true" size={13} />
          )}
          <span className="canvas-save-indicator-state-label">{persistenceLabel}</span>
        </output>
      )}
      {failureOpen && saveFailure ? (
        <CanvasSaveFailureDialog
          language={language}
          {...saveFailure}
          openerRef={failureOpener}
          onClose={() => setFailureOpen(false)}
        />
      ) : null}
      {activeRunsLabel && <button
        aria-label={activeRunsLabel}
        className="canvas-active-runs"
        disabled={!onOpenTaskHistory}
        onClick={onOpenTaskHistory}
        title={activeRunsLabel}
        type="button"
      >
        <span className="canvas-active-runs-label">{activeRunsLabel}</span>
      </button>}
    </header>
  )
}
