import {
  type ImagePromptTemplateType,
  isPromptTemplatePreviewAssetId,
  type PromptTemplateCategory,
  type PromptTemplateDraft,
  type PromptTemplateMediaKind,
  type VideoPromptTemplateType,
} from '@hoodmagic/storage'
import type { AssetItem } from '@hoodmagic/video-core'
import { X } from 'lucide-react'
import type { FormEvent, JSX } from 'react'
import { useEffect, useId, useRef, useState } from 'react'

import { getCopy } from '../../i18n'
import { SelectMenu } from '../SelectMenu'
import {
  getPromptTemplatePreviewAssetId,
  hasPromptTemplateReference,
  promptTemplateTypeForReference,
  resolvePromptTemplatePreview,
  safePromptTemplatePreviewUrl,
} from './promptTemplatePresentation'

export const IMAGE_TEMPLATE_TYPES = [
  'text_to_image',
  'reference_to_image',
  'image_edit',
] as const satisfies readonly ImagePromptTemplateType[]

export const VIDEO_TEMPLATE_TYPES = [
  'text_to_video',
  'first_frame_to_video',
  'first_last_frame_to_video',
  'reference_to_video',
] as const satisfies readonly VideoPromptTemplateType[]

export const changePromptTemplateMedia = (
  draft: PromptTemplateDraft,
  mediaKind: PromptTemplateMediaKind,
): PromptTemplateDraft => {
  const {
    mediaKind: _mediaKind,
    templateType: _templateType,
    recommendedParams: _recommendedParams,
    previewImageAssetId: _previewImageAssetId,
    videoCoverImageAssetId: _videoCoverImageAssetId,
    ...shared
  } = draft
  return mediaKind === 'image'
    ? {
        ...shared,
        mediaKind: 'image',
        templateType: 'text_to_image',
        recommendedParams: {},
      }
    : {
        ...shared,
        mediaKind: 'video',
        templateType: 'text_to_video',
        recommendedParams: {},
      }
}

export const changePromptTemplateReference = (
  draft: PromptTemplateDraft,
  hasReference: boolean,
): PromptTemplateDraft => {
  const type = promptTemplateTypeForReference(draft.mediaKind, hasReference, draft.templateType)
  return draft.mediaKind === 'image'
    ? { ...draft, templateType: type as ImagePromptTemplateType }
    : { ...draft, templateType: type as VideoPromptTemplateType }
}

export const changePromptTemplateField = (
  draft: PromptTemplateDraft,
  field: 'title' | 'prompt' | 'categoryId',
  value: string,
): PromptTemplateDraft => {
  if (field === 'categoryId' && !value) {
    const { categoryId: _categoryId, ...withoutCategory } = draft
    return withoutCategory as PromptTemplateDraft
  }
  return { ...draft, [field]: value } as PromptTemplateDraft
}

export const changePromptTemplatePreview = (draft: PromptTemplateDraft, assetId: string): PromptTemplateDraft => {
  const selectedAssetId = isPromptTemplatePreviewAssetId(assetId) ? assetId : undefined
  if (draft.mediaKind === 'image') {
    const {
      previewImageAssetId: _previewImageAssetId,
      videoCoverImageAssetId: _videoCoverImageAssetId,
      ...shared
    } = draft
    return selectedAssetId ? { ...shared, previewImageAssetId: selectedAssetId } : shared
  }
  const {
    previewImageAssetId: _previewImageAssetId,
    videoCoverImageAssetId: _videoCoverImageAssetId,
    ...shared
  } = draft
  return selectedAssetId ? { ...shared, videoCoverImageAssetId: selectedAssetId } : shared
}

type PromptTemplateEditorProps = Readonly<{
  draft: PromptTemplateDraft
  categories: readonly PromptTemplateCategory[]
  assets?: readonly AssetItem[]
  headingId?: string
  saveError?: string
  busy?: boolean
  language: 'zh' | 'en'
  onChange: (draft: PromptTemplateDraft) => void
  onSubmit: (draft: PromptTemplateDraft) => Promise<void> | void
  onCancel: () => void
}>

