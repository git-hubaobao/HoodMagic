import type { WorkflowDocument, WorkflowImageAssetNode, WorkflowVideoAssetNode } from '@hoodmagic/video-core'
import type { CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../../../../shared/ipc/canvasLocalMedia'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../../../shared/workbench/managedContentLocator'

export type LocalMediaAsset = WorkflowImageAssetNode | WorkflowVideoAssetNode
export type LocalMediaAction = Exclude<CanvasLocalMediaRequest['action'], { kind: 'render_sequence' | 'run_recipe' }>
export type LocalMediaChoice = 'first' | 'last' | 'at' | 'separate' | 'crop'
export type LocalMediaFields = {
  choice: LocalMediaChoice
  atMs: string
  width: string
  height: string
  useRegion: boolean
  x: string
  y: string
  cropWidth: string
  cropHeight: string
}

export function isLocalMediaAsset(node: WorkflowDocument['nodes'][number] | undefined): node is LocalMediaAsset {
  if (!node || (node.type !== 'image_asset' && node.type !== 'video_asset')) return false
  const { assetId, assetUrl, status, placeholder } = node.data
  if (!assetId || placeholder || status !== 'Active') return false
  const scheme = node.type === 'video_asset' ? 'hoodmagic-media' : 'hoodmagic-image'
  return assetUrl === `${scheme}://artifact/${encodeURIComponent(assetId)}` || Boolean(parseManagedContentLocator(assetUrl))
}

export function localMediaBinding(node: LocalMediaAsset): string {
  return JSON.stringify([node.id, node.type, node.data.assetId, node.data.assetUrl])
}

const integer = (value: string, min: number, max = Number.MAX_SAFE_INTEGER) => {
  if (!/^\d+$/u.test(value)) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : undefined
}

export function buildLocalMediaAction(node: LocalMediaAsset, fields: LocalMediaFields): LocalMediaAction | undefined {
  const video = node.type === 'video_asset'
  if (fields.choice !== 'crop') {
    if (!video) return undefined
    if (fields.choice === 'separate') return { kind: 'separate_av' }
    if (fields.choice === 'at') {
      const atMs = integer(fields.atMs, 0)
      return atMs === undefined ? undefined : { kind: 'extract_frame', frame: { mode: 'at', atMs } }
    }
    return { kind: 'extract_frame', frame: { mode: fields.choice } }
  }
  const width = integer(fields.width, 1, 8192)
  const height = integer(fields.height, 1, 8192)
  if (!width || !height || (video && (width % 2 || height % 2))) return undefined
  const resize = { kind: 'crop_resize', width, height } as const
  if (!fields.useRegion) return resize
  const x = integer(fields.x, 0)
  const y = integer(fields.y, 0)
  const cropWidth = integer(fields.cropWidth, 1, 8192)
  const cropHeight = integer(fields.cropHeight, 1, 8192)
  if (x === undefined || y === undefined || !cropWidth || !cropHeight ||
    (node.data.width && x + cropWidth > node.data.width) ||
    (node.data.height && y + cropHeight > node.data.height)) return undefined
  return { ...resize, crop: { x, y, width: cropWidth, height: cropHeight } }
}

const roleExtensions = {
  image: /\.(?:png|jpg|jpeg|webp|gif)$/u,
  video: /\.(?:mp4|mov|webm)$/u,
  audio: /\.(?:mp3|wav|flac|ogg|m4a|aac|opus)$/u,
}
export function localMediaPreviews(receipt: CanvasLocalMediaReceipt | undefined) {
  if (receipt?.state !== 'succeeded') return []
  return (receipt.artifacts ?? []).filter(({ role, contentId, previewUrl }) => {
    const locator = parseManagedContentLocator(previewUrl)
    return locator?.id === contentId && roleExtensions[role]?.test(contentId) &&
      previewUrl === managedContentPreviewUrl(contentId)
  })
}
