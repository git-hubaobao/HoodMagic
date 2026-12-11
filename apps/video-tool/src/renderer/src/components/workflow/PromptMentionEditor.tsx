import { PopoverSurface } from '../PopoverSurface'
import { AudioLines, Image as ImageIcon, Video as VideoIcon } from 'lucide-react'
import type { JSX } from 'react'

import { assetTypeLabel, formatLocalizedCount, formatMessage, getCopy } from '../../i18n'
import { getPromptMentionBindingState } from '../../workflow/promptMentionModel'
import type { PromptMentionEditorProps } from './promptMentionEditorContracts'
import {
  getPromptEditorRenderKey,
  getPromptMentionCandidatePresentation,
  getPromptMentionEmptyMessage,
} from './promptMentionEditorModel'
import { usePromptMentionEditorController } from './usePromptMentionEditorController'

export type {
  PromptEditorSerializationTree,
  PromptMentionEditorProps,
} from './promptMentionEditorContracts'
export {
  clampPromptMentionActiveIndex,
  getPromptEditorRenderKey,
  getPromptEditorSerializedLength,
  getPromptMarkerDeletionRange,
  getPromptMentionCandidatePresentation,
  getPromptMentionEmptyMessage,
  getPromptMentionSelectionOutcome,
  isPromptMentionQueryDismissed,
  resolvePromptMentionMarkerEndpoint,
  serializePromptEditorTree,
} from './promptMentionEditorModel'

