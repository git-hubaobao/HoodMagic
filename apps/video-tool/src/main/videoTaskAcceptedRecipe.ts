import { immutableJsonSnapshot, type JsonObject } from '@hoodmagic/generation-core'
import {
  type AssetItem,
  sanitizeVideoTaskAcceptedRecipe,
  VIDEO_OPERATION_PARAMETER_KEYS,
  type VideoContentItem,
  type VideoGenerationRequest,
  type VideoTask,
  type VideoTaskAcceptedRecipe,
  type VideoTaskAcceptedReference,
} from '@hoodmagic/video-core'
import type { VideoOperationSource } from './features/generation/video/VideoOperationCompiler'

const fields = [
  ...VIDEO_OPERATION_PARAMETER_KEYS,
  'modelConfigId',
  'model',
  'provider',
  'resolution',
  'ratio',
  'duration',
  'generateAudio',
  'seed',
  'watermark',
  'returnLastFrame',
  'primarySource',
  'annotationDocument',
  'annotationPrompt',
  'attachments',
  'outputFormat',
  'extendDirection',
  'editRange',
] as const
const freeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

/** Capture while Main still knows the original binding. Never reverse-map an uploaded OSS URL later. */
export const captureAcceptedVideoReference = (
  item: Exclude<VideoContentItem, { type: 'text' }>,
  order: number,
  assets: readonly AssetItem[],
  sources: readonly VideoOperationSource[],
  exact?: VideoOperationSource,
): VideoTaskAcceptedReference => {
  const mediaKind = item.type === 'image_url' ? 'image' : item.type === 'video_url' ? 'video' : 'audio'
  const assetType = mediaKind === 'image' ? 'Image' : mediaKind === 'video' ? 'Video' : 'Audio'
  const url =
    item.type === 'image_url' ? item.image_url.url : item.type === 'video_url' ? item.video_url.url : item.audio_url.url
  const matchingAssets = assets.filter(
    (asset) => asset.assetType === assetType && (asset.assetUrl === url || asset.url === url),
  )
  const candidates = sources
    .filter((source) => source.url === url)
    .filter((source) => {
      const identity = source.identity
      return (
        identity.kind !== 'asset' ||
        assets.some((asset) => asset.id === identity.assetId && asset.assetType === assetType)
      )
    })
  const identities = new Map(candidates.map((source) => [JSON.stringify(source.identity), source]))
  for (const asset of matchingAssets) {
    const identity = { kind: 'asset' as const, assetId: asset.id },
      key = JSON.stringify(identity)
    if (!identities.has(key)) identities.set(key, { identity, url })
  }
  const selected = exact ?? (identities.size === 1 ? [...identities.values()][0] : undefined)
  const selectedIdentity = selected?.identity
  const selectedAsset =
    selectedIdentity?.kind === 'asset'
      ? assets.find((asset) => asset.id === selectedIdentity.assetId && asset.assetType === assetType)
      : undefined
  const name = item.name ?? selectedAsset?.fileName ?? selectedAsset?.name
  const contentHash = selected?.contentHash ?? selectedAsset?.contentHash
  return {
    source: selected?.identity ?? { kind: 'unresolved' },
    mediaKind,
    order,
    ...(item.role === undefined ? {} : { role: item.role }),
    ...(name === undefined ? {} : { name: name.split(/[\\/]/u).at(-1)!.slice(0, 1_024) }),
    ...(contentHash === undefined ? {} : { contentHash }),
  }
}

/** Called with admitted request fields and pre-annotation typed input bindings, not OSS content. */
export const createAcceptedVideoTaskRecipe = (
  request: VideoGenerationRequest,
  references: readonly VideoTaskAcceptedReference[],
): VideoTaskAcceptedRecipe => {
  const recipe = sanitizeVideoTaskAcceptedRecipe({
    version: 1,
    inputSnapshot: { prompt: request.prompt, references },
    configurationSnapshot: {
      ...Object.fromEntries(fields.filter((key) => request[key] !== undefined).map((key) => [key, request[key]])),
      generationMode: request.mode,
      ...(request.tools === undefined
        ? {}
        : { enableWebSearch: request.tools.some((tool) => tool.type === 'web_search') }),
    },
  })
  if (!recipe)
    throw Object.assign(new Error('Accepted video recipe is invalid.'), { code: 'video_generation_request_invalid' })
  return freeze(recipe)
}

/** Injectable resolver port. Read-only; no current draft/catalog/URL reverse lookup. */
export async function readAcceptedVideoOperationFromTask(task: VideoTask): Promise<
  | Readonly<{
      inputSnapshot: JsonObject
      configurationSnapshot: JsonObject
    }>
  | undefined
> {
  const recipe = sanitizeVideoTaskAcceptedRecipe(task.acceptedRecipe)
  if (!recipe) return undefined
  return {
    inputSnapshot: immutableJsonSnapshot(JSON.parse(JSON.stringify(recipe.inputSnapshot)) as Record<string, unknown>),
    configurationSnapshot: immutableJsonSnapshot(
      JSON.parse(JSON.stringify(recipe.configurationSnapshot)) as Record<string, unknown>,
    ),
  }
}
