import { Film, FileAudio, Image as ImageIcon, RefreshCw, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryPreview } from '../../../../shared/workbench/libraryContracts'
import type { ChatAudioReferenceSelection } from '../../../../shared/workbench/chatAudio'
import { CompactAudioPlayer } from '../../components/workflow/CompactAudioPlayer'
import { ModalSurface } from '../../components/ModalSurface'
import { chatAudioCopy, chatAudioError } from './chatAudioUi'
import './chat-audio-reference-media.css'

export function ChatAudioReferenceChip({ api, reference, language, onRemove, onReplace }: Readonly<{ api: VideoToolApi; reference: ChatAudioReferenceSelection; language: 'zh' | 'en'; onRemove(): void; onReplace?(): void }>) {
  const c = chatAudioCopy(language), titleId = useId(), [preview, setPreview] = useState<LibraryPreview>(), [error, setError] = useState(''), [open, setOpen] = useState(false)
  const [originalDurationMs, setOriginalDurationMs] = useState<number>()
  useEffect(() => {
    let live = true
    setPreview(undefined); setError(''); setOriginalDurationMs(undefined)
    void api.previewWorkbenchLibrary(reference.entryId, reference.placementId).then((value) => {
      if (!live) return
      setPreview(value)
      if (value.entry.revision !== reference.expectedRevision) setError(chatAudioError('chat_audio_reference_changed', language))
      else if (value.entry.availability !== 'available') setError(chatAudioError('chat_audio_reference_invalid', language))
    }).catch((failure) => { if (live) setError(chatAudioError(failure, language)) })
    return () => { live = false }
  }, [api, reference.entryId, reference.placementId, reference.expectedRevision, language])
  const src = preview?.mediaUrl && /^hoodmagic-(?:image|media|workbench):\/\//u.test(preview.mediaUrl) ? preview.mediaUrl : undefined
  const title = preview?.entry.title ?? (language === 'zh' ? '已选择的原件' : 'Selected original')
  const thumbnail = preview?.entry.thumbnailUrl && /^hoodmagic-(?:image|media|workbench):\/\//u.test(preview.entry.thumbnailUrl) ? preview.entry.thumbnailUrl : undefined
  const durationMs = preview?.entry.durationMs ?? originalDurationMs
  const duration = durationMs === undefined ? undefined : `${(durationMs / 1000).toFixed(1)} s`
  return <><div className={`chat-audio-reference-chip${error ? ' has-error' : ''}`}>
    {preview?.kind === 'video' && src && preview.entry.durationMs === undefined ? <video hidden src={src} preload="metadata" muted aria-hidden="true" onLoadedMetadata={(event) => {
      const seconds = event.currentTarget.duration
      if (Number.isFinite(seconds) && seconds > 0) setOriginalDurationMs(Math.round(seconds * 1000))
    }} /> : null}
    <button type="button" className="chat-audio-reference-open" aria-label={`${c.references} · ${title}`} onClick={() => setOpen(true)}>{thumbnail || preview?.kind === 'image' && src ? <img src={thumbnail ?? src} alt="" /> : preview?.kind === 'video' && src ? <video src={src} preload="metadata" muted aria-hidden="true" tabIndex={-1} /> : preview?.kind === 'image' ? <ImageIcon size={18} /> : preview?.kind === 'video' ? <Film size={18} /> : <FileAudio size={18} />}<span>{title}{duration ? <small>{duration}</small> : null}</span></button>
    {onReplace ? <button type="button" className="icon-button" aria-label={`${language === 'zh' ? '替换素材' : 'Replace material'} ${title}`} onClick={onReplace}><RefreshCw size={16} /></button> : null}
    <button type="button" className="icon-button" aria-label={`${c.removeReference} ${title}`} onClick={onRemove}><X size={13} /></button>
    {error ? <span role="alert">{error}</span> : null}
  </div>
  <ModalSurface open={open} portal labelledBy={titleId} backdropClassName="modal-backdrop" surfaceClassName="chat-audio-dialog chat-audio-reference-preview" onClose={() => setOpen(false)}><header><h2 id={titleId}>{title}</h2><button className="icon-button" type="button" aria-label={c.close} onClick={() => setOpen(false)}><X size={18} /></button></header>{error ? <p role="alert">{error}</p> : null}{open && src && preview?.kind === 'audio' ? <CompactAudioPlayer src={src} label={title} language={language} /> : open && src && preview?.kind === 'video' ? <video className="chat-audio-original-preview" src={src} controls preload="metadata" aria-label={title} /> : open && src && preview?.kind === 'image' ? <img className="chat-audio-original-preview" src={src} alt={title} /> : <p>{c.noOriginal}</p>}<footer><button className="secondary-button" type="button" onClick={() => setOpen(false)}>{c.close}</button></footer></ModalSurface></>
}
