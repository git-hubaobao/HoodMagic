import { useEffect, useRef, useState } from 'react'
import type { AssetItem } from '@hoodmagic/video-core'
import type { LibraryPreview, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { AssetPreviewDetails } from '../../components/assets/AssetPreviewDetails'
import type { LibrarySelectionItem } from './librarySelectionCatalog'

/** The compact editors reuse Canvas players; Main resolves an original only after Preview. */
export function LibrarySelectionPreview({ api, item, language }: Readonly<{
  api: Pick<WorkbenchLibraryApi, 'previewWorkbenchLibrary'>
  item: LibrarySelectionItem
  language: 'zh' | 'en'
}>) {
  const lifetime = useRef(true)
  const [preview, setPreview] = useState<LibraryPreview>(), [loading, setLoading] = useState(false), [error, setError] = useState(false)
  useEffect(() => { lifetime.current = true; return () => { lifetime.current = false } }, [])
  const show = async () => {
    if (loading) return
    setLoading(true); setError(false)
    try {
      const value = await api.previewWorkbenchLibrary(item.entry.id, item.placement.id)
      if (lifetime.current) { if (value.text === undefined && !value.mediaUrl) setError(true); else setPreview(value) }
    } catch { if (lifetime.current) setError(true) }
    finally { if (lifetime.current) setLoading(false) }
  }
  if (preview?.mediaUrl && ['image', 'video', 'audio'].includes(preview.kind)) {
    const asset: AssetItem = { id: item.placement.id, name: item.entry.title, status: 'Active', assetType: preview.kind === 'image' ? 'Image' : preview.kind === 'video' ? 'Video' : 'Audio', assetUrl: preview.mediaUrl, url: preview.mediaUrl, originalAvailability: 'available' }
    return <AssetPreviewDetails asset={asset} language={language} initiallyOpen />
  }
  return <div className="canvas-asset-preview-detail">
    <button type="button" disabled={loading} aria-expanded={Boolean(preview)} onClick={() => { void show() }}>{language === 'zh' ? '预览' : 'Preview'} · {item.entry.title}</button>
    {loading ? <output>{language === 'zh' ? '加载中…' : 'Loading…'}</output> : error ? <output role="alert">{language === 'zh' ? '预览暂不可用，请重试。' : 'Preview unavailable. Retry.'}</output> : preview?.text !== undefined ? <pre>{preview.text}</pre> : null}
  </div>
}
