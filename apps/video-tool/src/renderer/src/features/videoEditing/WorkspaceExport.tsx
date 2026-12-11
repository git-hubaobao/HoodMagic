import { useEffect, useRef, useState } from 'react'
import { formatTime, sequenceEnd } from './workspaceTimelineModel'
import { DEFAULT_EDIT_SETTINGS } from '@hoodmagic/video-core'
import type { EditProject, EditProjectExportJob, EditProjectExportRequest, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'

export function WorkspaceExport({ api, project, disabled, language }: { api: EditProjectIpcApi; project: EditProject; disabled: boolean; language: 'en' | 'zh' }) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [open, setOpen] = useState(false)
  const [subtitleMode, setSubtitleMode] = useState<NonNullable<EditProjectExportRequest['subtitleMode']>>('soft')
  const [job, setJob] = useState<EditProjectExportJob>()
  const [working, setWorking] = useState(false)
  const dispatching = useRef(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [pollVersion, setPollVersion] = useState(0)
  const [checking, setChecking] = useState(Boolean(api.getLatestEditProjectExport))
  const settings = project.sequence.settings ?? DEFAULT_EDIT_SETTINGS
  const rendering = job?.status === 'rendering'
  const hasPicture = project.sequence.tracks.some(track => track.kind === 'video' && track.clips.length)
  useEffect(() => {
    let live = true
    if (!api.getLatestEditProjectExport) return
    setChecking(true)
    void api.getLatestEditProjectExport(project.id).then(result => {
      if (live && result?.editProjectId === project.id) setJob(result)
    }).catch(reason => { if (live) setError(String(reason)) }).finally(() => { if (live) setChecking(false) })
    return () => { live = false }
  }, [api, project.id])
  const jobId = job?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: Check job restarts polling after a transport failure.
  useEffect(() => {
    if (!rendering || !jobId || !api.getEditProjectExport) return
    const getJob = api.getEditProjectExport
    const requestedJob = jobId
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const next = await getJob({ editProjectId: project.id, jobId: requestedJob })
        if (!live || next.id !== jobId || next.editProjectId !== project.id) return
        setJob(current => current?.id === next.id && current.status === 'rendering' ? next : current)
        if (next.status === 'rendering') timer = setTimeout(() => { void check() }, 400)
      } catch (reason) { if (live) setError(String(reason)) }
    }
    timer = setTimeout(() => { void check() }, 400)
    return () => { live = false; clearTimeout(timer) }
  }, [api, jobId, project.id, rendering, pollVersion])
  const begin = async () => {
    if (disabled || dispatching.current || checking || rendering || !hasPicture) return
    dispatching.current = true
    const request = { editProjectId: project.id, expectedRevision: project.revision, subtitleMode, ...settings }
    setWorking(true); setError(''); setStatus('')
    try {
      if (api.startEditProjectExport) {
        const result = await api.startEditProjectExport(request)
        if (!result.cancelled) {
          if (result.job.editProjectId !== project.id || result.job.revision !== request.expectedRevision) throw Error('edit_project_export_revision_mismatch')
          setJob(result.job)
        }
      } else {
        const result = await api.exportEditProject(request)
        if (!result.cancelled) {
          if (result.revision !== request.expectedRevision) throw Error('edit_project_export_revision_mismatch')
          setStatus(t(`Exported ${result.fileName}`, `已导出 ${result.fileName}`))
        }
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { dispatching.current = false; setWorking(false) }
  }
  const cancel = async () => {
    if (!job || dispatching.current || !api.cancelEditProjectExport) return
    dispatching.current = true
    setWorking(true); setError('')
    try {
      const result = await api.cancelEditProjectExport({ editProjectId: project.id, jobId: job.id })
      if (result.id === job.id && result.editProjectId === project.id) setJob(result)
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { dispatching.current = false; setWorking(false) }
  }
  return <div className="ve-export">
    <button className={hasPicture ? 've-primary' : undefined} type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{rendering ? t('Exporting…', '正在导出…') : t('Export MP4', '导出 MP4')}</button>
    {open && <section className="ve-popover" aria-label={t('MP4 export', '导出 MP4')} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.stopPropagation(); event.currentTarget.parentElement?.querySelector('button')?.focus(); setOpen(false) } }}>
      <h3>{t('Export MP4', '导出 MP4')}</h3>
      {rendering && job ? <span>{job.fileName}</span> : <>
        <span>{project.name} · {settings.width} × {settings.height} · {(settings.frameRate.numerator / settings.frameRate.denominator).toFixed(3).replace(/\.?0+$/u, '')} fps · {formatTime(sequenceEnd(project.sequence))}</span>
        <small>{t(`Revision to export: ${project.revision}`, `将导出修订 ${project.revision}`)}</small>
      </>}
      {!rendering && <label>{t('Subtitles', '字幕')} <select value={subtitleMode} disabled={rendering || working} onChange={event => setSubtitleMode(event.target.value as typeof subtitleMode)}>
        <option value="soft">{t('Selectable subtitles', '可开关软字幕')}</option><option value="burn">{t('Burn into video', '烧录到画面')}</option><option value="none">{t('No subtitles', '不导出字幕')}</option>
      </select></label>}
      {!rendering && <small>{t('The save dialog chooses the destination. Later edits do not affect the export.', '在保存对话框选择位置。之后的剪辑不会改变本次导出。')}</small>}
      {rendering && job && <><progress aria-label={t('Export progress', '导出进度')} max={1} value={job.progress} /><span>{`${Math.round(job.progress * 100)}% · ${t('Revision', '修订')} ${job.revision}`}</span>
        {api.cancelEditProjectExport && <button type="button" disabled={working} onClick={() => { void cancel() }}>{t('Cancel export', '取消导出')}</button>}</>}
      {!rendering && <button type="button" className="ve-primary" disabled={working || checking || disabled || !hasPicture} onClick={() => { void begin() }}>{t('Choose location and export', '选择位置并导出')}</button>}
      {!hasPicture && <small>{t('Add a picture clip before exporting.', '请先添加画面片段。')}</small>}
      {working && !rendering && <output>{t('Waiting for export…', '正在等待导出…')}</output>}
      {(status || job?.status === 'complete') && <output>{status || t(`Exported ${job?.fileName}`, `已导出 ${job?.fileName}`)}</output>}
      {job && !rendering && <small>{t(`Last job: revision ${job.revision}`, `上次任务：修订 ${job.revision}`)}</small>}
      {job?.status === 'cancelled' && <output>{t('Export cancelled.', '已取消导出。')}</output>}
      {(error || job?.status === 'failed' || job?.status === 'interrupted') && <div role="alert">{error || job?.error || t('Export did not complete.', '导出未完成。')}
        {error && rendering && <button type="button" onClick={() => { setError(''); setPollVersion(value => value + 1) }}>{t('Check job', '核对任务')}</button>}</div>}
    </section>}
  </div>
}
