import type { LocalMediaRecipe } from '@hoodmagic/video-core'
import { Clapperboard, RefreshCw, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { CanvasLocalMediaIdentity, CanvasLocalMediaIpcApi, CanvasLocalMediaReceipt } from '../../../../../shared/ipc/canvasLocalMedia'
import { parseManagedContentLocator } from '../../../../../shared/workbench/managedContentLocator'

export type SequenceRenderTarget = Readonly<{
  api: CanvasLocalMediaIpcApi
  workflowId: string
  nodeId: string
  sequenceId: string
  filmHint?: string
  saveRecipe?: (recipe: LocalMediaRecipe) => boolean
  getRevisions: () => { graphRevision: number; sequenceRevision: number }
}>

const SPEC = { width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 } } as const
const operationCache = new Map<string, string>()
const readOperation = (key: string) => {
  try { return operationCache.get(key) ?? localStorage.getItem(key) ?? undefined }
  catch { return operationCache.get(key) }
}
const rememberOperation = (key: string, operationId: string) => {
  operationCache.set(key, operationId)
  // Only the read-back identity is local; Main owns the receipt and result.
  try { localStorage.setItem(key, operationId) } catch { /* The live session can still check this operation. */ }
}
const forgetOperation = (key: string) => {
  operationCache.delete(key)
  try { localStorage.removeItem(key) } catch { /* The in-memory pointer has been removed. */ }
}

// Electron wraps Main errors; these exact guards run before durable acceptance.
const startRejection = (error: unknown) => error instanceof Error
  ? /(?:^|Error: )(graph_revision_conflict|sequence_revision_conflict|local_media_busy)$/u.exec(error.message)?.[1]
  : undefined

