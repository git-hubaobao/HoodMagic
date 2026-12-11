import type { ClipboardEvent, FormEvent, KeyboardEvent, RefObject } from 'react'

import type {
  VideoPromptMaterialRenderSegment,
  VideoPromptMaterialMentionCandidate,
} from './videoPromptMaterialMentionModel'
import { candidateStatus, materialIcon, materialLabel } from './videoPromptMentionPresentation'

export const VideoPromptMentionEditorSurface = ({
  activeDescendant,
  ariaLabel,
  brokenMention,
  candidatesByBindingId,
  className,
  disabled,
  domRevision,
  editorRef,
  language,
  listboxId,
  onBeforeInput,
  onCompositionEnd,
  onCompositionStart,
  onFocus,
  onInput,
  onKeyDown,
  onKeyUp,
  onPaste,
  onPointerUp,
  open,
  placeholder,
  renderedValue,
  segments,
  status,
}: Readonly<{
  activeDescendant?: string
  ariaLabel: string
  brokenMention: string
  candidatesByBindingId: ReadonlyMap<string, VideoPromptMaterialMentionCandidate>
  className?: string
  disabled: boolean
  domRevision: number
  editorRef: RefObject<HTMLDivElement | null>
  language: 'zh' | 'en'
  listboxId: string
  onBeforeInput: (event: FormEvent<HTMLDivElement>) => void
  onCompositionEnd: () => void
  onCompositionStart: () => void
  onFocus: () => void
  onInput: () => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  onKeyUp: () => void
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void
  onPointerUp: () => void
  open: boolean
  placeholder: string
  renderedValue: string
  segments: readonly VideoPromptMaterialRenderSegment[]
  status: string
}>) => (
  <div className={['video-prompt-mention-editor', className].filter(Boolean).join(' ')}>
    {/* biome-ignore lint/a11y: contentEditable owns the combobox selection and immutable chips are focusable. */}
    <div
      aria-activedescendant={activeDescendant}
      aria-autocomplete="list"
      aria-controls={listboxId}
      aria-disabled={disabled}
      aria-expanded={open}
      aria-haspopup="listbox"
      aria-label={ariaLabel}
      className="video-prompt-mention-editor__surface nodrag nokey"
      contentEditable={!disabled}
      data-placeholder={placeholder}
      key={`${domRevision}:${renderedValue}`}
      onBeforeInput={onBeforeInput}
      onCompositionEnd={onCompositionEnd}
      onCompositionStart={onCompositionStart}
      onFocus={onFocus}
      onInput={onInput}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onPaste={onPaste}
      onPointerUp={onPointerUp}
      ref={editorRef}
      role="combobox"
      spellCheck={!disabled}
      suppressContentEditableWarning
    >
      {segments.map((segment, index) => {
        if (segment.type === 'text') return segment.text
        const candidate = segment.bindingId ? candidatesByBindingId.get(segment.bindingId) : undefined
        const referenceLabel = candidate
          ? materialLabel(candidate.mediaKind, candidate.ordinal ?? 1, language)
          : brokenMention
        const broken = !candidate || !candidate.available
        const displayName = broken ? (language === 'zh' ? '已失效' : 'Unavailable') : candidate.name
        const statusLabel = candidate ? candidateStatus(candidate, language) : brokenMention
        const tooltip = candidate
          ? `${referenceLabel}\n${candidate.name}\n${statusLabel}`
          : `${referenceLabel}\n${brokenMention}`
        return (
          <button
            aria-label={tooltip.replaceAll('\n', ' · ')}
            className="prompt-mention-chip video-prompt-mention-editor__chip"
            contentEditable={false}
            data-binding-id={segment.bindingId}
            data-broken={broken ? 'true' : 'false'}
            data-marker={segment.marker}
            data-material-mention-tooltip={tooltip}
            disabled
            key={`${segment.marker}-${index}`}
            title={tooltip}
            type="button"
          >
            {candidate ? (
              <span aria-hidden="true" className="prompt-mention-chip-icon">
                {(candidate.mediaKind === 'image' || candidate.mediaKind === 'video') && candidate.thumbnailUrl ? (
                  <img alt="" draggable={false} src={candidate.thumbnailUrl} />
                ) : (
                  materialIcon(candidate.mediaKind, 14)
                )}
              </span>
            ) : null}
            <span className="prompt-mention-chip-copy">
              <span className="video-prompt-mention-editor__chip-reference">{referenceLabel}</span>
              <span aria-hidden="true" className="video-prompt-mention-editor__chip-separator">
                {' · '}
              </span>
              <span className="video-prompt-mention-editor__chip-name">{displayName}</span>
            </span>
          </button>
        )
      })}
    </div>
    <output aria-live="polite" className="prompt-mention-status">
      {status}
    </output>
  </div>
)
