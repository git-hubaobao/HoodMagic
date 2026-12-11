import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { GenerationRunStatus } from '@hoodmagic/generation-core'
import type {
  AssetStatus,
  AssetType,
  VideoArtifactSource,
  VideoContentRole,
  VideoTaskStatus,
  WorkflowNodeRun,
  WorkflowRunOutput,
} from '@hoodmagic/video-core'

import { type AppCopy, getCopy } from './catalog'

export { type AppCopy, catalog, en, getCopy, zh } from './catalog'
export { canvasNodeDisplayLabel, type CanvasNodeDisplayLabelInput } from './canvasNodeDisplayLabel'

export const localeForLanguage = (language: InterfaceLanguage): 'zh-CN' | 'en-US' =>
  language === 'zh' ? 'zh-CN' : 'en-US'

export const formatMessage = (template: string, variables: Readonly<Record<string, string | number>> = {}): string =>
  template.replace(/\{([^{}]+)\}/gu, (placeholder, key: string) =>
    Object.hasOwn(variables, key) ? String(variables[key]) : placeholder,
  )

const validDate = (value: string): Date | undefined => {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

export const formatDate = (value: string, language: InterfaceLanguage): string => {
  const date = validDate(value)
  return date
    ? new Intl.DateTimeFormat(localeForLanguage(language), {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(date)
    : '-'
}

export const formatDateTime = (value: string, language: InterfaceLanguage): string => {
  const date = validDate(value)
  return date
    ? new Intl.DateTimeFormat(localeForLanguage(language), {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date)
    : '-'
}

export const formatNumber = (value: number, language: InterfaceLanguage): string =>
  new Intl.NumberFormat(localeForLanguage(language)).format(value)

export const formatFileSize = (value: number, language: InterfaceLanguage): string =>
  new Intl.NumberFormat(localeForLanguage(language), {
    style: 'unit',
    unit: 'byte',
    unitDisplay: 'narrow',
    maximumFractionDigits: 0,
  }).format(value)

export type LocalizedCountForms = Readonly<{
  one: string
  other: string
}>

export const formatLocalizedCount = (
  count: number,
  language: InterfaceLanguage,
  forms: LocalizedCountForms,
): string => {
  const category = new Intl.PluralRules(localeForLanguage(language)).select(count)
  return formatMessage(category === 'one' ? forms.one : forms.other, {
    count: formatNumber(count, language),
  })
}

export const providerLabel = (provider: string, language: InterfaceLanguage): string => {
  const labels = getCopy(language).status.provider
  return provider === 'hoodmagic' || provider === 'volcengine' ? labels[provider] : provider
}

export const videoTaskStatusLabel = (status: VideoTaskStatus, language: InterfaceLanguage): string =>
  getCopy(language).status.videoTask[status]

export const workflowRunStatusLabel = (
  status: WorkflowNodeRun['status'] | undefined,
  language: InterfaceLanguage,
): string => getCopy(language).status.workflowRun[status ?? 'idle']

const generationRunWorkflowStatus = (status: GenerationRunStatus): WorkflowNodeRun['status'] => {
  if (status === 'accepted' || status === 'prepared' || status === 'preparing') return 'preparing'
  if (status === 'submitting') return 'submitting'
  if (status === 'queued') return 'queued'
  if (status === 'running' || status === 'finalizing') return 'running'
  if (status === 'succeeded') return 'succeeded'
  if (status === 'failed') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'interrupted') return 'interrupted'
  return 'unknown'
}

export const generationRunStatusLabel = (
  status: GenerationRunStatus | undefined,
  language: InterfaceLanguage,
): string =>
  status
    ? workflowRunStatusLabel(generationRunWorkflowStatus(status), language)
    : workflowRunStatusLabel(undefined, language)

export const assetStatusLabel = (status: AssetStatus, language: InterfaceLanguage): string =>
  getCopy(language).status.asset[status]

export const assetTypeLabel = (type: AssetType, language: InterfaceLanguage): string =>
  getCopy(language).status.assetType[type]

export const contentRoleLabel = (role: VideoContentRole, language: InterfaceLanguage): string =>
  getCopy(language).status.contentRole[role]

export const workflowOutputAvailabilityLabel = (
  availability: WorkflowRunOutput['availability'],
  language: InterfaceLanguage,
): string => getCopy(language).status.outputAvailability[availability]

export const videoArtifactSourceKindLabel = (kind: VideoArtifactSource['kind'], language: InterfaceLanguage): string =>
  getCopy(language).status.artifactSource[kind]

export type RendererErrorCode = keyof AppCopy['rendererErrors']

export class RendererLocalizedError extends Error {
  constructor(
    readonly code: RendererErrorCode,
    readonly variables: Readonly<Record<string, string | number>> = {},
  ) {
    super(formatMessage(getCopy('en').rendererErrors[code], variables))
    this.name = 'RendererLocalizedError'
  }
}

export const rendererError = (
  code: RendererErrorCode,
  variables: Readonly<Record<string, string | number>> = {},
): RendererLocalizedError => new RendererLocalizedError(code, variables)

export const workflowConnectionIssueLabel = (code: string, language: InterfaceLanguage): string => {
  if (
    code === 'missing_edge_endpoint' ||
    code === 'cycle' ||
    code === 'incompatible_handles' ||
    code === 'prompt_already_connected'
  ) {
    return getCopy(language).rendererErrors[code]
  }
  return getCopy(language).common.error
}

export type RendererErrorContext =
  | 'app.load'
  | 'app.assets'
  | 'assets.operation'
  | 'assets.load'
  | 'generation.import'
  | 'generation.upload'
  | 'generation.submit'
  | 'image.submit'
  | 'settings.save'
  | 'storage.operation'
  | 'tasks.operation'
  | 'canvas.load'
  | 'canvas.operation'
  | 'workflow.run'
  | 'download'

type ClassifiedRendererError =
  | Readonly<{
      kind: 'localized'
      code: RendererErrorCode
      variables: Readonly<Record<string, string | number>>
    }>
  | Readonly<{ kind: 'unknown' }>

const classifyRendererError = (error: unknown, context: RendererErrorContext): ClassifiedRendererError => {
  if (error instanceof RendererLocalizedError) {
    return {
      kind: 'localized',
      code: error.code,
      variables: error.variables,
    }
  }

  const errorWithCode = error as Error & Readonly<{ code?: unknown }>
  const materialCode = error instanceof Error && typeof errorWithCode.code === 'string' ? errorWithCode.code : undefined
  if (
    materialCode === 'material_source_missing' ||
    materialCode === 'material_identity_invalid' ||
    materialCode === 'material_hash_missing' ||
    materialCode === 'material_origin_unsupported' ||
    materialCode === 'material_transport_unavailable' ||
    materialCode === 'material_media_incompatible' ||
    materialCode === 'material_selection_missing' ||
    materialCode === 'material_asset_stale' ||
    materialCode === 'material_artifact_stale' ||
    materialCode === 'material_mention_invalid' ||
    materialCode === 'material_mention_unbound' ||
    materialCode === 'material_mention_cross_target' ||
    materialCode === 'material_mention_media_mismatch' ||
    materialCode === 'material_mention_model_unsupported' ||
    materialCode === 'material_mention_reference_limit' ||
    materialCode === 'material_mention_mode_conflict' ||
    materialCode === 'material_mention_selection_missing'
  ) {
    return { kind: 'localized', code: materialCode, variables: {} }
  }

  const message = error instanceof Error ? error.message : String(error)
  if (context !== 'image.submit' && /video-tool:create-video-task|VideoProviderError|createVideoTask/iu.test(message)) {
    return {
      kind: 'localized',
      code: 'videoTaskSubmissionFailed',
      variables: {},
    }
  }

  const capacity = /^Magic Canvas supports at most ([\d,]+) (nodes|edges)\.$/u.exec(message)
  if (capacity) {
    const capacityCount = capacity[1]
    if (capacityCount === undefined) {
      return { kind: 'unknown' }
    }
    return {
      kind: 'localized',
      code: capacity[2] === 'nodes' ? 'capacityNodes' : 'capacityEdges',
      variables: { count: Number(capacityCount.replaceAll(',', '')) },
    }
  }

  return { kind: 'unknown' }
}

const contextualRendererRecovery = (context: RendererErrorContext, language: InterfaceLanguage): string => {
  const copy = getCopy(language)
  switch (context) {
    case 'app.load':
      return copy.app.initialLoadFailed
    case 'app.assets':
      return copy.app.assetLoadFailed
    case 'assets.operation':
      return copy.assets.operationFailed
    case 'assets.load':
      return copy.assets.listLoadFailed
    case 'generation.import':
      return copy.generate.importFailed
    case 'generation.upload':
      return copy.generate.errors.localUploadFailed
    case 'generation.submit':
    case 'image.submit':
      return copy.generate.submitFailed
    case 'settings.save':
      return copy.settings.saveFailed
    case 'storage.operation':
      return copy.storage.operationFailed
    case 'tasks.operation':
      return copy.tasks.operationFailed
    case 'canvas.load':
      return copy.canvas.unavailable
    case 'canvas.operation':
      return copy.rendererErrors.canvasOperationFailed
    case 'workflow.run':
      return copy.rendererErrors.workflowRunFailed
    case 'download':
      return copy.tasks.errors.download
  }
}

export const rendererErrorMessage = (
  error: unknown,
  language: InterfaceLanguage,
  context: RendererErrorContext = 'canvas.operation',
): string => {
  const classified = classifyRendererError(error, context)
  if (classified.kind === 'localized') {
    return formatMessage(
      getCopy(language).rendererErrors[classified.code],
      classified.code === 'capacityNodes' || classified.code === 'capacityEdges'
        ? {
            count: formatNumber(Number(classified.variables.count), language),
          }
        : classified.variables,
    )
  }

  return contextualRendererRecovery(context, language)
}

export const rendererTaskFailureDetail = (
  error: VideoFailureDisplay | undefined,
  language: InterfaceLanguage,
): string => {
  const localized = localizedVideoFailure(error, language)
  if (localized) return localized
  const message = typeof error?.message === 'string' ? error.message.trim().replace(/\s+/gu, ' ') : ''
  return message.length > 0 ? message.slice(0, 2_000) : getCopy(language).tasks.unknownFailure
}

export const rendererVideoFailureDetail = (error: VideoFailureDisplay | undefined, language: InterfaceLanguage): string =>
  localizedVideoFailure(error, language) ?? contextualRendererRecovery('generation.submit', language)
import { localizedVideoFailure, type VideoFailureDisplay } from './videoFailure'
