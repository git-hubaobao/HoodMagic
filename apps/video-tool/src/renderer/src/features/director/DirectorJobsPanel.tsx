import { DirectorDelivery } from './DirectorDelivery'
import { useEffect, useId, useRef, useState } from 'react'
import type { DirectorReferenceReceipt } from '../../../../shared/workbench/director'
import { Check, Download, Film, Image, Link2, RefreshCw, RotateCcw, Square, X } from 'lucide-react'
import type { DirectorExport } from '../../../../shared/workbench/director'
import type { VideoToolApi } from '../../../../shared/video'
import { directorMetadataLine } from '../../../../shared/assetMetadata'
import { ModalSurface } from '../../components/ModalSurface'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { DirectorReferenceDialog } from './DirectorReferenceDialog'
import { DirectorSourceActions } from './DirectorSourceActions'
import { directorCode, directorError, directorIsJobActive, directorJobState, directorRequest, directorText, type DirectorLanguage } from './directorUi'
import { useDirectorMutation } from './useDirectorMutation'

type Props = Readonly<{ api: VideoToolApi; language: DirectorLanguage; sceneId?: string; onClose(): void; onPublished(receipt: DirectorReferenceReceipt): Promise<void>; onOpenScene(sceneId: string): Promise<void>; onOpenTarget(workspaceItemId: string): Promise<void> }>
export function DirectorJobsPanel({ api, language, sceneId, onClose, onPublished, onOpenScene, onOpenTarget }: Props) {
  const t = directorText(language), titleId = useId(), closeRef = useRef<HTMLButtonElement>(null)
  const [jobs, setJobs] = useState<readonly DirectorExport[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState<string>()
  const [reference, setReference] = useState<DirectorExport>(), [preview, setPreview] = useState<DirectorExport>()
  const life = useRef({ live: true, loading: false, again: false, epoch: 0 }), latestJobs = useRef(jobs); latestJobs.current = jobs
  const loadRef = useRef<() => Promise<void>>(async () => {})
  const load = async () => {
    if (life.current.loading) { life.current.again = true; return }
    life.current.loading = true; const epoch = ++life.current.epoch
    try {
      const next = await directorRequest(api.listDirectorExports(sceneId))
      if (life.current.live && epoch === life.current.epoch) { setJobs(next); setError(undefined) }
    } catch (failure) { if (life.current.live && epoch === life.current.epoch) setError(directorCode(failure)) }
    finally {
      life.current.loading = false
      if (life.current.live) { setLoading(false); if (life.current.again) { life.current.again = false; void loadRef.current() } }
    }
  }
  loadRef.current = load
  useEffect(() => {
    life.current.live = true
    let pending: ReturnType<typeof setTimeout> | undefined
    const stop = api.onDirectorChanged((id) => {
      if (sceneId && id !== sceneId || pending) return
      pending = setTimeout(() => { pending = undefined; void loadRef.current() }, 300)
    })
    const timer = setInterval(() => { if (latestJobs.current.some((job) => directorIsJobActive(job.state))) void loadRef.current() }, 2000)
    void loadRef.current()
    return () => { life.current.live = false; life.current.epoch += 1; clearInterval(timer); clearTimeout(pending); stop() }
  }, [api, sceneId])
  const close = async () => {
    try { await workspaceLeaveBarrier.prepare('navigation'); if (life.current.live) onClose() }
    catch (failure) { if (life.current.live) setError(directorCode(failure)) }
  }
  return <>
    <ModalSurface open portal labelledBy={titleId} initialFocusRef={closeRef} onClose={() => { void close() }} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog director-jobs-dialog">
      <header className="director-dialog-header"><div><h2 id={titleId}>{t('本地导出任务', 'Local export jobs')}</h2><p className="director-help">{t('导出在独立窗口逐帧完成，可离开此页面继续编辑。', 'Frames are rendered in a separate window. You may leave this page and keep editing.')}</p></div><button ref={closeRef} type="button" className="icon-button" aria-label={t('关闭', 'Close')} onClick={() => { void close() }}><X size={18} /></button></header>
      <div className="director-dialog-body">
        <div className="director-inline-actions director-jobs-summary"><span className="director-muted">{jobs.filter((job) => directorIsJobActive(job.state)).length} {t('个进行中', 'active')} · {jobs.length} {t('条已载入任务', 'loaded jobs')}</span><button type="button" onClick={() => { void load() }}><RefreshCw size={14} />{t('刷新任务', 'Refresh jobs')}</button></div>
        {error ? <p role="alert" className="director-error">{directorError(error, language)}</p> : null}
        {loading ? <p role="status">{t('正在读取任务…', 'Loading jobs…')}</p> : !jobs.length && !error ? <div className="director-empty"><Film size={32} /><h3>{t('还没有导出任务', 'No exports yet')}</h3><p>{t('在场景中选择镜头，再导出视频或当前帧。', 'Select a scene shot, then export a video or the current frame.')}</p></div> : null}
        <div className="director-job-list">{jobs.map((job) => <DirectorJobCard key={job.id} job={job} api={api} language={language} refresh={load} onPreview={() => setPreview(job)} onReference={() => setReference(job)} onOpenScene={onOpenScene} />)}</div>
      </div>
    </ModalSurface>
    {reference ? <DirectorReferenceDialog api={api} exportId={reference.id} title={reference.title} language={language} onClose={() => setReference(undefined)} onPublished={onPublished} onOpenTarget={onOpenTarget} /> : null}
    {preview ? <DirectorPreview job={preview} language={language} onClose={() => setPreview(undefined)} /> : null}
  </>
}
function DirectorJobCard({ api, job, language, refresh, onPreview, onReference, onOpenScene }: Readonly<{ api: VideoToolApi; job: DirectorExport; language: DirectorLanguage; refresh(): Promise<void>; onPreview(): void; onReference(): void; onOpenScene(sceneId: string): Promise<void> }>) {
  const t = directorText(language), [retryAccepted, setRetryAccepted] = useState<string>(), [error, setError] = useState<string>(), [saving, setSaving] = useState(false), [saved, setSaved] = useState(false)
  const life = useRef({ live: true, saving: false }); useEffect(() => { life.current.live = true; return () => { life.current.live = false } }, [])
  const retry = useDirectorMutation((request: { operationId: string; exportId: string }) => api.retryDirectorExport(request), ['director_export_unavailable', 'director_export_not_retryable'])
  const cancel = useDirectorMutation((id: string) => api.cancelDirectorExport(id), ['director_export_unavailable'])
  const runRetry = async () => {
    try { const result = await retry.run(() => ({ operationId: crypto.randomUUID(), exportId: job.id })); if (life.current.live) setRetryAccepted(result.id); await refresh() }
    catch { /* The original accepted retry identity remains available on this card. */ }
  }
  const runCancel = async () => { try { await cancel.run(() => job.id); await refresh() } catch { /* Keep a retryable cancellation acknowledgement. */ } }
  const exportOriginal = async () => {
    if (life.current.saving) return
    life.current.saving = true; setSaving(true); setError(undefined)
    try { const result = await api.exportDirectorOriginal(job.id); if (life.current.live) setSaved(!result.cancelled) }
    catch (failure) { if (life.current.live) setError(directorCode(failure)) }
    finally { life.current.saving = false; if (life.current.live) setSaving(false) }
  }
  const active = directorIsJobActive(job.state), complete = job.state === 'completed'
  return <article className="director-job-card" data-export-id={job.id} data-state={job.state}>
    <div className="director-job-heading"><button type="button" className="director-job-thumbnail" data-focus-surface="content" disabled={!complete || !job.previewUrl} onClick={onPreview} aria-label={`${t('预览原件', 'Preview original')}: ${job.title}`}>{job.thumbnailUrl || job.kind === 'image' && job.previewUrl ? <img src={job.thumbnailUrl ?? job.previewUrl} alt="" loading="lazy" /> : job.kind === 'image' ? <Image size={26} /> : <Film size={26} />}</button><div><div className="director-job-title"><h3>{job.title}</h3><span>{directorJobState(job.state, language)} · {t('场景版本', 'Scene revision')} {job.sceneRevision}</span></div><div className="director-job-metadata"><small data-asset-metadata title={`${job.width} × ${job.height} · ${job.fps} fps · ${job.frameCount} ${t('帧', 'frames')} · ${job.durationSeconds.toFixed(3)} s · ${new Date(job.createdAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}`}>{directorMetadataLine(job, language)}</small></div></div></div>
    {active ? <div className="director-job-progress"><progress max={job.frameCount} value={job.completedFrames} aria-label={t('已渲染帧数', 'Rendered frames')} /><output>{job.completedFrames} / {job.frameCount}</output></div> : null}
    {job.errorCode ? <p className="director-help">{directorError(job.errorCode, language)} <code>{job.errorCode}</code></p> : null}
    <div className="director-inline-actions director-job-actions">
      {active || cancel.pending ? <button type="button" disabled={cancel.busy || job.state === 'publishing' && !cancel.pending} onClick={() => { void runCancel() }}><Square size={13} />{cancel.pending ? t('重试取消', 'Retry cancellation') : t('取消导出', 'Cancel export')}</button> : null}
      {['failed', 'interrupted', 'cancelled'].includes(job.state) && !retryAccepted ? <button type="button" disabled={retry.busy} onClick={() => { void runRetry() }}><RotateCcw size={13} />{retry.pending ? t('重试同一请求', 'Retry same request') : t('用冻结场景重试', 'Retry frozen scene')}</button> : null}
      {retryAccepted ? <span role="status" className="director-help"><Check size={13} />{t('重试任务已接受', 'Retry job accepted')}</span> : null}
      {complete ? <><button type="button" disabled={saving} onClick={() => { void exportOriginal() }}><Download size={14} />{saved ? t('再次导出原件', 'Export original again') : t('导出原件', 'Export original')}</button><button type="button" onClick={onReference}><Link2 size={14} />{t('引用到…', 'Reference in…')}</button></> : null}
    </div>
    {complete && <DirectorDelivery {...{api,job,language}} />}
    {complete ? <DirectorSourceActions api={api} exportId={job.id} language={language} onOpenScene={onOpenScene} /> : null}
    {error ?? retry.error ?? cancel.error ? <p role="alert" className="director-error">{directorError(error ?? retry.error ?? cancel.error, language)}</p> : null}
  </article>
}
function DirectorPreview({ job, language, onClose }: Readonly<{ job: DirectorExport; language: DirectorLanguage; onClose(): void }>) {
  const id = useId(), t = directorText(language), [failed, setFailed] = useState(false)
  return <ModalSurface open portal labelledBy={id} onClose={onClose} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog director-preview-dialog"><header className="director-dialog-header"><h2 id={id}>{job.title}</h2><button type="button" className="icon-button" aria-label={t('关闭预览', 'Close preview')} onClick={onClose}><X size={18} /></button></header><div className="director-preview-body">{job.kind === 'video' ? <video src={job.previewUrl} controls preload="metadata" onError={() => setFailed(true)} /> : <img src={job.previewUrl} alt={job.title} onError={() => setFailed(true)} />}{failed ? <p role="alert">{t('无法读取原件预览，请返回任务卡重试导出原件。', 'The original preview could not be read. Return to the job card to export the original.')}</p> : null}</div></ModalSurface>
}