export function PromptTemplateEditor({
  draft,
  categories,
  assets = [],
  headingId,
  saveError,
  busy = false,
  language,
  onChange,
  onSubmit,
  onCancel,
}: PromptTemplateEditorProps): JSX.Element {
  const copy = getCopy(language).templates
  const mediaSelectId = useId()
  const categorySelectId = useId()
  const previewSelectId = useId()
  const formRef = useRef<HTMLFormElement | null>(null)
  const titleRef = useRef<HTMLInputElement | null>(null)
  const promptRef = useRef<HTMLTextAreaElement | null>(null)
  const [validationError, setValidationError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const selectedPreviewAssetId = getPromptTemplatePreviewAssetId(draft) ?? ''
  const previewAssets = assets.filter(
    (asset) =>
      asset.assetType === 'Image' && isPromptTemplatePreviewAssetId(asset.id) && safePromptTemplatePreviewUrl(asset),
  )
  const selectedPreviewAsset = previewAssets.find((asset) => asset.id === selectedPreviewAssetId)
  const previewSelectionUnavailable = Boolean(selectedPreviewAssetId && !selectedPreviewAsset)
  const previewUrl = resolvePromptTemplatePreview(draft, previewAssets)
  const previewAlt = selectedPreviewAsset?.name.trim() || draft.title

  useEffect(() => {
    if (!draft.id) titleRef.current?.focus()
  }, [draft.id])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (submitting || busy) return
    if (!draft.title.trim() || !draft.prompt.trim()) {
      setValidationError(copy.validation)
      if (!draft.title.trim()) titleRef.current?.focus()
      else promptRef.current?.focus()
      return
    }
    setValidationError('')
    setSubmitting(true)
    try {
      await onSubmit(draft)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      aria-busy={submitting ? 'true' : undefined}
      className="prompt-template-editor"
      onSubmit={(event) => void handleSubmit(event)}
      ref={formRef}
    >
      <header className="prompt-template-editor-header">
        <div className="prompt-template-editor-heading">
          <p className="prompt-template-editor-kicker">{copy.title}</p>
          <h2 id={headingId}>{draft.id ? copy.editorEdit : copy.editorCreate}</h2>
        </div>
        <button aria-label={copy.cancel} className="prompt-template-editor-close" disabled={submitting || busy} onClick={onCancel} type="button">
          <X aria-hidden="true" size={18} />
        </button>
      </header>

      <div className="prompt-template-editor-body">
        {validationError ? <p role="alert">{validationError}</p> : null}
        {saveError ? (
          <div className="prompt-template-editor-save-error">
            <p role="alert">{saveError}</p>
            <button onClick={() => formRef.current?.requestSubmit()} type="button">
              {copy.retry}
            </button>
          </div>
        ) : null}

        <div className="prompt-template-editor-form">
          <div className="prompt-template-editor-primary-grid">
            <label>
              <span>{copy.titleField}</span>
              <input
                name="title"
                onChange={(event) => onChange(changePromptTemplateField(draft, 'title', event.target.value))}
                ref={titleRef}
                value={draft.title}
              />
            </label>
            <label htmlFor={mediaSelectId}>
              <span>{copy.media}</span>
              <SelectMenu
                ariaLabel={copy.media}
                id={mediaSelectId}
                onChange={(value) => onChange(changePromptTemplateMedia(draft, value as PromptTemplateMediaKind))}
                options={[
                  { value: 'image', label: copy.image },
                  { value: 'video', label: copy.video },
                ]}
                value={draft.mediaKind}
              />
            </label>
            <label htmlFor={categorySelectId}>
              <span>{copy.category}</span>
              <SelectMenu
                ariaLabel={copy.category}
                id={categorySelectId}
                onChange={(value) => onChange(changePromptTemplateField(draft, 'categoryId', value))}
                options={[
                  { value: '', label: copy.rootCategory },
                  ...categories.map((category) => ({
                    value: category.id,
                    label: category.name,
                  })),
                ]}
                value={draft.categoryId ?? ''}
              />
            </label>
          </div>
          <label className="prompt-template-editor-wide">
            <span>{copy.promptField}</span>
            <textarea
              name="prompt"
              onChange={(event) => onChange(changePromptTemplateField(draft, 'prompt', event.target.value))}
              ref={promptRef}
              rows={5}
              value={draft.prompt}
            />
          </label>
          <div className="prompt-template-editor-media-grid">
            <div className="prompt-template-editor-media-fields">
              <label className="prompt-template-editor-check">
                <input
                  checked={hasPromptTemplateReference(draft.templateType)}
                  onChange={(event) => onChange(changePromptTemplateReference(draft, event.target.checked))}
                  type="checkbox"
                />
                <span>{copy.referenceMaterial}</span>
                <span>{hasPromptTemplateReference(draft.templateType) ? copy.referenceYes : copy.referenceNo}</span>
              </label>
              <label htmlFor={previewSelectId}>
                <span>{copy.preview}</span>
                <SelectMenu
                  ariaLabel={copy.selectPreview}
                  id={previewSelectId}
                  onChange={(value) => onChange(changePromptTemplatePreview(draft, value))}
                  options={[
                    { value: '', label: copy.noPreview },
                    ...(previewSelectionUnavailable
                      ? [{ value: selectedPreviewAssetId, label: copy.noPreview, disabled: true }]
                      : []),
                    ...previewAssets.map((asset) => ({ value: asset.id, label: asset.name })),
                  ]}
                  value={selectedPreviewAssetId}
                />
              </label>
            </div>
            <div className="prompt-template-preview">
              {previewUrl ? <img alt={previewAlt} src={previewUrl} /> : <span>{copy.noPreview}</span>}
            </div>
          </div>
        </div>
      </div>

      <footer className="prompt-template-editor-footer">
        <span aria-hidden="true" className="prompt-template-editor-footer-spacer" />
        <div className="prompt-template-editor-actions">
          <button disabled={submitting || busy} onClick={onCancel} type="button">
            {copy.cancel}
          </button>
          <button disabled={submitting || busy} type="submit">
            {copy.save}
          </button>
        </div>
      </footer>
    </form>
  )
}
