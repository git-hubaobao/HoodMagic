import type { VideoGenerationRequest } from './shared/types/videoGeneration'
import type {
  VideoContentRole,
  VideoGenerationMode,
  VideoPrimarySourceIdentity,
  VideoOperationParameters,
} from './shared/types/videoGenerationPrimitives'
import { parseVideoOperationParameters, VIDEO_OPERATION_PARAMETER_KEYS } from './videoOperationParameters'

/** Main-owned history, never a Renderer request or a provider transport URL. */
export type VideoTaskAcceptedReference = Readonly<{
  source: VideoPrimarySourceIdentity | Readonly<{ kind: 'unresolved' }>
  mediaKind: 'image' | 'video' | 'audio'
  role?: VideoContentRole
  order: number
  name?: string
  contentHash?: string
}>
export type VideoTaskAcceptedRecipe = Readonly<{
  version: 1
  inputSnapshot: Readonly<{ prompt?: string; references: readonly VideoTaskAcceptedReference[] }>
  configurationSnapshot: Readonly<
    Partial<
      Pick<
        VideoGenerationRequest,
        | 'modelConfigId'
        | 'model'
        | 'provider'
        | 'resolution'
        | 'ratio'
        | 'duration'
        | 'generateAudio'
        | 'seed'
        | 'watermark'
        | 'returnLastFrame'
        | 'primarySource'
        | 'annotationDocument'
        | 'annotationPrompt'
        | 'attachments'
        | 'outputFormat'
        | 'extendDirection'
        | 'editRange'
        | keyof VideoOperationParameters
      >
    > & { generationMode?: VideoGenerationMode; enableWebSearch?: boolean }
  >
}>

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const only = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key))
const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit
const optional = (value: Record<string, unknown>, key: string, check: (value: unknown) => boolean) =>
  !Object.hasOwn(value, key) || check(value[key])
const modes = ['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'reference', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control']
const configurationKeys = [
  'modelConfigId',
  'model',
  'provider',
  'generationMode',
  'resolution',
  'ratio',
  'duration',
  'generateAudio',
  'seed',
  'watermark',
  'returnLastFrame',
  'enableWebSearch',
  ...VIDEO_OPERATION_PARAMETER_KEYS,
]

/** Bounded, exact whitelist. Invalid history is not replaced with current defaults. */
export const sanitizeVideoTaskAcceptedRecipe = (value: unknown): VideoTaskAcceptedRecipe | undefined => {
  if (!record(value) || value.version !== 1 || !only(value, ['version', 'inputSnapshot', 'configurationSnapshot']))
    return undefined
  const input = value.inputSnapshot,
    config = value.configurationSnapshot
  if (
    !record(input) ||
    !only(input, ['prompt', 'references']) ||
    !optional(input, 'prompt', (item) => text(item, 200_000)) ||
    !Array.isArray(input.references) ||
    input.references.length > 128 ||
    !record(config) ||
    !only(config, configurationKeys)
  )
    return undefined
  const orders = new Set<number>()
  for (const reference of input.references) {
    if (
      !record(reference) ||
      !only(reference, ['source', 'mediaKind', 'role', 'order', 'name', 'contentHash']) ||
      !['image', 'video', 'audio'].includes(String(reference.mediaKind)) ||
      !Number.isSafeInteger(reference.order) ||
      Number(reference.order) < 0 ||
      Number(reference.order) > 127 ||
      orders.has(Number(reference.order)) ||
      !record(reference.source) ||
      !optional(reference, 'name', (item) => text(item, 1_024)) ||
      !optional(reference, 'contentHash', (item) => typeof item === 'string' && /^[a-f0-9]{64}$/u.test(item))
    )
      return undefined
    orders.add(Number(reference.order))
    const source = reference.source
    if (
      source.kind === 'unresolved'
        ? !only(source, ['kind'])
        : !parseVideoOperationParameters({ primarySource: source })?.primarySource
    )
      return undefined
    if (reference.mediaKind !== 'video' && (source.kind === 'video_task' || source.kind === 'generation_artifact'))
      return undefined
    if (
      !optional(
        reference,
        'role',
        (role) =>
          typeof role === 'string' &&
          (reference.mediaKind === 'image'
            ? ['first_frame', 'last_frame', 'reference_image']
            : reference.mediaKind === 'video'
              ? ['reference_video']
              : ['reference_audio']
          ).includes(role),
      )
    )
      return undefined
  }
  if (
    !optional(config, 'modelConfigId', (item) => text(item, 256)) ||
    !optional(config, 'model', (item) => text(item, 256)) ||
    !optional(config, 'provider', (item) => ['hoodmagic', 'volcengine', 'minimax', 'bailian', 'moyu', 'kling', 'google'].includes(String(item))) ||
    !optional(config, 'generationMode', (item) => modes.includes(String(item))) ||
    !optional(config, 'resolution', (item) => ['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'].includes(String(item))) ||
    !optional(config, 'ratio', (item) =>
      ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(String(item)),
    ) ||
    !['duration', 'seed'].every((key) =>
      optional(config, key, (item) => typeof item === 'number' && Number.isFinite(item)),
    ) ||
    !['generateAudio', 'watermark', 'returnLastFrame', 'enableWebSearch'].every((key) =>
      optional(config, key, (item) => typeof item === 'boolean'),
    ) ||
    !parseVideoOperationParameters(config)
  )
    return undefined
  return JSON.parse(JSON.stringify(value)) as VideoTaskAcceptedRecipe
}
