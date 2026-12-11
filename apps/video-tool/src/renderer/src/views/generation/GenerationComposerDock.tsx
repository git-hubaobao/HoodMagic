import { ChatAudioComposer } from '../../features/chatAudio/ChatAudioComposer'
import '../../features/chatAudio/chatAudio.css'
import '../../features/chatAudio/chatAudioCompact.css'
import type { JSX } from 'react'
import { ChatComposerShell } from '../../components/generation/ChatComposerShell'
import { TemplateTextButton } from '../../features/templates/TemplateTextButton'
import { formatMessage, formatNumber } from '../../i18n'
import { ImageGenerationComposer } from './ImageGenerationComposer'
import type { GenerateViewController } from './useGenerateViewController'
import { VideoGenerationComposer } from './VideoGenerationComposer'

export function GenerationComposerDock({ controller }: Readonly<{ controller: GenerateViewController }>): JSX.Element {
  const {
    mediaKind,
    referencesMustBeStagedAgain,
    imageValidationError,
    text,
    maxReferenceImages,
    language,
    setDragActive,
    handleDrop,
    composerRef,
    onOpenPromptTemplates,
  } = controller

  if (mediaKind === 'audio') return <ChatAudioComposer api={controller.api} controller={controller.chatAudio} workspaceItemId={controller.workspaceItemId} language={language} onMediaKindChange={controller.setMediaKind} onOpenPromptTemplates={onOpenPromptTemplates} />
  const imageTemplates = <TemplateTextButton variant="canvas" target={controller.imageTemplateTarget} language={language} label={language === 'zh' ? '图片提示词' : 'Image prompt'} inputRef={controller.imagePromptRef} onOpen={onOpenPromptTemplates} />
  return (
    <section className="dream-composer-dock">
      <ChatComposerShell
        mediaKind={mediaKind}
        statusSlot={
          mediaKind === 'image' && (referencesMustBeStagedAgain || imageValidationError !== undefined) ? (
            <div className="image-composer-status-line">
              {referencesMustBeStagedAgain ? (
                <output className="image-task-card__partial">{text.image.validation.reference_expired}</output>
              ) : null}
              {imageValidationError !== undefined ? (
                <p className="error-line" role="alert">
                  {imageValidationError === 'reference_limit'
                    ? formatMessage(text.image.referenceLimit, {
                        count: formatNumber(maxReferenceImages, language),
                      })
                    : text.image.validation[imageValidationError]}
                </p>
              ) : null}
            </div>
          ) : undefined
        }
        onDragLeave={mediaKind === 'video' ? () => setDragActive(false) : undefined}
        onDragOver={
          mediaKind === 'video'
            ? (event) => {
                event.preventDefault()
                setDragActive(true)
              }
            : undefined
        }
        onDrop={mediaKind === 'video' ? handleDrop : undefined}
        ref={composerRef}
      >
        {mediaKind === 'video' ? (
          <VideoGenerationComposer controller={controller} />
        ) : (
          <ImageGenerationComposer
            controller={controller}
            secondaryActions={imageTemplates}
          />
        )}
      </ChatComposerShell>
    </section>
  )
}
