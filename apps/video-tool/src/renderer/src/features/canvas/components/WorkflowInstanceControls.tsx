import { Clapperboard, X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { WorkflowInstanceIpcApi, WorkflowInstanceView } from '../../../../../shared/ipc/workflowInstance'
import { parseManagedContentLocator } from '../../../../../shared/workbench/managedContentLocator'
import { ModalSurface } from '../../../components/ModalSurface'
import '../../templates/templates.css'
import './workflow-instance-controls.css'

export function WorkflowInstanceControls({ api, itemId, title, language, disabled, flushWorkflow }: Readonly<{
  api: Partial<WorkflowInstanceIpcApi>
  itemId: string
  title: string
  language: 'zh' | 'en'
  disabled: boolean
  flushWorkflow(): Promise<WorkflowDocument>
}>) {
  const zh = language === 'zh'
  const heading = zh ? '模板成片' : 'Template film'
  const titleId = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const active = useRef(false)
  const busyRef = useRef(false)
  const [view, setView] = useState<WorkflowInstanceView>()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unchecked, setUnchecked] = useState(false)
  const [name, setName] = useState(title)
  const [issue, setIssue] = useState<'read' | 'start' | 'export'>()
  const read = useCallback(async () => {
    if (!api.getWorkflowInstance) return
    const next = await api.getWorkflowInstance({ workspaceItemId: itemId })
    if (active.current) setView(next)
    return next
  }, [api, itemId])
  useEffect(() => {
    active.current = true
    void read().catch(() => { if (active.current) setIssue('read') })
    return () => { active.current = false }
  }, [read])
  const run = view?.latestRun
  useEffect(() => {
    if (!open || busy || unchecked || run?.state !== 'running') return
    const timer = window.setTimeout(() => {
      void read().catch(() => { if (active.current) { setUnchecked(true); setIssue('read') } })
    }, 600)
    return () => window.clearTimeout(timer)
  }, [busy, open, read, run, unchecked])

  if (!view || view.instance.workspaceItemId !== itemId || view.instance.sequenceAv) return null
  const { instance } = view
  const pending = run?.state === 'running' || run?.state === 'unknown'
  const status = run && {
    running: zh ? '正在本地渲染' : 'Rendering locally',
    succeeded: zh ? '已完成' : 'Completed',
    failed: run.receipt?.errorCode === 'storage_full' ? (zh ? '磁盘空间不足' : 'Not enough disk space') : (zh ? '渲染失败' : 'Render failed'),
    cancelled: zh ? '已取消' : 'Cancelled',
    unknown: zh ? '回执待确认' : 'Receipt unconfirmed',
  }[run.state]
  const success = run?.state === 'succeeded'
  const asset = success ? run.receipt?.artifacts?.find(artifact => artifact.role === 'video') : undefined
  const locator = asset && parseManagedContentLocator(asset.previewUrl)
  const preview = locator && locator.presentation === 'media' && locator.id === asset?.contentId ? asset.previewUrl : undefined
  const perform = async (action: () => Promise<void>, error: NonNullable<typeof issue>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setIssue(undefined)
    try { await action() }
    catch { if (active.current) setIssue(error) }
    finally { busyRef.current = false; if (active.current) setBusy(false) }
  }
  const refresh = async () => {
    try {
      await read()
      if (active.current) setUnchecked(false)
    } catch (error) {
      if (active.current) setUnchecked(true)
      throw error
    }
  }
  const start = () => void perform(async () => {
    if (!api.startWorkflowInstance || disabled || pending || unchecked || !name.trim()) return
    const document = await flushWorkflow()
    const output = document.nodes.find(node => node.id === instance.outputNodeId)
    if (!active.current || document.id !== instance.workflowId || output?.type !== 'edit_sequence' || output.data.sequence.id !== instance.sequenceId)
      throw new Error('workflow_instance_output_changed')
    try {
      const result = await api.startWorkflowInstance({ workspaceItemId: itemId, operationId: crypto.randomUUID(), name,
        expectedGraphRevision: document.revision, expectedSequenceRevision: output.data.sequence.revision })
      if (active.current) setView({ ...view, latestRun: result })
    } catch (error) {
      if (active.current) setUnchecked(true)
      await refresh()
      throw error
    }
  }, 'start')
  const close = () => { if (!busyRef.current) setOpen(false) }

  return <>
    <button className="canvas-project-action" type="button" ref={opener} aria-label={heading} title={heading} onClick={() => {
      setOpen(true)
      void perform(refresh, 'read')
    }}><Clapperboard size={15} aria-hidden="true" /><span>{heading}</span></button>
    {open && <ModalSurface open portal labelledBy={titleId} openerRef={opener} onClose={close}
      backdropClassName="template-modal-backdrop" surfaceClassName="template-transfer-dialog workflow-instance-dialog">
      <header className="template-dialog-header"><h2 id={titleId}>{heading}</h2>
        <button type="button" className="icon-button" disabled={busy} aria-label={zh ? '关闭' : 'Close'} onClick={close}><X size={18} /></button>
      </header>
      <div className="template-transfer-body workflow-instance-body">
        <p className="template-help">{zh ? '模板版本' : 'Template version'} {instance.templateVersion} · 1280 × 720 · 30 fps</p>
        {run && <div className="workflow-instance-result" data-workflow-instance-run={run.operationId}>
          <strong>{run.name}</strong><p role="status">{status}{run.receipt?.current === false && (zh ? ' · 时间轴已有更新' : ' · Timeline has changed')}</p>
          {preview && <video src={preview} controls preload="metadata" aria-label={run.name} />}
        </div>}
        {!view.outputAvailable && <p className="template-help">{zh ? '此实例的输出时间轴不可用。' : 'This instance’s output timeline is unavailable.'}</p>}
        {issue && <p className="template-error" role="alert">{issue === 'read' ? (zh ? '无法读取运行状态。' : 'Could not read the run status.') :
          issue === 'export' ? (zh ? '无法导出成片原件。' : 'Could not export the original film.') : (zh ? '无法确认本次渲染已启动，请查看运行状态。' : 'Could not confirm the render started. Check the run status.')}</p>}
        <label className="text-input-label"><span className="text-input-label__text">{zh ? '成片名称' : 'Film name'}</span>
          <input value={name} maxLength={240} disabled={busy || pending} onChange={event => setName(event.currentTarget.value)} />
        </label>
      </div>
      <footer className="template-dialog-footer">
        {(pending || unchecked || issue === 'read') && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void perform(refresh, 'read')}>{zh ? '查询运行状态' : 'Check run status'}</button>}
        {success && asset && api.exportWorkflowInstanceOriginal && <button className="secondary-button" type="button" disabled={busy}
          onClick={() => void perform(async () => { await api.exportWorkflowInstanceOriginal!({ workspaceItemId: itemId, operationId: run.operationId }) }, 'export')}>
          {zh ? '导出原件' : 'Export original'}</button>}
        <button type="button" className="primary-button" disabled={busy || disabled || pending || unchecked || !view.outputAvailable || !name.trim() || !api.startWorkflowInstance}
          onClick={start}><span className="action-label">{zh ? '渲染成片' : 'Render film'}</span></button>
      </footer>
    </ModalSurface>}
  </>
}
