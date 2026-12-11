import { useEffect, useId, useRef, useState } from 'react'
import { ImagePlus, Upload, X } from 'lucide-react'
import type { DirectorAddTexture, DirectorAssetReference } from '../../../../shared/workbench/director'
import type { LibraryImportRequest, LibraryPage } from '../../../../shared/workbench/libraryContracts'
import type { VideoToolApi } from '../../../../shared/video'
import { libraryMetadataLine } from '../../../../shared/assetMetadata'
import { ModalSurface } from '../../components/ModalSurface'
import { directorCode, directorError, directorRequest, directorText, type DirectorLanguage } from './directorUi'
import { useDirectorMutation } from './useDirectorMutation'

export function DirectorTextureDialog({ api, sceneId, language, onClose, onChoose }: Readonly<{
  api: Pick<VideoToolApi, 'listWorkbenchLibrary' | 'importDirectorTexture' | 'importWorkbenchLibrary' | 'onWorkbenchLibraryChanged'>
  sceneId: string; language: DirectorLanguage; onClose(): void; onChoose(asset: DirectorAssetReference, dimensions?: Readonly<{ width: number; height: number }>): void
}>) {
  const titleId = useId(), searchRef = useRef<HTMLInputElement>(null), t = directorText(language)
  const [search, setSearch] = useState(''), [page, setPage] = useState<LibraryPage>(), [loading, setLoading] = useState(false), [error, setError] = useState<string>(), [notice, setNotice] = useState('')
  const life = useRef({ live: true, epoch: 0 }), pending = useRef<DirectorAddTexture | undefined>(undefined)
  const selectedDimensions = useRef<Readonly<{ width: number; height: number }> | undefined>(undefined)
  const texture = useDirectorMutation((request: DirectorAddTexture) => api.importDirectorTexture(request), ['director_texture_selection_changed', 'director_asset_invalid', 'director_scene_unavailable', 'director_texture_memory_limit'])
  const importer = useDirectorMutation((request: LibraryImportRequest) => api.importWorkbenchLibrary(request), ['director_input_invalid'])
  const load = async (more = false) => {
    if (more && (!page?.nextCursor || loading)) return
    const epoch = ++life.current.epoch; setLoading(true); setError(undefined)
    try {
      const next = await directorRequest(api.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'image', recursive: true, search, limit: 60, ...(more && page?.nextCursor ? { cursor: page.nextCursor } : {}) }))
      if (life.current.live && epoch === life.current.epoch) setPage(more && page ? { ...next, items: [...page.items, ...next.items] } : next)
    } catch (failure) { if (life.current.live && epoch === life.current.epoch) setError(directorCode(failure)) }
    finally { if (life.current.live && epoch === life.current.epoch) setLoading(false) }
  }
  useEffect(() => {
    life.current.live = true
    const timer = setTimeout(() => { void load() }, 180)
    const stop = api.onWorkbenchLibraryChanged(() => { void load() })
    return () => { clearTimeout(timer); stop(); life.current.live = false; life.current.epoch += 1 }
  }, [search])
  const choose = async (item?: LibraryPage['items'][number]) => {
    if (texture.busy || importer.busy) return
    if (item && !texture.pending) {
      pending.current = { sceneId, entryId: item.entry.id, placementId: item.placement.id, expectedEntryRevision: item.entry.revision }
      selectedDimensions.current = item.entry.width && item.entry.height ? { width: item.entry.width, height: item.entry.height } : undefined
    }
    if (!pending.current) return
    try {
      const reference = await texture.run(() => pending.current!)
      if (life.current.live) { onChoose(reference, selectedDimensions.current); onClose() }
    } catch (failure) { if (life.current.live) setError(directorCode(failure)) }
  }
  const importing = async () => {
    try {
      const batch = await importer.run(() => ({ operationId: crypto.randomUUID(), target: { scope: { kind: 'local' }, folderId: null }, source: { kind: 'native_picker' } }))
      if (life.current.live) { if (batch) setNotice(t('导入任务已接受，图片完成后会出现在这里。逐项结果可在素材库查看。', 'Import accepted. Images appear here as they finish; per-file results remain available in the library.')); await load() }
    } catch { /* Retry keeps the accepted import identity. */ }
  }
  const canClose = texture.canClose() && importer.canClose()
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={searchRef} onClose={() => { if (texture.canClose() && importer.canClose()) onClose() }} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog director-texture-dialog">
    <header className="director-dialog-header"><h2 id={titleId}>{t('选择图片原件', 'Choose an image original')}</h2><button type="button" className="icon-button" aria-label={t('关闭', 'Close')} disabled={!canClose} onClick={onClose}><X size={18} /></button></header>
    <div className="director-dialog-body"><p className="director-help">{t('使用本地 PNG、JPEG 或 WebP。单图小于 16 MiB、最长边不超过 4096 像素。', 'Use a local PNG, JPEG or WebP smaller than 16 MiB and no larger than 4096 pixels per side.')}</p>
      <div className="director-inline-actions"><input className="director-search" ref={searchRef} value={search} maxLength={500} aria-label={t('搜索本地图片', 'Search local images')} placeholder={t('搜索本地图片', 'Search local images')} disabled={texture.pending} onChange={(event) => setSearch(event.target.value)} /><button type="button" disabled={texture.pending || importer.busy} onClick={() => { void importing() }}><Upload size={14} />{importer.pending ? t('重试导入', 'Retry import') : t('导入图片', 'Import images')}</button></div>
      {notice ? <p role="status" className="director-help">{notice}</p> : null}
      {error ?? texture.error ?? importer.error ? <p role="alert" className="director-error">{directorError(error ?? texture.error ?? importer.error, language)}</p> : null}
      {loading && !page ? <p role="status">{t('正在读取素材…', 'Loading materials…')}</p> : null}
      <div className="director-texture-list">{page?.items.map((item) => <button key={item.placement.id} type="button" disabled={texture.pending || importer.busy || item.entry.availability !== 'available' || !['image/png', 'image/jpeg', 'image/webp'].includes(item.entry.mimeType ?? '')} onClick={() => { void choose(item) }}>{item.entry.previewUrl ? <img src={item.entry.previewUrl} loading="lazy" alt="" /> : <ImagePlus size={30} />}<strong>{item.entry.title}</strong><small data-asset-metadata>{libraryMetadataLine(item, language)}</small></button>)}</div>
      {!loading && page?.items.length === 0 ? <p className="director-help">{t('没有匹配的本地图片。可先导入图片，再选择为场景背景。', 'No matching local images. Import an image, then select it as a scene background.')}</p> : null}
      {page?.nextCursor ? <button type="button" disabled={loading || texture.pending} onClick={() => { void load(true) }}>{t('载入更多', 'Load more')}</button> : null}
    </div>
    <footer className="director-dialog-footer"><button type="button" disabled={!canClose} onClick={onClose}>{t('取消', 'Cancel')}</button><button type="button" disabled={loading || texture.pending || importer.pending} onClick={() => { void load() }}>{t('刷新图片', 'Refresh images')}</button>{texture.pending ? <button type="button" className="primary-button" disabled={texture.busy} onClick={() => { void choose() }}><span className="action-label">{t('重试同一图片', 'Retry same image')}</span></button> : null}</footer>
  </ModalSurface>
}
