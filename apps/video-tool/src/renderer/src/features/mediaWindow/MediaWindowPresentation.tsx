import { ArrowLeft, Download, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { ActionMenu } from '../../components/ActionMenu'
import { SelectMenu } from '../../components/SelectMenu'
import type { MediaWindowEditorDraft } from './MediaWindowEditorModel'

/** Controlled UI only: neither Chat nor Canvas business APIs/stores are imported. */
export function MediaWindowEditToolbar({
  kind,
  title,
  language,
  processing,
  downloadBusy,
  onLeave,
  onClose,
  onDownload,
}: {
  kind: 'image' | 'video'
  title: string
  language: 'zh' | 'en'
  processing: boolean
  downloadBusy: boolean
  onLeave(): void
  onClose?: (() => void) | undefined
  onDownload(): void
}) {
  const zh = language === 'zh'
  if (kind === 'video') {
    return (
      <header className="media-window__edit-toolbar media-window__edit-toolbar--video">
        <strong title={title}>{zh ? '高级编辑' : 'Advanced edit'}</strong>
        <ActionMenu
          label={zh ? '视频操作' : 'Video actions'}
          iconOnly
          className="media-window__video-actions"
          items={[
            {
              id: 'download',
              label: downloadBusy ? (zh ? '正在下载…' : 'Downloading…') : zh ? '下载视频' : 'Download video',
              disabled: downloadBusy,
              onSelect: onDownload,
            },
          ]}
        />
        <button type="button" onClick={onLeave} disabled={processing} aria-label={zh ? '返回预览' : 'Back to preview'}>
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        {onClose ? <button type="button" onClick={onClose} disabled={processing} aria-label={zh ? '关闭媒体' : 'Close media'}>
          <X size={18} aria-hidden="true" />
        </button> : null}
      </header>
    )
  }
  return (
    <header className="media-window__edit-toolbar">
      <button type="button" onClick={onLeave} disabled={processing}>
        <ArrowLeft size={16} aria-hidden="true" />
        {zh ? '返回预览' : 'Back to preview'}
      </button>
      <strong title={title}>
        {kind === 'image' ? (zh ? '编辑图片' : 'Edit image') : zh ? '编辑视频' : 'Edit video'}
      </strong>
      <button className="media-window__download" type="button" disabled={downloadBusy} onClick={onDownload}>
        <Download size={16} aria-hidden="true" />
        {downloadBusy
          ? zh
            ? '正在下载…'
            : 'Downloading…'
          : kind === 'image'
            ? zh
              ? '下载图片'
              : 'Download image'
            : zh
              ? '下载视频'
              : 'Download video'}
      </button>
      {onClose ? <button type="button" onClick={onClose} disabled={processing} aria-label={zh ? '关闭媒体' : 'Close media'}>
        <X size={18} aria-hidden="true" />
      </button> : null}
    </header>
  )
}

type ImageDraft = Extract<MediaWindowEditorDraft, { kind: 'image' }>
export function ImageWindowParameters({
  draft,
  models,
  language,
  disabled,
  modelControl,
  onChange,
}: {
  draft: ImageDraft
  models: readonly RendererGenerationRuntimeModelDto[]
  language: 'zh' | 'en'
  disabled: boolean
  modelControl: ReactNode
  onChange(patch: Partial<ImageDraft>): void
}) {
  const model = models.find((candidate) => candidate.modelConfigId === draft.modelConfigId)
  const capabilities = model?.mediaKind === 'image' ? model.capabilities : undefined
  const zh = language === 'zh'
  return (
    <>
      {modelControl}
      <SelectMenu
        value={draft.size}
        appearance="text"
        ariaLabel={zh ? '图片尺寸' : 'Image size'}
        disabled={disabled}
        options={(capabilities?.supportedSizes ?? []).map((value) => ({ value, label: value }))}
        onChange={(size) => onChange({ size })}
      />
      <SelectMenu
        value={draft.quality}
        appearance="text"
        ariaLabel={zh ? '图片质量' : 'Image quality'}
        disabled={disabled}
        options={(capabilities?.supportedQualities ?? []).map((value) => ({ value, label: value }))}
        onChange={(quality) => onChange({ quality: quality as ImageDraft['quality'] })}
      />
      <SelectMenu
        value={draft.outputFormat}
        appearance="text"
        ariaLabel={zh ? '输出格式' : 'Output format'}
        disabled={disabled}
        options={(capabilities?.supportedFormats ?? []).map((value) => ({ value, label: value.toUpperCase() }))}
        onChange={(outputFormat) => onChange({ outputFormat: outputFormat as ImageDraft['outputFormat'] })}
      />
    </>
  )
}

export function MediaWindowLocalFeedback({
  message,
  error,
  language,
  onDismiss,
}: {
  message: string
  error?: boolean
  language: 'zh' | 'en'
  onDismiss(): void
}) {
  return (
    <div className="media-window__local-feedback">
      <p role={error ? 'alert' : 'status'}>{message}</p>
      <button type="button" aria-label={language === 'zh' ? '关闭提示' : 'Dismiss notification'} onClick={onDismiss}>
        <X aria-hidden="true" size={16} />
      </button>
    </div>
  )
}

export function maskBytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}
