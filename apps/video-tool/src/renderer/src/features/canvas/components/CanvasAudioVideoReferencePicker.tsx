import type { AssetItem } from '@hoodmagic/video-core'
import { Film, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../../shared/video'
import { ModalSurface } from '../../../components/ModalSurface'
import { assetSelectionDisabledReason } from '../../../components/assets/assetDisplay'
import type { CanvasAudioVideoReferenceIntent } from '../application/canvasAudioVideoReferenceIntent'
import './canvas-audio-video-reference.css'

/** The picker imports locally; only the Canvas command handler can bind the chosen original. */
export function CanvasAudioVideoReferencePicker({ api, language, intent, initialFile, isCurrent, onUpload, onCommit, onClose }: Readonly<{
  api: VideoToolApi
  language: 'zh' | 'en'
  intent: CanvasAudioVideoReferenceIntent
  initialFile?: File
  isCurrent(): boolean
  onUpload(file: File): Promise<AssetItem | undefined>
  onCommit(asset: AssetItem, intent: CanvasAudioVideoReferenceIntent, selectionIsCurrent: () => boolean): Promise<boolean>
  onClose(): void
}>) {
  const titleId = useId(), searchRef = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<readonly AssetItem[]>([]), [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [retryAsset, setRetryAsset] = useState<AssetItem>()
  const lifetime = useRef({ active: true, started: false, busy: false })
  const current = () => lifetime.current.active && isCurrent()
  const failureLabel = (cause: unknown) => cause instanceof Error && cause.message ? cause.message : language === 'zh' ? '无法添加视频，请重试。' : 'Unable to add the video. Try again.'
  const commit = async (asset: AssetItem) => {
    if (!current()) throw Error(language === 'zh' ? '目标输入已变化，请重新选择视频。' : 'The target input changed. Choose the video again.')
    const reason = assetSelectionDisabledReason(asset, language)
    if (asset.assetType !== 'Video' || reason) throw Error(reason || (language === 'zh' ? '请选择有效视频原件。' : 'Choose an available original video.'))
    setRetryAsset(asset)
    const accepted = await onCommit(asset, intent, current)
    if (!lifetime.current.active) return
    if (!accepted) throw Error(language === 'zh' ? '目标已变化或上一项操作刚完成。原引用已保留，请检查画板后重新选择。' : 'The target changed or an earlier operation just completed. Check the Canvas and choose again.')
    onClose()
  }
  const run = async (action: () => Promise<void>) => {
    if (lifetime.current.busy || !current()) return
    lifetime.current.busy = true; setBusy(true); setError('')
    try { await action() }
    catch (cause) { if (lifetime.current.active) setError(failureLabel(cause)) }
    finally { lifetime.current.busy = false; if (lifetime.current.active) setBusy(false) }
  }
  const refresh = async () => {
    setLoading(true)
    try {
      const result = await api.listAssets({ libraryKind: 'all' })
      if (current()) setItems(result.items.filter((asset) => asset.assetType === 'Video'))
    } catch (cause) { if (current()) setError(failureLabel(cause)) }
    finally { if (lifetime.current.active) setLoading(false) }
  }
  useEffect(() => {
    lifetime.current.active = true
    void refresh()
    if (initialFile && !lifetime.current.started) {
      lifetime.current.started = true
      void run(async () => {
        const asset = await onUpload(initialFile)
        if (!current()) return
        if (!asset) { onClose(); return }
        await commit(asset)
      })
    }
    return () => { lifetime.current.active = false }
  }, [api])
  const title = language === 'zh' ? intent.replaceEdgeId ? '替换视频' : '添加视频' : intent.replaceEdgeId ? 'Replace video' : 'Add video'
  const filtered = items.filter((item) => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={searchRef} backdropClassName="modal-backdrop" surfaceClassName="canvas-audio-video-dialog" onClose={onClose}>
    <header><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label={language === 'zh' ? '关闭' : 'Close'} onClick={onClose}><X size={18} /></button></header>
    <input ref={searchRef} className="canvas-audio-video-search" value={search} aria-label={language === 'zh' ? '搜索视频素材' : 'Search video materials'} placeholder={language === 'zh' ? '搜索视频素材' : 'Search video materials'} onChange={(event) => setSearch(event.target.value)} />
    {busy ? <p role="status">{language === 'zh' ? '正在准备视频…' : 'Preparing video…'}</p> : null}
    {error ? <div className="canvas-audio-video-error" role="alert"><p>{error}</p>{retryAsset ? <button type="button" className="ghost-button" disabled={busy} onClick={() => void run(() => commit(retryAsset))}>{language === 'zh' ? '重试此视频' : 'Retry this video'}</button> : null}</div> : null}
    <div className="canvas-audio-video-list" aria-busy={loading || busy}>
      {filtered.map((asset) => {
        const reason = assetSelectionDisabledReason(asset, language)
        return <button key={asset.id} type="button" className="canvas-audio-video-choice" title={reason || asset.name} disabled={busy || Boolean(reason)} onClick={() => void run(() => commit(asset))}>
          <Film size={24} aria-hidden="true" /><span><strong>{asset.name}</strong>{reason ? <small>{reason}</small> : null}</span>
        </button>
      })}
      {!loading && !filtered.length ? <p>{language === 'zh' ? '暂无可用视频素材。' : 'No video materials available.'}</p> : null}
    </div>
    <footer><button type="button" className="ghost-button" disabled={loading || busy} onClick={() => void refresh()}>{language === 'zh' ? '刷新素材' : 'Refresh materials'}</button><button type="button" className="secondary-button" onClick={onClose}>{language === 'zh' ? '取消' : 'Cancel'}</button></footer>
  </ModalSurface>
}
