import type { StagedImageReferencePublicDto } from '@hoodmagic/image-core'

import type { VideoToolApi } from '../../../shared/video'

export type StagedReferenceTrayItem = Readonly<StagedImageReferencePublicDto>

export type ImageReferenceStagingApi = Pick<
  VideoToolApi,
  'pickAndStageImageReferences' | 'stageImageReferences' | 'stageImageArtifactReference' | 'releaseImageReferences'
>

export type ImageReferenceTrayMutation = Readonly<{
  items: readonly StagedReferenceTrayItem[]
  releaseReferenceIds: readonly string[]
}>

export const imageReferenceClipboardFiles = (clipboard: Pick<DataTransfer, 'files' | 'items'>): File[] => {
  const files = Array.from(clipboard.files)
  return files.length ? files : Array.from(clipboard.items)
    .filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => file !== null)
}

const toStagedReferenceTrayItem = (item: StagedImageReferencePublicDto): StagedReferenceTrayItem => ({
  ...(item.retention === 'chat_draft' ? { retention:'chat_draft' as const } : {}),
  source: 'staged_file',
  referenceId: item.referenceId,
  name: item.name,
  mimeType: item.mimeType,
  size: item.size,
  width: item.width,
  height: item.height,
  ...(item.previewUrl === `hoodmagic-image://staged-reference/${item.referenceId}` ? { previewUrl: item.previewUrl } : {}),
  expiresAt: item.expiresAt,
})

export const mergeStagedImageReferences = (
  current: readonly StagedReferenceTrayItem[],
  incoming: readonly StagedImageReferencePublicDto[],
): readonly StagedReferenceTrayItem[] => {
  const seen = new Set<string>()
  const merged: StagedReferenceTrayItem[] = []

  for (const item of [...current, ...incoming]) {
    if (seen.has(item.referenceId)) continue
    seen.add(item.referenceId)
    merged.push(toStagedReferenceTrayItem(item))
  }

  return merged
}

export const removeStagedImageReference = (
  current: readonly StagedReferenceTrayItem[],
  referenceId: string,
): ImageReferenceTrayMutation => {
  const found = current.some((item) => item.referenceId === referenceId)

  return {
    items: current.filter((item) => item.referenceId !== referenceId).map(toStagedReferenceTrayItem),
    releaseReferenceIds: found ? [referenceId] : [],
  }
}

export const replaceStagedImageReferences = (
  current: readonly StagedReferenceTrayItem[],
  replacement: readonly StagedImageReferencePublicDto[],
): ImageReferenceTrayMutation => {
  const items = mergeStagedImageReferences([], replacement)
  const retainedIds = new Set(items.map((item) => item.referenceId))
  const releasedIds = new Set<string>()
  const releaseReferenceIds: string[] = []

  for (const item of current) {
    if (retainedIds.has(item.referenceId) || releasedIds.has(item.referenceId)) continue
    releasedIds.add(item.referenceId)
    releaseReferenceIds.push(item.referenceId)
  }

  return { items, releaseReferenceIds }
}

export const clearStagedImageReferences = (current: readonly StagedReferenceTrayItem[]): ImageReferenceTrayMutation => {
  const seen = new Set<string>()
  const releaseReferenceIds: string[] = []

  for (const item of current) {
    if (seen.has(item.referenceId)) continue
    seen.add(item.referenceId)
    releaseReferenceIds.push(item.referenceId)
  }

  return { items: [], releaseReferenceIds }
}

export const isStagedImageReferenceExpired = (item: StagedReferenceTrayItem, nowMs = Date.now()): boolean => {
  if (item.retention === 'chat_draft') return false
  const expiresAtMs = Date.parse(item.expiresAt)
  return !Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs
}

export const stagePickedImageReferences = async (
  api: ImageReferenceStagingApi,
): Promise<readonly StagedReferenceTrayItem[]> => {
  const staged = await api.pickAndStageImageReferences()
  return staged.map(toStagedReferenceTrayItem)
}

export const stageFileImageReferences = async (
  files: readonly File[],
  api: ImageReferenceStagingApi,
): Promise<readonly StagedReferenceTrayItem[]> => {
  type DeclaredMimeType = Parameters<
    ImageReferenceStagingApi['stageImageReferences']
  >[0]['entries'][number]['declaredMimeType']

  const entries = await Promise.all(
    files.map(async (file) => ({
      name: file.name,
      declaredMimeType: file.type as DeclaredMimeType,
      bytes: await file.arrayBuffer(),
    })),
  )
  const staged = await api.stageImageReferences({ entries })
  return staged.map(toStagedReferenceTrayItem)
}

export const stageArtifactImageReference = async (
  artifactId: string,
  api: ImageReferenceStagingApi,
): Promise<StagedReferenceTrayItem> => {
  const staged = await api.stageImageArtifactReference({ artifactId })
  return toStagedReferenceTrayItem(staged)
}

export const releaseStagedImageReferences = async (
  referenceIds: readonly string[],
  api: ImageReferenceStagingApi,
): Promise<void> => {
  const uniqueReferenceIds: string[] = []
  const seen = new Set<string>()

  for (const referenceId of referenceIds) {
    if (referenceId.length === 0 || seen.has(referenceId)) continue
    seen.add(referenceId)
    uniqueReferenceIds.push(referenceId)
  }

  if (uniqueReferenceIds.length === 0) return
  await api.releaseImageReferences({ referenceIds: uniqueReferenceIds })
}
