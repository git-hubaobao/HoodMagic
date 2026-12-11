import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import type { ReactNode } from 'react'

export type ImageEditParameterDraft = Readonly<
  Pick<
    WorkflowImageGenerationNode['data'],
    'providerProfileId' | 'modelConfigId' | 'size' | 'quality' | 'outputFormat' | 'aspectRatio' | 'resolutionTier'
  > & { editSizeOverride?: string }
>

export type ImageMaskEditorCopy = Readonly<{
  toolbarLabel: string
  brush: string
  eraser: string
  brushSize: string
  undo: string
  redo: string
  clear: string
  canvasLabel: string
  promptLabel: string
  promptPlaceholder: string
  cancel: string
  submit: string
  submitting: string
  maskRequired: string
  promptRequired: string
  imageLoadFailed: string
  maskTooLarge: string
  submitFailed: string
  submitInBackground?: string
  select?: string
  rectangle?: string
  arrow?: string
  text?: string
  imageOverlay?: string
  fitCanvas?: string
  saveDraft?: string
  savingDraft?: string
}>

export type ImageMaskEditorSubmission = Readonly<{
  prompt: string
  maskBytes: ArrayBuffer
  width: number
  height: number
  sizeOverride?: string
  parameters?: ImageEditParameterDraft
}>

export type ImageMaskEditorDraft = Readonly<{
  prompt: string
  maskBytes?: ArrayBuffer
  width?: number
  height?: number
}>

export type ImageMaskEditorProps = Readonly<{
  src: string
  alt: string
  copy: ImageMaskEditorCopy
  initialPrompt: string
  initialParameters?: ImageEditParameterDraft
  parameterControls?: ReactNode
  onCancel: () => void
  onSubmit: (submission: ImageMaskEditorSubmission) => Promise<void>
  presentation?: 'modal' | 'embedded'
  initialMask?: { base64: string; mimeType: 'image/png' } | undefined
  onSaveDraft?: ((draft: ImageMaskEditorDraft) => Promise<void>) | undefined
  onDraftChanged?: ((draft: { prompt: string }) => void) | undefined
  onDirtyChanged?: ((dirty: boolean) => void) | undefined
  submitDisabled?: boolean
  submitDisabledReason?: string | undefined
  saveDisabled?: boolean
}>
