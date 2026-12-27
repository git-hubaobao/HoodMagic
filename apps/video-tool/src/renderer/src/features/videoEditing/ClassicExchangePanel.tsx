import { useRef, useState } from 'react'
import type { ClassicExchangeResult, EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { formatTime } from './workspaceTimelineModel'

export type ClassicReview = Extract<ClassicExchangeResult, { status: 'review' }>
export function ClassicExchangePanel({ api, project, disabled, language, onClassicChange }: {
  onClassicChange: (review: ClassicReview) => Promise<void>
  api: EditProjectIpcApi
  project: EditProject
  disabled: boolean
  language: 'en' | 'zh'
}) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [review, setReview] = useState<ClassicReview>()
  const [working, setWorking] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const dispatching = useRef(false)
  const exchange = async (action: 'export' | 'inspect' | 'confirm') => {
    if (disabled || dispatching.current || !api.exchangeClassicEdit) return
    dispatching.current = true
    setWorking(true); setError(''); setStatus(''); setReview(undefined)
    try {
      if (action === 'confirm') {
        if (!review || review.revision !== project.revision) return
        await onClassicChange(review)
        setStatus(t('Applied to the timeline. Undo is available.', '已更新到时间线，可撤销。'))
        return
      }
      const result = await api.exchangeClassicEdit({ action, editProjectId: project.id, expectedRevision: project.revision })
      if (result.status === 'review') setReview(result)
      if (result.status === 'unchanged') setStatus(t('No timeline changes.', '时间线没有变化。'))
      if (result.status === 'exported') setStatus(t(
        `Exported revision ${result.revision} with ${result.mediaCount} originals.`,
        `已导出修订 ${result.revision} 和 ${result.mediaCount} 份原件。`))
    } catch (reason) {
      const message = String(reason)
      if (action === 'confirm') setError(t('Check the edit status before proceeding.', '请先核对时间线保存状态。'))
      else if (/stale_project|manifest/.test(message)) setError(t('The project, revision or media list changed.', '工程、修订或媒体清单不匹配。'))
      else if (/media_changed|original_missing/.test(message)) setError(t('An original is missing or has changed.', '媒体原件缺失或已变化。'))
      else if (/location|destination/.test(message)) setError(t('Choose a new .hoodclassic file outside app storage.', '请在应用目录外选择新的 .hoodclassic 文件。'))
      else setError(t('Unsupported timeline, media or returned edit. The project is unchanged.', '时间线、媒体或回传修改不兼容，原工程未变。'))
    } finally { dispatching.current = false; setWorking(false) }
  }
  const describeChange = (change: ClassicReview['change']) => {
    const tracks = project.sequence.tracks
    if (change.kind === 'mute') {
      const track = tracks.find(candidate => candidate.id === change.trackId)
      const number = tracks.filter(candidate => candidate.kind === track?.kind).findIndex(item => item.id === change.trackId) + 1
      return t(change.muted ? 'Mute' : 'Unmute', change.muted ? '静音' : '取消静音') + ' · ' +
        (track?.kind === 'video' ? t('Video', '画面') : t('Audio', '音频')) + ' ' + number
    }
    const clip = tracks.flatMap(track => track.clips).find(item => item.id === change.clipId)
    const name = project.assets?.find(asset => asset.id === clip?.source.assetId)?.name
    return [name, t('Source out point', '原件出点'), (clip ? formatTime(clip.outMs) + ' → ' : '') + formatTime(change.outMs)].filter(Boolean).join(' · ')
  }
  return <details className="ve-classic">
    <summary>{t('OpenCut Classic exchange', 'OpenCut Classic 交换')}</summary>
    <small>{t('The HoodMagic package includes original media used on the timeline. Silent MP4, WAV and plain captions only. Caption layout may differ.', 'HoodMagic 交换包包含时间线使用的媒体原件。仅支持无声 MP4、WAV 和普通字幕，字幕排版可能不同。')}</small>
    <div>
      <button type="button" disabled={working || disabled} onClick={() => void exchange('export')}>{t('Export copy…', '导出副本…')}</button>
      <button type="button" disabled={working || disabled} onClick={() => void exchange('inspect')}>{t('Check returned file…', '检查回传文件…')}</button>
    </div>
    <small>{t('One track mute change or one end trim per round trip.', '每次可采用一次轨道静音切换或单个片段的尾部裁切。')}</small>
    {review && review.revision !== project.revision && <p>{t('Revision changed. Check the file again.', '修订已变化，请重新检查回传文件。')}</p>}
    {review && review.revision === project.revision && <div>
      <p>{describeChange(review.change)}</p>
      <button type="button" onClick={() => setReview(undefined)}>{t('Discard', '放弃')}</button>
      <button type="button" className="ve-primary" disabled={working || disabled} onClick={() => void exchange('confirm')}>{t('Apply to timeline', '确认采用')}</button>
    </div>}
    {working && <output>{t('Working…', '正在处理…')}</output>}
    {status && <output>{status}</output>}
    {error && <div role="alert">{error}</div>}
  </details>
}
