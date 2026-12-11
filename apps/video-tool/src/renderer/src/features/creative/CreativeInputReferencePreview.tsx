import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { Copy, ExternalLink, X } from 'lucide-react'
import type { CreativeInputReference, CreativeInputReferencePreview as ReferencePreview } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { ModalSurface } from '../../components/ModalSurface'
import { creativeArtifactMediaUrl } from './CreativeArtifactCard'
import { creativeErrorMessage } from './creativeErrorMessage'
import type { CreativeObjectOpener } from './creativeObjectNavigation'
import '../library/library.css'

export function CreativeInputReferencePreview({ api, projectId, sessionId, reference, language, openerRef, onClose, onOpen }: Readonly<{
  api: VideoToolApi
  projectId: string
  sessionId: string
  reference: CreativeInputReference
  language: 'zh' | 'en'
  openerRef: RefObject<HTMLElement | null>
  onClose: () => void
  onOpen: CreativeObjectOpener
}>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const titleId = useId(), closeRef = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<ReferencePreview>(), [failure, setFailure] = useState<unknown>(), [mediaFailed, setMediaFailed] = useState(false)
  const [retry, setRetry] = useState(0), [copyFailure, setCopyFailure] = useState<unknown>()
  useEffect(() => {
    let current = true
    setPreview(undefined); setFailure(undefined); setMediaFailed(false); setCopyFailure(undefined)
    void api.creative({ type: 'inputReferencePreview', projectId, sessionId, reference }).then(response => {
      if (current) setPreview(response.result as ReferencePreview)
    }).catch(cause => { if (current) setFailure(() => cause) })
    return () => { current = false }
  }, [api, projectId, sessionId, reference, retry])
  const mediaUrl = creativeArtifactMediaUrl(preview?.mediaUrl)
  const reason = failure ? creativeErrorMessage(failure, language) : preview?.reason?.[language === 'zh' ? 'messageZh' : 'messageEn']
  const unavailable = preview?.state === 'unavailable' || !!failure || mediaFailed || !!preview?.mediaUrl && !mediaUrl
  const openNative = () => {
    const target = preview?.target
    if (!target) return
    onClose()
    onOpen(target.kind, target.id, projectId, target)
  }
  const copyText = async () => {
    if (preview?.text === undefined) return
    try { await navigator.clipboard.writeText(preview.text); setCopyFailure(undefined) }
    catch (cause) { setCopyFailure(() => cause) }
  }
  return <ModalSurface open portal labelledBy={titleId} openerRef={openerRef} initialFocusRef={closeRef} onClose={onClose} dismissOnBackdrop backdropClassName="library-modal-backdrop" surfaceClassName="library-preview-dialog">
    <header className="library-dialog-header"><h2 id={titleId}>{preview?.title || reference.label || c('文件预览', 'File preview')}</h2><button type="button" className="icon-button" ref={closeRef} aria-label={c('关闭预览', 'Close preview')} onClick={onClose}><X size={20} /></button></header>
    <div className="library-preview-body" data-testid="creative-reference-preview" data-preview-kind={preview?.kind} aria-busy={!preview && !failure}>
      {unavailable ? <div role="alert" className="library-notice"><p>{reason || c('原件暂不可读，请检查文件后重试。', 'The original cannot be read. Check the file and try again.')}</p><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>{c('重试预览', 'Retry preview')}</button></div>
        : !preview ? <p role="status">{c('正在读取…', 'Loading…')}</p>
          : preview.text !== undefined ? <pre className="library-text-preview">{preview.text}</pre>
            : preview.kind === 'image' && mediaUrl ? <img className="library-preview-image" src={mediaUrl} alt={preview.title} onError={() => setMediaFailed(true)} />
              : preview.kind === 'video' && mediaUrl ? <video className="library-preview-video" src={mediaUrl} controls playsInline preload="metadata" onError={() => setMediaFailed(true)}><track kind="captions" /></video>
                : preview.kind === 'audio' && mediaUrl ? <div className="library-audio-preview"><audio src={mediaUrl} controls preload="metadata" onError={() => setMediaFailed(true)}><track kind="captions" /></audio></div>
                  : preview.target ? <button type="button" className="secondary-button" onClick={openNative}><ExternalLink size={16} />{c('打开原件', 'Open original')}</button> : null}
      {preview?.truncated ? <p className="library-notice">{c('预览已截取部分内容。', 'The preview shows part of the content.')}</p> : null}
    </div>
    {copyFailure ? <p role="alert" className="library-dialog-error">{creativeErrorMessage(copyFailure, language)}</p> : null}
    {preview?.state === 'available' && (preview.text !== undefined || preview.target) ? <footer className="library-dialog-footer">
      {preview.text !== undefined ? <button type="button" className="secondary-button" onClick={() => { void copyText() }}><Copy size={15} />{c('复制', 'Copy')}</button> : null}
      {preview.target && preview.text !== undefined ? <button type="button" className="secondary-button" onClick={openNative}><ExternalLink size={15} />{c('打开原件', 'Open original')}</button> : null}
    </footer> : null}
  </ModalSurface>
}
