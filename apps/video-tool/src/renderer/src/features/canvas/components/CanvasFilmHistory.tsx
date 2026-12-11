import { useEffect, useState } from 'react'
import type { CanvasAvFilm, CanvasLocalMediaIpcApi, CanvasLocalMediaReceipt } from '../../../../../shared/ipc/canvasLocalMedia'
import { canvasAvBlocker } from '../../../workflow/canvasAvRoutes'
import { localMediaPreviews } from './canvasAssetLocalMedia'

type Lang = 'en' | 'zh'
type Target = { workflowId: string; nodeId: string }

export function useCanvasFilmHistory(api: CanvasLocalMediaIpcApi, { workflowId, nodeId }: Target, open: boolean) {
  const list = api.listCanvasAvFilms
  const [request, setRequest] = useState(0)
  const [snapshot, setSnapshot] = useState<{ request: number; films: readonly CanvasAvFilm[]; failed?: true }>()
  useEffect(() => {
    if (!open || !list) return
    let active = true
    void list({ workflowId, nodeId }).then(films => {
      if (active) setSnapshot({ request, films: films.filter(film => film.workflowId === workflowId && film.nodeId === nodeId) })
    }).catch(() => {
      if (active) setSnapshot(previous => ({ request, films: previous?.films ?? [], failed: true }))
    })
    return () => { active = false }
  }, [open, list, workflowId, nodeId, request])
  const initialReadPending = Boolean(list && !snapshot)
  return {
    available: Boolean(list), films: snapshot?.films, failed: snapshot?.failed,
    initialReadPending, refreshing: Boolean(list && snapshot?.request !== request),
    refresh: () => setRequest(value => value + 1),
  }
}

export function canvasFilmReceiptStatus(receipt: CanvasLocalMediaReceipt, language: Lang) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  return canvasAvBlocker(receipt.errorCode, language) ?? (receipt.state === 'succeeded'
    ? (receipt.current === false ? t('Film from earlier inputs or revision', '成片来自之前的输入或版本') : t('Film ready', '成片已就绪'))
    : receipt.state === 'running' ? t('Running', '正在执行')
    : receipt.state === 'cancelled' ? t('Cancelled', '已取消')
    : receipt.state === 'unknown' ? t('Receipt unknown', '回执未知')
    : t('Film render failed', '成片渲染失败'))
}

export function CanvasFilmResult({ api, film, language, disabled, showStatus, ownFilm }:
  { api: CanvasLocalMediaIpcApi; film: CanvasLocalMediaReceipt; language: Lang; disabled: boolean; showStatus?: boolean; ownFilm: boolean }) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const video = localMediaPreviews(film).find(item => item.role === 'video')
  const [previewFailed, setPreviewFailed] = useState(false)
  const [exportState, setExportState] = useState<'idle' | 'pending' | 'exported' | 'failed'>('idle')
  const exportFilm = api.exportCanvasAvFilm
  return <div className="canvas-av-result">
    {showStatus && <p>{canvasFilmReceiptStatus(film, language)}</p>}
    {video && !previewFailed && <video controls playsInline preload="metadata" src={video.previewUrl}
      aria-label={t('Film preview', '成片预览')} onError={() => setPreviewFailed(true)} />}
    {film.state === 'succeeded' && (!video || previewFailed) && <p>{t('The film preview is unavailable.', '成片预览不可用。')}</p>}
    {film.state === 'succeeded' && exportFilm && <button type="button" className="secondary-button" disabled={disabled || exportState === 'pending'}
      onClick={async () => {
        setExportState('pending')
        try {
          const { workflowId, nodeId, operationId } = film
          const result = await exportFilm({ workflowId, nodeId, operationId })
          setExportState(result.cancelled ? 'idle' : 'exported')
        } catch { setExportState('failed') }
      }}>{t('Export film', '导出成片')}</button>}
    {exportState === 'exported' && <p role="status">{t('Film exported.', '成片已导出。')}</p>}
    {exportState === 'failed' && <p role="alert">{t('Could not export this film. Check that its original is available and try again.', '无法导出此成片。请确认原件可用后重试。')}</p>}
    {!ownFilm && <small>{t('Read-only job', '只读任务')}</small>}
  </div>
}

export function CanvasFilmHistory({ api, history, language, disabled, activeId }:
  { api: CanvasLocalMediaIpcApi; history: ReturnType<typeof useCanvasFilmHistory>; language: Lang; disabled: boolean; activeId?: string | undefined }) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const others = history.films?.filter(film => film.operationId !== activeId) ?? []
  const latest = others[0]
  const [expandedId, setExpandedId] = useState<string>()
  if (!history.available) return null
  const row = (film: CanvasAvFilm) => {
    const visible = (expandedId ?? latest?.operationId) === film.operationId
    const title = film.name ?? t('Unnamed film', '未命名成片')
    return <li key={film.operationId}>
      <button type="button" className="secondary-button" aria-expanded={visible}
        onClick={() => setExpandedId(visible ? '' : film.operationId)}>
        {title}{film.ownedByHuman !== true && ` · ${t('Read-only', '只读')}`}
      </button>
      {visible ? <CanvasFilmResult api={api} film={film} language={language} disabled={disabled} showStatus ownFilm={film.ownedByHuman === true} />
        : <small>{canvasFilmReceiptStatus(film, language)}</small>}
    </li>
  }
  return <section className="canvas-av-history" aria-label={t('Film history', '成片记录')}>
    <div className="canvas-local-media-recipe__actions">
      <strong>{t('Film history', '成片记录')}</strong>
      <button type="button" className="secondary-button" disabled={history.refreshing} onClick={history.refresh}>
        {t('Refresh films', '刷新成片记录')}
      </button>
    </div>
    {history.refreshing && <p role="status">{t('Checking film history…', '正在查询成片记录…')}</p>}
    {history.failed && <p role="status">{t('Could not load film history.', '无法读取成片记录。')}</p>}
    {latest && <ul>{others.map(row)}</ul>}
    {!latest && !history.refreshing && !history.failed && <p>{t('No other films for this output.', '此输出暂无其他成片。')}</p>}
  </section>
}