export const SequenceRenderControls = ({ target, revision, disabled, unavailable, language }: Readonly<{
  target: SequenceRenderTarget
  revision: number
  disabled: boolean
  unavailable: boolean
  language: 'en' | 'zh'
}>) => {
  const { api, workflowId, nodeId, sequenceId, getRevisions } = target
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const storageKey = `hoodmagic.canvas.sequence.last-render:${JSON.stringify([workflowId, nodeId, sequenceId])}`
  const [operationId, setOperationId] = useState(() => readOperation(storageKey))
  const activeId = useRef(operationId)
  const [receipt, setReceipt] = useState<CanvasLocalMediaReceipt>()
  const [phase, setPhase] = useState<'idle' | 'checking' | 'starting' | 'cancelling' | 'exporting'>(() => operationId ? 'checking' : 'idle')
  const inFlight = useRef(false)
  const [error, setError] = useState<'start' | 'busy' | 'cancel' | 'export'>()
  const [cancelRequested, setCancelRequested] = useState(false)
  const [previewError, setPreviewError] = useState(false)

  const read = useCallback(async (id: string) => {
    const identity: CanvasLocalMediaIdentity = { workflowId, operationId: id }
    const next = await api.getCanvasLocalMedia(identity)
    if (activeId.current !== id) return
    if (next && (next.operationId !== id || next.workflowId !== workflowId || next.nodeId !== nodeId)) {
      throw new Error('local_media_identity_mismatch')
    }
    setReceipt(next)
  }, [api, nodeId, workflowId])

  const check = useCallback(async (id: string) => {
    if (inFlight.current) return
    inFlight.current = true
    setPhase('checking')
    try { await read(id) }
    catch { if (activeId.current === id) setReceipt(undefined) }
    finally { inFlight.current = false; setPhase('idle') }
  }, [read])

  useEffect(() => {
    const remembered = activeId.current
    if (remembered) void check(remembered)
  }, [check])

  useEffect(() => {
    if (!operationId || receipt?.state !== 'running' || phase !== 'idle') return
    const timer = window.setTimeout(() => { void check(operationId) }, 800)
    return () => window.clearTimeout(timer)
  }, [check, operationId, phase, receipt])

  const running = receipt?.state === 'running'
  const unknown = Boolean(operationId && (!receipt || receipt.state === 'unknown'))
  const start = async () => {
    if (disabled || unavailable || running || unknown || inFlight.current) return
    let revisions: ReturnType<SequenceRenderTarget['getRevisions']>
    try { revisions = getRevisions() }
    catch { setError('start'); return }
    const previous = { operationId, receipt, previewError }
    const identity = { workflowId, operationId: crypto.randomUUID() }
    activeId.current = identity.operationId
    rememberOperation(storageKey, identity.operationId)
    setOperationId(identity.operationId)
    setReceipt(undefined)
    setCancelRequested(false)
    setPreviewError(false)
    setError(undefined)
    inFlight.current = true
    setPhase('starting')
    try {
      const next = await api.startCanvasLocalMedia({ ...identity, nodeId, expectedGraphRevision: revisions.graphRevision,
        action: { ...SPEC, kind: 'render_sequence', expectedSequenceRevision: revisions.sequenceRevision } })
      if (next.operationId !== identity.operationId || next.workflowId !== workflowId || next.nodeId !== nodeId) {
        throw new Error('local_media_identity_mismatch')
      }
      setReceipt(next)
    } catch (failure) {
      const rejection = startRejection(failure)
      if (rejection) {
        activeId.current = previous.operationId
        setOperationId(previous.operationId)
        setReceipt(previous.receipt)
        setPreviewError(previous.previewError)
        if (previous.operationId) rememberOperation(storageKey, previous.operationId)
        else forgetOperation(storageKey)
        setError(rejection === 'local_media_busy' ? 'busy' : 'start')
      }
    }
    finally { inFlight.current = false; setPhase('idle') }
  }

  const cancel = async () => {
    if (!operationId || !running || cancelRequested || inFlight.current) return
    inFlight.current = true
    setPhase('cancelling')
    setCancelRequested(true)
    setError(undefined)
    try { await api.cancelCanvasLocalMedia({ workflowId, operationId }) }
    catch { setError('cancel') }
    finally { inFlight.current = false; setPhase('idle') }
  }

  const exportFilm = async () => {
    if (!operationId || receipt?.state !== 'succeeded' || !api.exportCanvasAvFilm || inFlight.current) return
    inFlight.current = true
    setError(undefined)
    setPhase('exporting')
    try { await api.exportCanvasAvFilm({ workflowId, operationId, nodeId }) }
    catch { setError('export') }
    finally { inFlight.current = false; setPhase('idle') }
  }

  const artifact = receipt?.state === 'succeeded' ? receipt.artifacts?.find(item => item.role === 'video') : undefined
  const locator = artifact && parseManagedContentLocator(artifact.previewUrl)
  const preview = artifact && locator?.presentation === 'media' && locator.id === artifact.contentId ? artifact.previewUrl : undefined
  const stale = Boolean(receipt && (receipt.current === false || receipt.sequenceRevision !== revision))
  const status = phase === 'starting' ? t('Submitting render…', '正在提交渲染…')
    : running && cancelRequested ? t('Waiting for cancellation…', '正在等待取消…')
    : running ? t('Rendering locally…', '正在本地渲染…')
    : phase === 'checking' && !receipt ? t('Checking render…', '正在查询渲染…')
    : unknown ? t('Render status unknown', '渲染状态未知')
    : receipt?.state === 'succeeded' ? t('Rendered', '渲染完成')
    : receipt?.state === 'cancelled' ? t('Render cancelled', '渲染已取消')
    : receipt?.state === 'failed' ? (receipt.errorCode === 'storage_full' ? t('Not enough disk space', '磁盘空间不足') : t('Render failed', '渲染失败')) : undefined
  const revisionLabel = receipt?.sequenceRevision === undefined ? undefined : language === 'zh'
    ? `版本 ${receipt.sequenceRevision}${stale ? '（非当前）' : ''}`
    : `Revision ${receipt.sequenceRevision}${stale ? ' (not current)' : ''}`

  return <div className="canvas-sequence-render">
    <div className="canvas-sequence-render__actions">
      {!target.filmHint && <button className="secondary-button" type="button" title={unavailable ? t('Local render requires a video-only sequence with at least one clip.', '本地渲染需要至少一个片段，且仅支持视频轨道。') : undefined}
        disabled={disabled || unavailable || running || unknown || phase !== 'idle'} onClick={() => { void start() }}>
        <Clapperboard size={16} aria-hidden="true" />{t('Render locally', '本地渲染')}
      </button>}
      {artifact && api.exportCanvasAvFilm && <button type="button" className="secondary-button" disabled={phase !== 'idle'}
        onClick={() => { void exportFilm() }}>{t('Export rendered film', '导出已渲染成片')}</button>}
      {target.saveRecipe && <button type="button" className="secondary-button" disabled={disabled} onClick={() => {
        try { if (!target.saveRecipe!({ kind: 'render_sequence', ...SPEC })) setError('start') }
        catch { setError('start') }
      }}>{target.filmHint ? t('Add film output', '添加成片输出') : t('Add render recipe', '添加渲染配方')}</button>}
      {(!target.filmHint || target.saveRecipe) && <span>{SPEC.width} × {SPEC.height} · {SPEC.frameRate.numerator} fps</span>}
      {running && <button className="canvas-sequence-action" type="button" disabled={phase !== 'idle' || cancelRequested}
        aria-label={t('Cancel render', '取消渲染')} title={t('Cancel render', '取消渲染')} onClick={() => { void cancel() }}><Square size={15} aria-hidden="true" /></button>}
      {operationId && unknown && <button className="canvas-sequence-action" type="button" disabled={phase !== 'idle'}
        aria-label={t('Check original render', '查询原渲染任务')} title={t('Check original render', '查询原渲染任务')}
        onClick={() => { void check(operationId) }}><RefreshCw size={16} aria-hidden="true" /></button>}
    </div>
    {target.filmHint && <p className="canvas-sequence-editor__status">{target.filmHint}</p>}
    {status && <div role="status" className="canvas-sequence-editor__status" title={receipt?.errorCode}>
      {status}{revisionLabel && ` · ${revisionLabel}`}
    </div>}
    {error === 'start' && <div role="alert" className="canvas-sequence-editor__status">{t('Save the current timeline revision before rendering.', '渲染前请保存当前时间轴版本。')}</div>}
    {error === 'busy' && <div role="alert" className="canvas-sequence-editor__status">{t('Another local media operation is running.', '另一个本地媒体操作正在运行。')}</div>}
    {error === 'export' && <div role="alert" className="canvas-sequence-editor__status">{t('Could not export this render.', '无法导出这次渲染。')}</div>}
    {error === 'cancel' && <div role="alert" className="canvas-sequence-editor__status">{t('Cancellation is unconfirmed.', '取消尚未确认。')}</div>}
    {receipt?.state === 'succeeded' && (!preview || previewError) && <div role="alert" className="canvas-sequence-editor__status">{t('The saved preview is unavailable.', '已保存的预览不可用。')}</div>}
    {preview && !previewError && <video key={preview} controls playsInline preload="none" src={preview} onError={() => setPreviewError(true)}
      aria-label={t('Render preview', '渲染预览')} />}
  </div>
}
