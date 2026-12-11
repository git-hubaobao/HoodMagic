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
  const [picker, setPicker] = useState<'library' | 'director'>()
  const live = useRef(true)
  const lastHandledRequest = useRef<number | undefined>(undefined)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => {
    if (openRequest === undefined || openRequest === lastHandledRequest.current) return
    lastHandledRequest.current = openRequest
    if (!busy) setOpen(true)
  }, [openRequest, busy])
  const camera = storyboardColumnCategory(column) === 'camera'
  const mediaKind = camera ? 'video' : column.kind === 'audio' ? 'audio' : column.kind === 'video' ? 'video' : 'image'
  const role = camera ? 'reference_video' : column.binding.kind === 'reference' ? column.binding.role : mediaKind === 'audio' ? 'reference_audio' : mediaKind === 'video' ? 'reference_video' : 'reference_image'
  const upload = async () => {
    if (busy) return
    setOpen(false); setBusy(true); setError(undefined)
    try { await uploadStoryboardCellBody(api, controller, cell, column) }
    catch (failure) { if (live.current) setError(storyboardError(failure, language)) }
    finally { if (live.current) setBusy(false) }
  }
  return <>
    <button ref={anchor} type="button" aria-label={t('上传到单元格', 'Upload to cell')} aria-expanded={open && !busy} disabled={busy} onClick={() => setOpen(!open)}><Upload size={15} />{busy ? t('上传中…', 'Uploading…') : t('上传', 'Upload')}</button>
    {error ? <span role="alert" className="storyboard-error">{error}</span> : null}
    {open && !busy ? <PopoverSurface anchor={anchor} label={t('上传到单元格', 'Upload to cell')} className="storyboard-menu" onClose={() => setOpen(false)}>
      <button type="button" onClick={() => { void upload() }}>{t('本地文件', 'Local files')}</button>
      <button type="button" onClick={() => { setOpen(false); setPicker('library') }}>{t('素材库', 'Asset library')}</button>
      {camera ? <button type="button" onClick={() => { setOpen(false); setPicker('director') }}>{t('导演台运镜视频', 'Director camera video')}</button> : null}
    </PopoverSurface> : null}
    {picker ? <StoryboardReferencePicker api={api} cell={cell} role={role} kind={picker} controller={controller} language={language} hostId={hostId} destination="body" acceptedMedia={[mediaKind]} onClose={() => setPicker(undefined)} /> : null}
  </>
}
