import { useEffect, useId, useRef, useState } from 'react'
import type {
  StoryboardApi,
  StoryboardCheckpoint,
  StoryboardDocument,
} from '../../../../shared/workbench/storyboardContracts'
import { ModalSurface } from '../../components/ModalSurface'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { StoryboardEditorController } from './StoryboardEditorController'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'
export function StoryboardHistoryPanel({
  api,
  document,
  controller,
  language,
  onClose,
}: Readonly<{
  api: StoryboardApi
  document: StoryboardDocument
  controller: StoryboardEditorController
  language: StoryboardLanguage
  onClose(): void
}>) {
  const t = storyboardText(language),
    titleId = useId(),
    [checkpoints, setCheckpoints] = useState<readonly StoryboardCheckpoint[]>([]),
    [selected, setSelected] = useState<StoryboardCheckpoint>(),
    [error, setError] = useState<string>(),
    [busy, setBusy] = useState(false)
  const pending = useRef<Parameters<StoryboardApi['restoreStoryboardCheckpoint']>[0] | undefined>(undefined),
    gate = useRef(false),
    live = useRef(true)
  useEffect(() => {
    live.current = true
    void api
      .listStoryboardCheckpoints(document.book.bookId)
      .then((value) => {
        if (live.current) setCheckpoints(value)
      })
      .catch((f) => {
        if (live.current) setError(storyboardError(f, language))
      })
    const unregister = workspaceLeaveBarrier.register({
      id: 'storyboard-history:' + document.book.bookId,
      prepare: async () => {
        if (pending.current) throw new Error('storyboard_restore_unconfirmed')
      },
    })
    return () => {
      live.current = false
      unregister()
    }
  }, [api, document.book.bookId, language])
  const act = async (operation: () => Promise<void>) => {
    if (gate.current) return
    gate.current = true
    setBusy(true)
    setError(undefined)
    try {
      await operation()
    } catch (f) {
      if (live.current) setError(storyboardError(f, language))
    } finally {
      gate.current = false
      if (live.current) setBusy(false)
    }
  }
  const restore = () =>
    act(async () => {
      await controller.flush()
      if (!selected && !pending.current) return
      pending.current ??= {
        commandId: crypto.randomUUID(),
        bookId: document.book.bookId,
        checkpointId: selected!.checkpointId,
        expectedRevision: controller.state.document?.book.revision ?? document.book.revision,
      }
      await api.restoreStoryboardCheckpoint(pending.current)
      await controller.load()
      pending.current = undefined
      setSelected(undefined)
    })
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      onClose={() => {
        if (!busy && !pending.current) onClose()
      }}
      backdropClassName="modal-backdrop"
      surfaceClassName="storyboard-dialog"
    >
      <h2 id={titleId}>{t('历史与恢复', 'History and recovery')}</h2>
      <p>
        {t(
          '恢复保留历史，不永久删除原件。恢复检查点会改变当前采用内容，请先核对本地编辑。',
          'History and originals are retained. Restoring a checkpoint changes adopted content; review your edits first.',
        )}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <h3>{t('已移除镜头', 'Removed shots')}</h3>
      {document.rows
        .filter((row) => row.deletedAt)
        .map((row) => (
          <div className="storyboard-inline" key={row.rowId}>
            <span>
              {row.shotNumber} · {row.title}
            </span>
            <button
              type="button"
              disabled={busy || Boolean(pending.current)}
              onClick={() => {
                void act(() => controller.apply({ kind: 'restoreRows', rowIds: [row.rowId] }))
              }}
            >
              {t('恢复原镜头身份', 'Restore shot identity')}
            </button>
          </div>
        ))}
      <h3>{t('已移除列', 'Removed columns')}</h3>
      {document.columns
        .filter((column) => column.deletedAt)
        .map((column) => (
          <div className="storyboard-inline" key={column.columnId}>
            <span>{column.title}</span>
            <button
              type="button"
              disabled={busy || Boolean(pending.current)}
              onClick={() => {
                void act(() => controller.apply({ kind: 'restoreColumn', columnId: column.columnId }))
              }}
            >
              {t('恢复列', 'Restore column')}
            </button>
          </div>
        ))}
      <h3>{t('文档检查点', 'Document checkpoints')}</h3>
      {checkpoints.map((point) => (
        <button
          type="button"
          key={point.checkpointId}
          aria-pressed={selected?.checkpointId === point.checkpointId}
          disabled={busy || Boolean(pending.current)}
          onClick={() => setSelected(point)}
        >
          {point.title} · {new Date(point.createdAt).toLocaleString(language)} · #{point.sequence}
        </button>
      ))}
      {selected ? (
        <p>
          {t('将恢复至：', 'Restore to: ')}
          {selected.title} · #{selected.sequence}
        </p>
      ) : null}
      <footer>
        <button type="button" disabled={busy || Boolean(pending.current)} onClick={onClose}>
          {t('关闭', 'Close')}
        </button>
        <button
          type="button"
          disabled={busy || (!selected && !pending.current)}
          onClick={() => {
            void restore()
          }}
        >
          {pending.current
            ? t('恢复原操作', 'Recover original action')
            : t('确认恢复检查点', 'Confirm checkpoint restore')}
        </button>
      </footer>
    </ModalSurface>
  )
}
