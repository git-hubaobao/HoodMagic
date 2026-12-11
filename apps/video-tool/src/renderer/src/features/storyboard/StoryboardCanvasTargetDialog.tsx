import { useEffect, useId, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { SelectMenu } from '../../components/SelectMenu'
import { type StoryboardLanguage, storyboardError, storyboardText } from './storyboardUi'
export type StoryboardCanvasTarget = Readonly<{ id: string; title: string }>
export function StoryboardCanvasTargetDialog({
  api,
  bookId,
  rowIds,
  targets,
  language,
  flush,
  onClose,
  onOpenCanvas,
}: Readonly<{
  api: VideoToolApi
  bookId: string
  rowIds: readonly string[]
  targets: readonly StoryboardCanvasTarget[]
  language: StoryboardLanguage
  flush(): Promise<void>
  onClose(): void
  onOpenCanvas(workspaceItemId: string): Promise<void>
}>) {
  const titleId = useId(),
    live = useRef(true)
  const t = storyboardText(language),
    [target, setTarget] = useState(''),
    [createVideoNodes, setCreateVideoNodes] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>()
  const pending = useRef<Parameters<VideoToolApi['addStoryboardToCanvas']>[0] | undefined>(undefined)
  const completed = useRef<Awaited<ReturnType<VideoToolApi['addStoryboardToCanvas']>> | undefined>(undefined),
    gate = useRef(false)
  useEffect(() => {
    live.current = true
    const unregister = workspaceLeaveBarrier.register({
      id: 'storyboard-canvas-publication:' + bookId,
      prepare: async () => {
        if (!completed.current && (gate.current || pending.current)) throw new Error('storyboard_canvas_unconfirmed')
      },
    })
    return () => {
      live.current = false
      unregister()
    }
  }, [bookId])
  const close = () => {
    if (!gate.current && (!pending.current || completed.current)) onClose()
  }
  const submit = async () => {
    if (gate.current) return
    gate.current = true
    setBusy(true)
    setError(undefined)
    try {
      await flush()
      if (!pending.current) {
        const workflow = await api.getWorkflowForCanvasItem(target)
        if (!workflow) throw new Error('storyboard_canvas_unavailable')
        pending.current = {
          commandId: crypto.randomUUID(),
          bookId,
          workspaceItemId: target,
          expectedGraphRevision: workflow.revision,
          ...(rowIds.length ? { rowIds: [...rowIds] } : {}),
          createVideoNodes,
        }
      }
      completed.current ??= await api.addStoryboardToCanvas(pending.current)
      await onOpenCanvas(completed.current.workspaceItemId)
    } catch (failure) {
      if (live.current) setError(storyboardError(failure, language))
    } finally {
      gate.current = false
      if (live.current) setBusy(false)
    }
  }
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      onClose={close}
      backdropClassName="modal-backdrop"
      surfaceClassName="storyboard-dialog"
    >
      <h2 id={titleId}>{t('添加到画板', 'Add to Canvas')}</h2>
      <div>
        <span>{t('目标画板', 'Destination Canvas')}</span>
        <SelectMenu
          value={target}
          ariaLabel={t('目标画板', 'Destination Canvas')}
          disabled={busy || Boolean(pending.current)}
          onChange={setTarget}
          options={[
            { value: '', label: t('请选择画板', 'Choose a Canvas'), disabled: true },
            ...targets.map((item) => ({ value: item.id, label: item.title })),
          ]}
        />
      </div>
      {!targets.length ? (
        <p>{t('请先在工作台创建画板，再添加分镜本。', 'Create a Canvas in the Workbench first.')}</p>
      ) : null}
      <label>
        <input
          type="checkbox"
          checked={createVideoNodes}
          disabled={busy || Boolean(pending.current)}
          onChange={(event) => setCreateVideoNodes(event.target.checked)}
        />
        {t('同时为每个镜头创建视频节点', 'Also create one video node per shot')}
      </label>
      <p>
        {rowIds.length
          ? rowIds.length + t(' 个选中镜头', ' selected shots')
          : t('引用整本分镜', 'Reference the entire storyboard')}
        。
        {t(
          '只建立引用和节点，不会开始模型生成。',
          'This only creates references and nodes; it does not start generation.',
        )}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <footer>
        <button type="button" disabled={busy || Boolean(pending.current && !completed.current)} onClick={close}>
          {t('取消', 'Cancel')}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !target}
          onClick={() => {
            void submit()
          }}
        >
          {completed.current
            ? t('打开已更新画板', 'Open updated Canvas')
            : pending.current
              ? t('恢复原操作', 'Recover original action')
              : t('添加', 'Add')}
        </button>
      </footer>
    </ModalSurface>
  )
}
