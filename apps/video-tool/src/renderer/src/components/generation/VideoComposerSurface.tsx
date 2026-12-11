import type { VideoAnnotationMaterialProjection } from '@hoodmagic/video-core'
import type { ReactNode, Ref } from 'react'
import { getCopy } from '../../i18n'
import { ComposerAddAsset, ComposerAsset, type ComposerChoice, ComposerPrompt, MediaComposer } from './MediaComposer'
import type { SharedOperationDraft } from './SharedOperationDraft'
import { UnifiedVideoPromptEditor, type UnifiedVideoPromptEditorHandle } from './UnifiedVideoPromptEditor'
import { VideoDurationPicker } from './VideoDurationPicker'
import { VideoOperationSettingsSummary } from './VideoOperationExtraSettings'
import { type VideoParameterCapabilities, VideoParameterPicker } from './VideoParameterPicker'

export function VideoComposerSurface({
  variant,
  draft,
  onChange,
  operation,
  capabilities,
  chinese = true,
  previewUrl,
  sourceLabel,
  sourceRecovery,
  onChooseSource,
  sourceTriggerRef,
  onRemoveSource,
  onAddReference,
  referenceContent,
  annotationReferences,
  model,
  mode,
  operationChoice,
  moreControls,
  toolbarExtras,
  promptRef,
  promptEditorRef,
  promptRootRef,
  annotationMaterials,
  scopeKey,
  disabled,
  onSelectEntry,
  historyMetadata,
  onRestoreMetadata,
  onAdvancedEdit,
  children,
}: {
  variant?: 'chat'
  draft: SharedOperationDraft
  onChange(patch: Partial<SharedOperationDraft>): void
  operation: 'edit' | 'extend'
  capabilities: VideoParameterCapabilities
  chinese?: boolean
  previewUrl?: string | undefined
  sourceLabel?: string | undefined
  sourceRecovery?: ReactNode
  sourceTriggerRef?: Ref<HTMLButtonElement>
  onChooseSource(): void
  onRemoveSource?: (() => void) | undefined
  onAddReference?: (() => void) | undefined
  referenceContent?: ReactNode
  annotationReferences?: ReactNode
  model: ComposerChoice
  mode: ComposerChoice
  operationChoice?: ComposerChoice
  moreControls?: ReactNode
  toolbarExtras?: ReactNode
  promptRef?: Ref<HTMLTextAreaElement>
  promptEditorRef?: Ref<UnifiedVideoPromptEditorHandle>
  promptRootRef?: Ref<HTMLDivElement>
  annotationMaterials?: readonly VideoAnnotationMaterialProjection[]
  scopeKey?: string
  disabled?: boolean
  onSelectEntry?(entryId: string): void
  historyMetadata?: unknown
  onRestoreMetadata?(metadata: unknown): void
  onAdvancedEdit?: (() => void) | undefined
  children?: ReactNode
}) {
  const promptUnused = capabilities.parameterPolicies?.[operation]?.promptSource === 'none'
  const primaryCopy = getCopy(chinese ? 'zh' : 'en').generate.videoComposer
  const advanced = (
    <button
      type="button"
      className="video-composer-control"
      onClick={onAdvancedEdit}
      disabled={!onAdvancedEdit || !draft.source}
    >
      {chinese ? '高级编辑' : 'Advanced edit'}
    </button>
  )
  return (
    <MediaComposer
      {...(variant ? { variant } : {})}
      videoEditInline={operation === 'edit'}
      overallPromptEmpty={!draft.prompt}
      toolbarExtras={promptUnused ? undefined : toolbarExtras}
      references={
        <>
          <ComposerAsset
            label={primaryCopy.primaryVideo}
            actionLabel={primaryCopy.choosePrimaryVideo}
            {...(sourceLabel ? { title: sourceLabel } : {})}
            removeLabel={primaryCopy.removePrimaryVideo}
            primaryVideo
            kind="Video"
            previewUrl={previewUrl}
            onClick={onChooseSource}
            {...(sourceTriggerRef ? { buttonRef: sourceTriggerRef } : {})}
            onRemove={onRemoveSource}
          />
          {sourceRecovery}
          {annotationReferences}
          {onAddReference ? (
            <ComposerAddAsset label={chinese ? '添加辅助参考' : 'Add reference'} onClick={onAddReference} />
          ) : null}
          {referenceContent}
        </>
      }
      prompt={
        <>
          {promptUnused ? <p>{chinese ? '此操作只使用风格参数，不发送提示词。原草稿文本保留，切回其他操作后可继续使用。' : 'This operation uses style settings, not a prompt. Your draft text is retained for other operations.'}</p> : operation === 'edit' ? (
            <UnifiedVideoPromptEditor
              ref={promptEditorRef}
              editorRootRef={promptRootRef}
              value={draft.prompt}
              bindings={draft.annotationPrompt?.bindings ?? []}
              materials={annotationMaterials}
              scopeKey={scopeKey}
              chinese={chinese}
              disabled={disabled}
              ariaLabel={chinese ? '视频操作要求' : 'Video instructions'}
              onSelectEntry={onSelectEntry}
              historyMetadata={historyMetadata}
              onRestoreMetadata={onRestoreMetadata}
              externalChangeAsTransaction
              onChange={(prompt) => onChange({ prompt })}
            />
          ) : (
            <ComposerPrompt
              ref={promptRef}
              aria-label={chinese ? '视频操作要求' : 'Video instructions'}
              value={draft.prompt}
              onChange={(event) => onChange({ prompt: event.target.value })}
              placeholder={chinese ? '描述后续画面…' : 'Describe what happens next…'}
            />
          )}
        </>
      }
      model={{ ...model, searchLabel: false }}
      mode={mode}
      {...(operationChoice ? { operationChoice } : {})}
      parameters={
        <>
          <VideoParameterPicker
            aspectRatio={draft.aspectRatio ?? 'adaptive'}
            resolution={draft.resolution}
            duration={draft.duration}
            capabilities={capabilities}
            operation={operation}
            chinese={chinese}
            onChange={onChange}
            secondaryContent={moreControls}
          />
          {operation === 'edit' ? <VideoOperationSettingsSummary draft={draft} chinese={chinese} /> : null}
        </>
      }
      action={
        operation === 'extend' ? (
          <VideoDurationPicker
            duration={draft.duration}
            capabilities={capabilities}
            onChange={(duration) => onChange({ duration })}
            chinese={chinese}
          />
        ) : (
          promptUnused ? null : advanced
        )
      }
      submit={children}
    />
  )
}
