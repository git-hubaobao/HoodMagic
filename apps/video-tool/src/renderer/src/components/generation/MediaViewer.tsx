import type { InterfaceLanguage } from '@hoodmagic/storage'
import { type JSX, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getCopy } from '../../i18n'
import { ModalSurface } from '../ModalSurface'
import { type ImageEditParameterDraft, ImageMaskEditor, type ImageMaskEditorSubmission } from './ImageMaskEditor'
import { MediaViewerContent } from './MediaViewerContent'

export type { MediaViewerTransform } from './MediaViewerTransform'
export { clampMediaViewerScale, initialMediaViewerTransform, zoomMediaViewerAtPoint } from './MediaViewerTransform'

export type MediaViewerItem = Readonly<{
  kind: 'image' | 'video'
  src: string
  alt: string
  artifactId?: string
}>
export type MediaViewerMaskedEditRequest = ImageMaskEditorSubmission & Readonly<{ artifactId: string }>
export type MediaViewerProps = Readonly<{
  item: MediaViewerItem
  language: InterfaceLanguage
  onClose: () => void
  initialEditing?: boolean
  initialEditParameters?: ImageEditParameterDraft
  onCreateMaskedEdit?: (request: MediaViewerMaskedEditRequest) => Promise<void>
}>

/** Generic preview host. Chat and Canvas business entries use MediaWorkspaceDialog. */
export function MediaViewer({
  item,
  language,
  onClose,
  onCreateMaskedEdit,
  initialEditing = false,
  initialEditParameters,
}: MediaViewerProps): JSX.Element {
  const copy = getCopy(language).generate.messageStream.mediaViewer
  const titleId = `media-viewer-${useId().replaceAll(':', '')}`
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const [editing, setEditing] = useState(initialEditing)
  const canEditMask = item.kind === 'image' && item.artifactId !== undefined && onCreateMaskedEdit !== undefined
  if (editing && item.kind === 'image' && item.artifactId && onCreateMaskedEdit) {
    return (
      <ImageMaskEditor
        alt={item.alt}
        copy={copy.maskedEdit}
        {...(initialEditParameters ? { initialParameters: initialEditParameters } : {})}
        initialPrompt=""
        onCancel={() => (initialEditing ? onClose() : setEditing(false))}
        onSubmit={async (submission) => {
          await onCreateMaskedEdit({ ...submission, artifactId: item.artifactId as string })
          onClose()
        }}
        src={item.src}
      />
    )
  }
  const viewer = (
    <ModalSurface
      backdropClassName="media-viewer-backdrop"
      initialFocusRef={closeRef}
      labelledBy={titleId}
      onClose={onClose}
      open
      surfaceClassName="media-viewer"
    >
      <MediaViewerContent
        item={item}
        language={language}
        titleId={titleId}
        closeRef={closeRef}
        onClose={onClose}
        onEdit={canEditMask ? () => setEditing(true) : undefined}
        autoPlay={item.kind === 'video'}
        dismissOnStageClick
      />
    </ModalSurface>
  )
  return createPortal(viewer, document.body)
}
