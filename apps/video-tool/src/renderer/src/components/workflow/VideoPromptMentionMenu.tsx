import { type RefObject, useRef } from 'react'
import { PopoverSurface } from '../PopoverSurface'
import type { PopoverRect } from '../popoverPosition'

import { type VideoPromptMaterialMentionCandidate, videoPromptMaterialGroup } from './videoPromptMaterialMentionModel'
import { candidateStatus, groupTitle, materialIcon, materialLabel } from './videoPromptMentionPresentation'

export const VideoPromptMentionMenu = ({
  activeIndex,
  anchorTop,
  candidates,
  disabled,
  language,
  libraryPrompt,
  listboxId,
  onClose,
  onOpenLibrary,
  onSelect,
  onSetActiveIndex,
  optionId,
  position,
  anchor,
  getAnchorRect,
}: Readonly<{
  activeIndex: number
  anchorTop: number
  candidates: readonly VideoPromptMaterialMentionCandidate[]
  disabled: boolean
  language: 'zh' | 'en'
  libraryPrompt?: string
  listboxId: string
  onClose: () => void
  onOpenLibrary?: (serializedPromptWithPlaceholder: string) => void
  onSelect: (candidate: VideoPromptMaterialMentionCandidate) => void
  onSetActiveIndex: (index: number) => void
  optionId: (index: number) => string
  position: Readonly<{ left: number; maxHeight: number; top: number }>
  anchor?: RefObject<HTMLElement | null> | undefined
  getAnchorRect?: (() => PopoverRect | undefined) | undefined
}>) => {
  const fallbackAnchor = useRef<HTMLElement | null>(null)
  return (
    <PopoverSurface
      anchor={anchor ?? fallbackAnchor}
      getAnchorRect={
        getAnchorRect ?? (() => ({ left: position.left, right: position.left, top: anchorTop, bottom: anchorTop }))
      }
      onClose={onClose}
      preserveAnchorFocus
      placement="bottom"
      maxHeight={280}
      className="video-prompt-material-menu popover-surface"
      dataAttributes={{ 'data-video-prompt-material-menu': 'true' }}
      id={listboxId}
      role="listbox"
    >
      {(['connected', 'canvas'] as const).map((group) => {
        const grouped = candidates.filter((candidate) => videoPromptMaterialGroup(candidate) === group)
        if (grouped.length === 0) return null
        return (
          <section data-video-prompt-material-group={group} key={group}>
            <h3>{groupTitle(group, language)}</h3>
            {grouped.map((candidate) => {
              const index = candidates.indexOf(candidate)
              const label = materialLabel(candidate.mediaKind, candidate.ordinal ?? 1, language)
              const status = candidateStatus(candidate, language)
              return (
                <button
                  aria-disabled={!candidate.available}
                  aria-label={`${label} · ${candidate.name} · ${status}`}
                  aria-selected={index === activeIndex}
                  className="video-prompt-material-menu__option select-menu-option"
                  data-binding-id={candidate.bindingId}
                  data-media-kind={candidate.mediaKind}
                  disabled={!candidate.available || disabled}
                  id={optionId(index)}
                  key={candidate.bindingId ?? candidate.sourceNodeId ?? candidate.assetId ?? candidate.name}
                  onClick={() => onSelect(candidate)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => onSetActiveIndex(index)}
                  role="option"
                  tabIndex={-1}
                  title={candidate.disabledReason}
                  type="button"
                >
                  <span aria-hidden="true" className="video-prompt-material-menu__media">
                    {(candidate.mediaKind === 'image' || candidate.mediaKind === 'video') && candidate.thumbnailUrl ? (
                      <img alt="" draggable={false} src={candidate.thumbnailUrl} />
                    ) : (
                      materialIcon(candidate.mediaKind, 16)
                    )}
                  </span>
                  <span className="video-prompt-material-menu__copy">
                    <strong>{candidate.name}</strong>
                    <small>{`${label} · ${status}`}</small>
                  </span>
                </button>
              )
            })}
          </section>
        )
      })}
      {onOpenLibrary && libraryPrompt ? (
        <section data-video-prompt-material-group="library">
          <h3>{groupTitle('library', language)}</h3>
          <button
            className="video-prompt-material-menu__library"
            data-video-prompt-material-library="true"
            onClick={() => {
              onClose()
              onOpenLibrary(libraryPrompt)
            }}
            type="button"
          >
            {groupTitle('library', language)}
          </button>
        </section>
      ) : null}
    </PopoverSurface>
  )
}
