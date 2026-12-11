import { useEffect, useId, useRef, useState } from 'react'
import { MessageSquare, PanelsTopLeft, X } from 'lucide-react'
import type { WorkspaceItem } from '@hoodmagic/storage'
import type { DirectorReferenceReceipt, DirectorReferenceTarget } from '../../../../shared/workbench/director'
import type { VideoToolApi } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { directorCode, directorError, directorRequest, directorText, type DirectorLanguage } from './directorUi'
import { useDirectorMutation } from './useDirectorMutation'

type Api = Pick<VideoToolApi, 'getSessionState' | 'getWorkflowForCanvasItem' | 'attachDirectorExport'>
export function DirectorReferenceDialog({ api, exportId, title, language, onClose, onPublished, onOpenTarget }: Readonly<{
  api: Api; exportId: string; title: string; language: DirectorLanguage; onClose(): void; onPublished(receipt: DirectorReferenceReceipt): Promise<void>
  onOpenTarget?: (workspaceItemId: string) => Promise<void>
}>) {
  const t = directorText(language), titleId = useId(), searchRef = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<readonly WorkspaceItem[]>([]), [search, setSearch] = useState(''), [selectedId, setSelectedId] = useState('')
  const [target, setTarget] = useState<DirectorReferenceTarget['target']>(), [loading, setLoading] = useState(true), [targetLoading, setTargetLoading] = useState(false)
  const [error, setError] = useState<string>(), [receipt, setReceipt] = useState<DirectorReferenceReceipt>()
  const life = useRef({ live: true, epoch: 0, refresh: false, attaching: false })
  const [preparing, setPreparing] = useState(false)
  const mutation = useDirectorMutation(async (request: DirectorReferenceTarget) => {
    const value = await api.attachDirectorExport(request)
    if (value.operationId !== request.operationId || value.workspaceItemId !== request.target.workspaceItemId ||
        (request.target.kind === 'chat' ? value.nodeId !== undefined ||
          !Number.isSafeInteger(value.draftRevision) || value.draftRevision! <= request.target.expectedDraftRevision : !value.nodeId)) throw Object.assign(new Error('Invalid reference acknowledgement'), { code: 'director_reply_invalid' })
    return value
  }, ['director_target_missing', 'director_target_revision_conflict', 'director_operation_conflict'])
  const load = async () => {
    setLoading(true); setError(undefined)
    try { const state = await directorRequest(api.getSessionState()); if (life.current.live) setItems(state.workspaceItems) }
    catch (failure) { if (life.current.live) setError(directorCode(failure)) }
    finally { if (life.current.live) setLoading(false) }
  }
  useEffect(() => { life.current.live = true; void load(); return () => { life.current.live = false; life.current.epoch += 1 } }, [])
  const choose = async (id: string) => {
    if (mutation.pending || mutation.busy || life.current.attaching || receipt) return
    const epoch = ++life.current.epoch
    setSelectedId(id); setTarget(undefined); setTargetLoading(true); setError(undefined)
    try {
      const state = await directorRequest(api.getSessionState()), item = state.workspaceItems.find((item) => item.id === id)
      if (!item) throw Object.assign(new Error('Target deleted'), { code: 'director_target_missing' })
      let captured: DirectorReferenceTarget['target']
      if (item.kind === 'chat') captured = { kind: 'chat', workspaceItemId: item.id, expectedDraftRevision: item.videoDraftRevision ?? 0 }
      else {
        const workflow = await directorRequest(api.getWorkflowForCanvasItem(item.id))
        if (workflow.projectId !== item.workflowOwnerId) throw Object.assign(new Error('Target identity changed'), { code: 'director_target_missing' })
        captured = { kind: 'canvas', workspaceItemId: item.id, expectedGraphRevision: workflow.revision }
      }
      if (life.current.live && epoch === life.current.epoch) { setItems(state.workspaceItems); setTarget(captured) }
    } catch (failure) { if (life.current.live && epoch === life.current.epoch) setError(directorCode(failure)) }
    finally { if (life.current.live && epoch === life.current.epoch) setTargetLoading(false) }
  }
  const refresh = async (value: DirectorReferenceReceipt) => {
    if (life.current.refresh) return false
    life.current.refresh = true
    try {
      await onPublished(value)
      if (life.current.live) setError(undefined)
      return true
    } catch (failure) {
      if (life.current.live) setError(directorCode(failure))
      return false
    } finally { life.current.refresh = false }
  }
  const attach = async () => {
    if (!target || receipt || life.current.attaching) return
    life.current.attaching = true
    setPreparing(true)
    setError(undefined)
    try {
      // Flush local edits before Main checks the revision captured at selection.
      // An unknown acknowledgement must retry the original frozen request.
      if (!mutation.pending) {
        try { await workspaceLeaveBarrier.prepare('workspace') }
        catch (failure) { if (life.current.live) setError(directorCode(failure)); return }
      }
      if (!life.current.live) return
      const value = await mutation.run(() => ({ operationId: crypto.randomUUID(), exportId, target }))
      if (!life.current.live) return
      setReceipt(value)
      await refresh(value)
    } catch { /* The frozen request and visible failure are owned by the mutation gate. */ }
    finally { life.current.attaching = false; if (life.current.live) setPreparing(false) }
  }
  const open = async (value: DirectorReferenceReceipt) => {
    if (!onOpenTarget || !(await refresh(value)) || !life.current.live) return
    try { await onOpenTarget(value.workspaceItemId); if (life.current.live) onClose() }
    catch (failure) { if (life.current.live) setError(directorCode(failure)) }
  }
  const selected = items.find((item) => item.id === selectedId)
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={searchRef} onClose={() => { if (!life.current.attaching && mutation.canClose()) onClose() }} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog">
    <header className="director-dialog-header"><h2 id={titleId}>{t('引用到对话或画板', 'Reference in Chat or Canvas')}</h2><button type="button" className="icon-button" aria-label={t('关闭', 'Close')} disabled={preparing || mutation.busy || mutation.pending} onClick={onClose}><X size={18} /></button></header>
    <div className="director-dialog-body">
      <p className="director-muted">{title}</p>
      <p className="director-help">{t('只引用已导出的本地原件，不发起生成，不创建隐藏画板，也不改动另一份草稿。', 'References the exported local original only. No generation, hidden Canvas or unrelated draft is created or changed.')}</p>
      {receipt ? <div className="director-success" role="status"><strong>{t('原件已加入', 'Original added')}: {selected?.title ?? receipt.workspaceItemId}</strong><p>{receipt.nodeId ? t('已创建只读结果节点，可继续连接到生成节点。', 'A read-only result node is ready to connect to generation nodes.') : t('已加入所选对话的视频参考素材。', 'Added to the selected Chat’s video references.')}</p><div className="director-inline-actions"><button type="button" onClick={() => { void refresh(receipt) }}>{t('刷新工作区', 'Refresh workspace')}</button>{onOpenTarget ? <button type="button" onClick={() => { void open(receipt) }}>{t('打开目标', 'Open destination')}</button> : null}</div></div> : <>
        <input className="director-search" ref={searchRef} aria-label={t('搜索目标', 'Search destinations')} placeholder={t('搜索现有对话或画板', 'Search existing Chats or Canvases')} value={search} disabled={preparing || mutation.pending} onChange={(event) => setSearch(event.target.value)} />
        {loading ? <p role="status">{t('正在读取工作区…', 'Loading workspace…')}</p> : <div className="director-target-list">{items.filter((item) => item.title.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map((item) => <button key={item.id} type="button" aria-pressed={selectedId === item.id} disabled={preparing || mutation.pending || mutation.busy} onClick={() => { void choose(item.id) }}>{item.kind === 'chat' ? <MessageSquare size={17} /> : <PanelsTopLeft size={17} />}<span><strong>{item.title}</strong><small>{item.kind === 'chat' ? 'Chat' : 'Canvas'}</small></span></button>)}</div>}
        {!loading && !items.length ? <p className="director-help">{t('还没有对话或画板。请先在工作区创建一个，再回来选择；这里不会自动创建。', 'Create a Chat or Canvas in the workspace first, then return to select it. This dialog never creates one automatically.')}</p> : null}
        {targetLoading ? <p role="status">{t('正在锁定目标版本…', 'Reading the destination revision…')}</p> : target ? <p className="director-muted">{t('已选择', 'Selected')}: {selected?.title} · {target.kind === 'chat' ? `Chat r${target.expectedDraftRevision}` : `Canvas r${target.expectedGraphRevision}`}</p> : null}
      </>}
      {error ?? mutation.error ? <p role="alert" className="director-error">{directorError(error ?? mutation.error, language)}</p> : null}
    </div>
    <footer className="director-dialog-footer"><button type="button" className="secondary-button" disabled={preparing || mutation.busy || mutation.pending} onClick={onClose}>{receipt ? t('完成', 'Done') : t('取消', 'Cancel')}</button>{!receipt ? <><button type="button" disabled={preparing || loading || mutation.pending || mutation.busy} onClick={() => { void (selectedId ? choose(selectedId) : load()) }}>{t('重新读取目标', 'Refresh destination')}</button><button type="button" className="primary-button" disabled={preparing || !target || targetLoading || mutation.busy} onClick={() => { void attach() }}><span className="action-label">{mutation.pending ? t('重试同一引用', 'Retry same reference') : t('加入所选目标', 'Add to selected destination')}</span></button></> : null}</footer>
  </ModalSurface>
}