export const PromptMentionEditor = (props: PromptMentionEditorProps): JSX.Element => {
  const { value, language, ariaLabel, placeholder, hasDownstreamConsumers, disabled = false, className } = props
  const t = getCopy(language).mention
  const controller = usePromptMentionEditorController(props)
  const optionId = (index: number): string => `${controller.listboxId}-option-${index}`
  const emptyMessage = getPromptMentionEmptyMessage(language, hasDownstreamConsumers)
  const liveText =
    controller.announcement ||
    (controller.open
      ? controller.filteredCandidates.length > 0
        ? formatLocalizedCount(controller.filteredCandidates.length, language, t.availableCount)
        : emptyMessage
      : '')

  return (
    <div className={['prompt-mention-editor', className].filter(Boolean).join(' ')}>
      {/* biome-ignore lint/a11y: contentEditable is focusable while enabled and owns the active listbox option. */}
      <div
        aria-activedescendant={
          controller.open && controller.filteredCandidates[controller.activeIndex]
            ? optionId(controller.activeIndex)
            : undefined
        }
        aria-autocomplete="list"
        aria-controls={controller.listboxId}
        aria-disabled={disabled}
        aria-expanded={controller.open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        className="prompt-mention-editor-surface nodrag nokey"
        contentEditable={!disabled}
        data-placeholder={placeholder}
        key={getPromptEditorRenderKey(value, controller.domRevision)}
        onBeforeInput={controller.handleBeforeInput}
        onCompositionEnd={controller.handleCompositionEnd}
        onCompositionStart={controller.handleCompositionStart}
        onFocus={controller.refreshQueryFromSelection}
        onInput={controller.handleInput}
        onKeyDown={controller.handleKeyDown}
        onKeyUp={controller.refreshQueryFromSelection}
        onPaste={controller.handlePaste}
        onPointerUp={controller.refreshQueryFromSelection}
        ref={controller.editorRef}
        role="combobox"
        spellCheck={!disabled}
        suppressContentEditableWarning
      >
        {controller.segments.map((segment, index) => {
          if (segment.type === 'text') return segment.text
          const candidate = segment.assetId ? controller.candidatesByAssetId.get(segment.assetId) : undefined
          const bindingState = candidate ? getPromptMentionBindingState(candidate) : 'broken'
          const label = candidate
            ? formatMessage(t.chipLabel, {
                name: candidate.name,
                type: assetTypeLabel(candidate.mediaType, language),
              })
            : t.brokenMention
          const presentation = candidate ? getPromptMentionCandidatePresentation(candidate, language) : undefined
          return (
            // biome-ignore lint/a11y: the serialized mention chip exposes an accessible label while remaining focusable for keyboard inspection inside contentEditable.
            <span
              aria-label={
                candidate && presentation
                  ? formatMessage(t.candidateLabel, {
                      type: presentation.mediaLabel,
                      name: candidate.name,
                      connection: presentation.summary,
                      suffix: candidate.assetId.slice(-8),
                    })
                  : label
              }
              className="prompt-mention-chip"
              contentEditable={false}
              data-asset-id={segment.assetId}
              data-binding-state={bindingState}
              data-broken={bindingState === 'bound' ? 'false' : 'true'}
              data-media-type={candidate?.mediaType}
              data-marker={segment.marker}
              key={`${segment.marker}-${index}`}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: the immutable mention chip needs a stable keyboard focus target inside contentEditable.
              tabIndex={0}
            >
              {candidate ? (
                <span aria-hidden="true" className="prompt-mention-chip-icon">
                  {candidate.mediaType === 'Image' ? (
                    <ImageIcon size={12} />
                  ) : candidate.mediaType === 'Video' ? (
                    <VideoIcon size={12} />
                  ) : (
                    <AudioLines size={12} />
                  )}
                </span>
              ) : null}
              <span className="prompt-mention-chip-copy">
                <span>{label}</span>
                <small>
                  {presentation ? `${presentation.summary} · ${presentation.assetIdSuffix}` : t.brokenMention}
                </small>
              </span>
            </span>
          )
        })}
      </div>

      {controller.open ? (
        <PopoverSurface anchor={controller.editorRef} onClose={controller.dismissCandidates} label={ariaLabel} className="prompt-mention-popover"><div className="prompt-mention-listbox" id={controller.listboxId} role="listbox" aria-label={ariaLabel}>
          {controller.filteredCandidates.length === 0 ? (
            <div className="prompt-mention-empty">{emptyMessage}</div>
          ) : (
            controller.filteredCandidates.map((candidate, index) => {
              const presentation = getPromptMentionCandidatePresentation(candidate, language)
              const stableIdSuffix = candidate.assetId.slice(-8)
              return (
                <button
                  aria-label={formatMessage(t.candidateLabel, {
                    type: presentation.mediaLabel,
                    name: candidate.name,
                    connection: presentation.summary,
                    suffix: `…${stableIdSuffix}`,
                  })}
                  aria-disabled={disabled}
                  aria-selected={index === controller.activeIndex}
                  className="prompt-mention-option select-menu-option"
                  data-connected={candidate.connected ? 'true' : 'false'}
                  data-media-type={candidate.mediaType}
                  disabled={disabled}
                  id={optionId(index)}
                  key={candidate.assetId}
                  onClick={() => controller.selectCandidate(candidate)}
                  onMouseDown={controller.handleOptionMouseDown}
                  onMouseEnter={() => controller.setActiveIndex(index)}
                  onPointerDown={(event) => event.preventDefault()}
                  role="option"
                  tabIndex={-1}
                  type="button"
                >
                  <div aria-hidden="true" className="prompt-mention-option-media">
                    {candidate.mediaType === 'Image' ? (
                      candidate.thumbnailUrl ? (
                        <img alt="" draggable={false} src={candidate.thumbnailUrl} />
                      ) : (
                        <ImageIcon aria-hidden="true" size={18} />
                      )
                    ) : candidate.mediaType === 'Video' ? (
                      <VideoIcon aria-hidden="true" size={18} />
                    ) : (
                      <AudioLines aria-hidden="true" size={18} />
                    )}
                  </div>
                  <span className="prompt-mention-option-copy">
                    <strong>{candidate.name}</strong>
                    <small>{presentation.mediaLabel}</small>
                    <small>{presentation.summary}</small>
                    {presentation.references.length > 0 ? <small>{presentation.references.join(' · ')}</small> : null}
                    <small>{presentation.assetIdSuffix}</small>
                  </span>
                </button>
              )
            })
          )}
        </div></PopoverSurface>
      ) : null}

      {/* biome-ignore lint/a11y/useSemanticElements: preserve the existing inline live-region element */}
      <span aria-live="polite" className="prompt-mention-status" role="status">
        {liveText}
      </span>
    </div>
  )
}
