import { useEffect, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import type { VideoToolApi } from '../../../../shared/video'
import type { StoryboardCell, StoryboardColumn } from '../../../../shared/workbench/storyboardContracts'
import { storyboardColumnCategory } from '../../../../shared/workbench/storyboardColumnCategories'
import { PopoverSurface } from '../../components/PopoverSurface'
import { StoryboardReferencePicker } from './StoryboardReferencePicker'
import { uploadStoryboardCellBody } from './StoryboardCellBodyUpload'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'

/** Body imports belong to the selected cell; the composer's plus owns a separate draft. */
export function StoryboardCellUploadToolbar({ api, cell, column, controller, hostId, language, openRequest }: Readonly<{
  api: VideoToolApi; cell: StoryboardCell; column: StoryboardColumn; controller: StoryboardEditorController; hostId: string; language: StoryboardLanguage
  openRequest?: number | undefined
}>) {
  const t = storyboardText(language), anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const [picker, setPicker] = useState<'library' | 'portrait' | 'director'>()
  const live = useRef(true)
  const lastHandledRequest = useRef<number | undefined>(undefined)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => {
    if (openRequest === undefined || openRequest === lastHandledRequest.current) return
    lastHandledRequest.current = openRequest
    if (!busy) setOpen(true)
  }, [openRequest, busy])
  const mediaKind = column.kind === 'motion' ? 'video' : column.kind
  if (mediaKind !== 'image' && mediaKind !== 'audio' && mediaKind !== 'video') return null
  const category = storyboardColumnCategory(column)
  const role = column.binding.kind === 'reference' ? column.binding.role : mediaKind === 'audio' ? 'reference_audio' : mediaKind === 'video' ? 'reference_video' : 'reference_image'
  const upload = async () => {
    if (busy) return
    setOpen(false); setBusy(true); setError(undefined)
    try { await uploadStoryboardCellBody(api, controller, cell, column) }
    catch (failure) { if (live.current) setError(storyboardError(failure, language)) }
    finally { if (live.current) setBusy(false) }
  }
  const choose = (source: NonNullable<typeof picker>) => {
    setOpen(false)
    anchor.current?.focus({ preventScroll: true })
    setPicker(source)
  }
  return <>
    <button ref={anchor} type="button" aria-label={t('上传到单元格', 'Upload to cell')} aria-expanded={open && !busy} disabled={busy} onClick={() => setOpen(!open)}><Upload size={15} />{busy ? t('上传中…', 'Uploading…') : t('上传', 'Upload')}</button>
    {error ? <span role="alert" className="storyboard-error">{error}</span> : null}
    {open && !busy && <PopoverSurface anchor={anchor} label={t('选择素材来源','Choose source')} className="storyboard-menu" onClose={() => setOpen(false)}>
      <button type="button" onClick={() => { void upload() }}>{t('本地上传', 'Local files')}</button>
      <button type="button" onClick={() => choose('library')}>{t('素材库上传', 'Asset library')}</button>
      {category === 'subject_reference' && <button type="button" onClick={() => choose('portrait')}>{t('人像资产上传', 'Portrait assets')}</button>}
      {category === 'camera_motion' && <button type="button" onClick={() => choose('director')}>{t('3D 导演台上传', '3D Director')}</button>}
    </PopoverSurface>}
    {picker ? <StoryboardReferencePicker api={api} cell={cell} role={role} kind={picker} controller={controller} language={language} hostId={hostId} destination="body" acceptedMedia={[mediaKind]} onClose={() => setPicker(undefined)} /> : null}
  </>
}
