import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { StoryboardApi, StoryboardCell, StoryboardMediaSource } from '../../../../shared/workbench/storyboardContracts'
import { ComposerMaterialItem, ComposerMaterialStack, type ComposerMaterial } from '../../components/generation/ComposerMaterialStack'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'
import { ModalSurface } from '../../components/ModalSurface'
import './storyboard-media-cell.css'

/** Adopted body materials. Import and generation controls belong to the cell host. */
export function StoryboardMediaCell({ api, cell, language, onOpen, onRemoveSlot, readOnly = false }: Readonly<{
  api: StoryboardApi
  cell: StoryboardCell
  language: StoryboardLanguage
  onOpen(): Promise<void>
  onRemoveSlot?: ((slotId: string) => Promise<void>) | undefined
  readOnly?: boolean
}>) {
  const [previews, setPreviews] = useState<readonly Readonly<{ slotId: string; versionId: string; source: StoryboardMediaSource }>[]>([])
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<StoryboardMediaSource>()
  const [removing, setRemoving] = useState<string>()
  const [error, setError] = useState<string>()
  const anchor = useRef<HTMLDivElement>(null), titleId = useId(), t = storyboardText(language)
  const owner = `${cell.bookId}:${cell.cellId}`, currentOwner = useRef(owner)
  currentOwner.current = owner
  const removeButtons = useRef(new Map<string, HTMLButtonElement>())
  const pendingFocus = useRef<{ owner: string; id: string; next: string[] } | undefined>(undefined)
  const adopted = cell.value.kind === 'media' || cell.value.kind === 'motion' ? cell.value.slots : []
  const slots = adopted.slice().sort((a, b) => a.order - b.order)
  const adoptedKey = JSON.stringify(slots.map(slot => [slot.slotId, slot.selectedVersionId]))
  useEffect(() => {
    currentOwner.current = owner
    setRemoving(undefined); setError(undefined); setPreview(undefined)
    return () => { currentOwner.current = '' }
  }, [owner])
  // Only adopted metadata in the visible region is read; originals and historical bodies stay in Main.
  useEffect(() => {
    let live = true, started = false
    setFailed(false); setPreviews([])
    if (!adopted.some(slot => slot.selectedVersionId)) return
    const load = () => {
      if (started) return
      started = true
      void api.getStoryboardCellPreviews({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
        .then(value => { if (live) setPreviews(value) }).catch(() => { if (live) setFailed(true) })
    }
    if (typeof IntersectionObserver === 'undefined') load()
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { load(); observer?.disconnect() }
    }, { rootMargin: '240px' })
    if (anchor.current) observer?.observe(anchor.current)
    return () => { live = false; observer?.disconnect() }
  }, [api, cell.bookId, cell.rowId, cell.columnId, cell.cellId, cell.valueRevision, adoptedKey])
  const sources = new Map(slots.flatMap(slot => {
    const source = previews.find(preview => preview.slotId === slot.slotId && preview.versionId === slot.selectedVersionId)?.source
    return source ? [[slot.slotId, source] as const] : []
  }))
  const items: ComposerMaterial[] = slots.map((slot, index) => {
    const source = sources.get(slot.slotId)
    return { id: slot.slotId, label: source?.name ?? t('素材 ', 'Material ') + (index + 1),
      kind: source?.mediaKind === 'audio' || slot.role === 'reference_audio' ? 'Audio' : source?.mediaKind === 'video' || slot.role === 'reference_video' || cell.value.kind === 'motion' ? 'Video' : 'Image',
      ...(source?.previewUrl ? { previewUrl: source.previewUrl } : {}),
      ...(source && source.availability !== 'available' ? { unavailable: t('原件缺失／待恢复', 'Original missing / pending') } : {}) }
  })
  const editableSingle = !readOnly && items.length === 1
  const ids = items.map(item => item.id), idsKey = JSON.stringify(ids)
  useLayoutEffect(() => {
    const pending = pendingFocus.current
    if (!pending) return
    if (pending.owner !== owner) { pendingFocus.current = undefined; return }
    if (ids.includes(pending.id)) return
    if (removing) return
    pendingFocus.current = undefined
    const frame = requestAnimationFrame(() => {
      const target = pending.next.map(id => removeButtons.current.get(id)).find(button => button?.isConnected && !button.disabled)
        ?? anchor.current?.closest<HTMLElement>('[role="gridcell"]')
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [owner, idsKey, removing])
  const remove = async (slotId: string) => {
    if (readOnly || !onRemoveSlot || removing) return
    const captured = owner, index = ids.indexOf(slotId)
    pendingFocus.current = { owner, id: slotId, next: [...ids.slice(index + 1), ...ids.slice(0, index).reverse()] }
    setRemoving(slotId); setError(undefined)
    try { await onRemoveSlot(slotId) }
    catch (cause) { if (currentOwner.current === captured) { pendingFocus.current = undefined; setError(storyboardError(cause, language)) } }
    finally { if (currentOwner.current === captured) setRemoving(undefined) }
  }
  return <div ref={anchor} className="storyboard-media-cell storyboard-media-stack" onClick={event => {
    event.stopPropagation()
    if (readOnly || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return
    const button = event.target.closest('button')
    if (!button || button.classList.contains('composer-material-stack__trigger')) void onOpen()
  }}>
    {error ? <p role="alert" className="storyboard-error">{error}</p> : null}
    {failed ? <span className="storyboard-media-stack__notice">{t('预览暂不可读，内容仍保留', 'Preview unavailable; content is retained')}</span> : null}
    {items.length ? <ComposerMaterialStack items={items} chinese={language === 'zh'} popoverClassName="storyboard-cell-material-popover" renderItem={item => <ComposerMaterialItem
      item={item} showName={items.length > 1} disabled={Boolean(removing)}
      previewButtonProps={{
        'aria-label': editableSingle ? t('打开生成提示词：', 'Open generation prompt for ') + item.label : t('预览 ', 'Preview ') + item.label,
        title: editableSingle ? t('单击打开上传与生成面板，双击预览', 'Click to open upload and generation controls; double-click to preview') + ' · ' + item.label : t('预览 ', 'Preview ') + item.label,
        onClick: event => {
          event.stopPropagation()
          if (editableSingle) { if (event.detail < 2) void onOpen() }
          else setPreview(sources.get(item.id))
        },
        onDoubleClick: editableSingle ? event => { event.stopPropagation(); setPreview(sources.get(item.id)) } : undefined,
      }}
      removeLabel={t('移除素材 ', 'Remove material ') + item.label}
      removeRef={button => { if (button) removeButtons.current.set(item.id, button); else removeButtons.current.delete(item.id) }}
      {...(!readOnly && onRemoveSlot ? { onRemove: () => { void remove(item.id) } } : {})} />} />
      : readOnly ? <span className="storyboard-muted">—</span> : <button type="button" tabIndex={-1}
        aria-label={t('打开生成提示词', 'Open generation prompt')} className="storyboard-media-empty"
        onClick={() => { void onOpen() }}><Plus size={18} aria-hidden="true" /></button>}
    {preview ? <ModalSurface open portal labelledBy={titleId} onClose={() => setPreview(undefined)} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-reference-preview">
      <h3 id={titleId}>{preview.name}</h3>
      {preview.availability !== 'available' || !preview.previewUrl ? <p>{t('原件缺失／待恢复', 'Original missing / pending')}</p> :
        preview.mediaKind === 'image' ? <img src={preview.previewUrl} alt={preview.name} /> :
          preview.mediaKind === 'audio' ? <audio src={preview.previewUrl} aria-label={preview.name} controls preload="none" /> :
            <video src={preview.previewUrl} aria-label={preview.name} controls preload="metadata" />}
      <button type="button" onClick={() => setPreview(undefined)}>{t('关闭', 'Close')}</button>
    </ModalSurface> : null}
  </div>
}
