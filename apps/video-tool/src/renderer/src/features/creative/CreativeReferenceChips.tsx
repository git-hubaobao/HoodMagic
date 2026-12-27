import { Blocks, FileText, Image, Layers, Music, Paperclip, Video, X } from 'lucide-react'
import type { CreativeInputReference } from '../../../../shared/creative/contracts'
import './creative-input-references.css'

/** The same frozen reference is inspectable before sending and in its turn.
 * Labels are presentation only; preview always receives the full Main identity. */
export function CreativeInputReferences({ references, language, onPreview, onRemove }: Readonly<{
  references: readonly CreativeInputReference[]
  language: 'zh' | 'en'
  onPreview?: ((reference: CreativeInputReference) => void) | undefined
  onRemove?: ((index: number) => void) | undefined
}>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  if (!references.length) return null
  return <div className="creative-context-chips" aria-label={c('输入引用', 'Input references')}>
    {references.map((reference, index) => {
      const range = reference.kind === 'canvas_selection' && reference.target.type === 'media_range' ? reference.target : undefined
      const duplicate = reference.kind === 'object' && references.some(other => other.kind === 'object' && other.id !== reference.id && other.label === reference.label)
      const label = (reference.label || reference.id) + (duplicate ? ' · #' + reference.id.slice(-8) : '') + (range ? ` · ${range.startMs / 1000}–${range.endMs / 1000}s` : '')
      const Icon = reference.kind === 'extension' ? Blocks : reference.kind === 'object' ? Layers : range?.mediaKind === 'video' ? Video : range?.mediaKind === 'audio' ? Music : reference.kind === 'canvas_selection' ? Layers : reference.contentKind === 'image' ? Image : reference.contentKind === 'video' ? Video : reference.contentKind === 'audio' ? Music : reference.contentKind === 'text' ? FileText : Paperclip
      const description = [label, reference.version || (reference.revision !== undefined ? `r${reference.revision}` : ''), reference.inputSupport === 'tool_reference' ? c('仅供工具引用，模型未读取媒体内容', 'Tool reference; media content is not sent to the model') : ''].filter(Boolean).join(' · ')
      return <span className="creative-input-reference" key={`${reference.kind}:${reference.id}:${reference.placementId ?? ''}:${reference.revision ?? reference.version ?? ''}:${index}`}>
        {onPreview ? <button type="button" className="creative-input-reference-open" title={description} aria-label={`${c('预览引用', 'Preview reference')}: ${label}`} onClick={() => onPreview(reference)}><Icon size={15} aria-hidden="true" /><span>{label}</span></button>
          : <span className="creative-input-reference-name" title={description}><Icon size={15} aria-hidden="true" /><span>{label}</span></span>}
        {onRemove ? <button type="button" className="creative-input-reference-remove" aria-label={`${c('移除引用', 'Remove reference')}: ${label}`} onClick={() => onRemove(index)}><X size={13} aria-hidden="true" /></button> : null}
      </span>
    })}
  </div>
}
