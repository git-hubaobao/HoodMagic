import { Plus } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { StoryboardApi, StoryboardCell, StoryboardCellDraft, StoryboardDocument, StoryboardMediaSource } from '../../../../shared/workbench/storyboardContracts'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { ActionMenu } from '../../components/ActionMenu'
import { ModalSurface } from '../../components/ModalSurface'
import { ComposerMaterialStack, ComposerMaterialItem, type ComposerMaterial } from '../../components/generation/ComposerMaterialStack'
import { storyboardText, type StoryboardLanguage } from './storyboardUi'

/** Only the draft is changed here. Cell contents and source originals keep their identities. */
export function StoryboardDraftReferences({ api, cell, document, language, model, disabled, pendingImport,
  onImport, onLibrary, onChange, mediaKind, hideAdd=false }: {
  api: StoryboardApi
  cell: StoryboardCell
  document: StoryboardDocument
  language: StoryboardLanguage
  model?: RendererGenerationRuntimeModelDto | undefined
  disabled: boolean
  mediaKind?: 'text' | 'image' | 'video' | 'audio' | undefined
  pendingImport: boolean
  hideAdd?:boolean | undefined
  onImport(kind: 'image' | 'video' | 'audio' | 'file'): void
  onLibrary(): void
  onChange(draft: StoryboardCellDraft): void
}) {
  const t = storyboardText(language), titleId = useId()
  const [previews, setPreviews] = useState<readonly { referenceId: string; source: StoryboardMediaSource }[]>([])
  const [preview, setPreview] = useState<{ referenceId: string; source: StoryboardMediaSource }>()
  const [textPreview, setTextPreview] = useState<{ title: string; text: string }>()
  const root = useRef<HTMLDivElement>(null), removeButtons = useRef(new Map<string, HTMLButtonElement>())
  const pendingFocus = useRef<{ owner: string; id: string; next: string[] } | undefined>(undefined)
  const owner = `${cell.bookId}:${cell.cellId}`
  useEffect(() => {
    let live = true
    setPreviews([])
    setPreview(undefined)
    setTextPreview(undefined)
    void (async () => {
      const result = typeof api.getStoryboardDraftReferencePreviews === 'function' ? [...await api.getStoryboardDraftReferencePreviews({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })] : []
      if (typeof api.getStoryboardCellPreviews === 'function') {
        const sourceCells = document.cells.filter(source => (source.value.kind === 'media' || source.value.kind === 'motion') &&
          (source.value.slots.some(slot => cell.draft.mediaSelections.includes(slot.slotId)) || cell.draft.references?.some(reference => reference.source.kind === 'storyboard_media' && reference.source.cellId === source.cellId)))
        const sources = await Promise.all(sourceCells.map(async source => ({ cell: source, previews: await api.getStoryboardCellPreviews({ bookId: source.bookId, rowId: source.rowId, columnId: source.columnId, cellId: source.cellId }) })))
        for (const source of sources) for (const preview of source.previews) {
          if (cell.draft.mediaSelections.includes(preview.slotId)) result.push({ referenceId: 'slot:' + preview.slotId, source: preview.source })
          for (const reference of cell.draft.references ?? []) if (reference.source.kind === 'storyboard_media' && reference.source.cellId === source.cell.cellId && reference.source.slotId === preview.slotId)
            result.push({ referenceId: reference.referenceId, source: preview.source })
        }
      }
      if (live) setPreviews(result)
    })().catch(() => {})
    return () => { live = false }
  }, [api, cell.bookId, cell.rowId, cell.columnId, cell.cellId, cell.draft.mediaSelections, cell.draft.references, document.cells])
  const labelForCell = (cellId: string) => {
    const source = document.cells.find(source => source.cellId === cellId)
    return source ? `${document.rows.find(row => row.rowId === source.rowId)?.shotNumber ?? ''} · ${document.columns.find(column => column.columnId === source.columnId)?.title ?? ''}` : t('来源不可用', 'Source unavailable')
  }
  const items: ComposerMaterial[] = [...cell.draft.references ?? []].sort((a, b) => a.order - b.order).map(reference => {
    const source = reference.source, resolved = previews.find(item => item.referenceId === reference.referenceId)?.source
    const sourceCell = 'cellId' in source ? document.cells.find(cell => cell.cellId === source.cellId) : undefined
    const sourceColumn = sourceCell && document.columns.find(column => column.columnId === sourceCell.columnId)
    const media = resolved?.mediaKind ?? ('mediaKind' in source ? source.mediaKind : sourceColumn?.kind)
    return { id: reference.referenceId,
      kind: source.kind === 'storyboard_context'||source.kind==='document' ? 'Text' : media === 'video' ? 'Video' : media === 'audio' ? 'Audio' : 'Image',
      label: 'name' in source ? source.name : labelForCell(source.cellId),
      ...(resolved?.previewUrl ? { previewUrl: resolved.previewUrl } : {}),
      ...(resolved && resolved.availability !== 'available' ? { unavailable: t('原件缺失／待恢复', 'Original missing / pending') } : {}) }
  })
  for (const cellId of cell.draft.contextSelections) items.push({ id: 'context:' + cellId, kind: 'Text', label: labelForCell(cellId) })
  for (const slotId of cell.draft.mediaSelections) {
    const source = document.cells.find(item => (item.value.kind === 'media' || item.value.kind === 'motion') && item.value.slots.some(slot => slot.slotId === slotId))
    const column = source && document.columns.find(column => column.columnId === source.columnId)
    const resolved = previews.find(preview => preview.referenceId === 'slot:' + slotId)?.source
    items.push({ id: 'slot:' + slotId, kind: column?.kind === 'audio' ? 'Audio' : column?.kind === 'video' ? 'Video' : 'Image',
      label: resolved?.name ?? (source ? labelForCell(source.cellId) : t('来源不可用', 'Source unavailable')),
      ...(resolved?.previewUrl ? { previewUrl: resolved.previewUrl } : {}),
      ...(resolved && resolved.availability !== 'available' ? { unavailable: t('原件缺失／待恢复', 'Original missing / pending') } : {}) })
  }
  const ids = items.map(item => item.id), idsKey = JSON.stringify(ids)
  useLayoutEffect(() => {
    const pending = pendingFocus.current
    if (!pending) return
    if (pending.owner !== owner) { pendingFocus.current = undefined; return }
    if ((JSON.parse(idsKey) as string[]).includes(pending.id)) return
    pendingFocus.current = undefined
    const frame = requestAnimationFrame(() => {
      const target = pending.next.map(id => removeButtons.current.get(id)).find(button => button?.isConnected && !button.disabled) ?? root.current?.querySelector<HTMLButtonElement>('.storyboard-reference-add > button')
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [owner, idsKey])
  const remove = (id: string) => {
    const index = ids.indexOf(id)
    pendingFocus.current = { owner, id, next: [...ids.slice(index + 1), ...ids.slice(0, index).reverse()] }
    onChange({ ...cell.draft,
    references: cell.draft.references?.filter(reference => reference.referenceId !== id) ?? [],
    contextSelections: id.startsWith('context:') ? cell.draft.contextSelections.filter(cellId => 'context:' + cellId !== id) : cell.draft.contextSelections,
    mediaSelections: id.startsWith('slot:') ? cell.draft.mediaSelections.filter(slotId => 'slot:' + slotId !== id) : cell.draft.mediaSelections })
  }
  const accepted: readonly ('image' | 'video' | 'audio')[] = mediaKind === 'image' ? ['image'] : model?.mediaKind === 'audio' ? model.capabilities.referencePolicy?.acceptedMedia ?? [] : mediaKind === 'audio' ? ['audio', 'video'] : ['image', 'video', 'audio']
  return <div ref={root} data-reference-owner={owner} className="canvas-composer-pick-materials">
    <ComposerMaterialStack items={items} chinese={language === 'zh'} renderItem={item => <ComposerMaterialItem item={item}
      showName={items.length > 1} disabled={disabled}
      previewButtonProps={{ title: item.kind + ' · ' + item.label, onClick: () => {
        const source = previews.find(preview => preview.referenceId === item.id)
        if (source) { setPreview(source); return }
        const reference = cell.draft.references?.find(reference => reference.referenceId === item.id)
        if(reference?.source.kind==='document'){
          const selectedOwner=owner
          void api.getStoryboardDocumentReferenceText({target:{bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId},referenceId:item.id}).then(result=>{if(root.current?.dataset.referenceOwner===selectedOwner)setTextPreview({title:result.name,text:result.text})}).catch(()=>{if(root.current?.dataset.referenceOwner===selectedOwner)setTextPreview({title:item.label,text:t('原件暂不可读取，已保存引用仍保留。','Original unavailable; the saved reference is retained.')})})
          return
        }
        const sourceId = reference?.source.kind === 'storyboard_context' ? reference.source.cellId : item.id.startsWith('context:') ? item.id.slice(8) : undefined
        const sourceCell = document.cells.find(source => source.cellId === sourceId)
        setTextPreview({ title: item.label, text: sourceCell?.value.kind === 'text' || sourceCell?.value.kind === 'motion' ? sourceCell.value.text : t('来源暂不可读取，已保存引用仍保留。', 'Source unavailable; the saved reference is retained.') })
      } }}
      removeRef={button => { if (button) removeButtons.current.set(item.id, button); else removeButtons.current.delete(item.id) }}
      removeLabel={t('移除引用 ', 'Remove reference ') + item.label} onRemove={() => remove(item.id)} />} />
    {!hideAdd?<ActionMenu label={t('添加参考', 'Add reference')} iconOnly icon={<Plus size={16} />} disabled={disabled}
      className="storyboard-reference-add" items={[
        ...(mediaKind==='text'?[{id:'file',label:t('上传本地文件','Upload local file'),onSelect:()=>onImport('file')}]: (['image', 'audio', 'video'] as const).filter(kind => accepted.includes(kind)).map(kind => ({ id: kind,
          label: kind === 'image' ? t('本地图片', 'Local image') : kind === 'audio' ? t('本地音频', 'Local audio') : t('本地视频', 'Local video'), onSelect: () => onImport(kind) }))),
        ...(pendingImport ? [{ id: 'resume', label: t('恢复原参考导入', 'Recover original reference import'), onSelect: () => onImport('image') }] : []),
        { id: 'library', label: t('从素材库选择', 'Choose from library'), disabled: accepted.length === 0, onSelect: onLibrary },
      ]} />:null}
    {preview ? <ModalSurface open portal labelledBy={titleId} onClose={() => setPreview(undefined)} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-reference-preview">
      <h3 id={titleId}>{preview.source.name}</h3>
      {preview.source.availability !== 'available' || !preview.source.previewUrl ? <p>{t('原件缺失／待恢复', 'Original missing / pending')}</p> :
        preview.source.mediaKind === 'image' ? <img src={preview.source.previewUrl} alt={preview.source.name} /> :
          preview.source.mediaKind === 'audio' ?
            // biome-ignore lint/a11y/useMediaCaption: Imported original audio has no supplied transcript.
            <audio src={preview.source.previewUrl} aria-label={preview.source.name} controls preload="none" /> :
            // biome-ignore lint/a11y/useMediaCaption: Imported original video has no supplied subtitle track.
            <video src={preview.source.previewUrl} aria-label={preview.source.name} controls preload="metadata" />}
      <button type="button" onClick={() => setPreview(undefined)}>{t('关闭', 'Close')}</button>
    </ModalSurface> : null}
    {textPreview ? <ModalSurface open portal labelledBy={titleId} onClose={() => setTextPreview(undefined)} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-reference-preview">
      <h3 id={titleId}>{textPreview.title}</h3><pre className="storyboard-reference-text-preview">{textPreview.text}</pre>
      <button type="button" onClick={() => setTextPreview(undefined)}>{t('关闭', 'Close')}</button>
    </ModalSurface> : null}
  </div>
}
