import { ProviderTransportError } from '@hoodmagic/video-core'
import type {
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderProfile,
} from '../mediaConfigurationV5Contracts'

export type ProviderModelDiscoveryStrategy = 'remote' | 'builtin' | 'hybrid'

export type ProviderModelDiscoveryCandidate = Readonly<{
  upstreamModel: string
  displayLabel: string
  /** Present only when supplied as an official, stable family field. */
  modelFamily?: string
  directoryConflict?: boolean
  /** Bounded, safe directory evidence; never a runtime admission claim. */
  directory?: Readonly<{
    mediaKind: 'text' | 'image' | 'video' | 'audio' | 'unclassified'
    audioCategory?: 'speech' | 'audio_output' | 'audio_understanding'
    capabilities: readonly string[]
    requestModalities: readonly ('Text' | 'Image' | 'Audio' | 'Video')[]
    responseModalities: readonly ('Text' | 'Image' | 'Audio' | 'Video')[]
  }>
}>

export type ProviderModelDiscoveryRequest = Readonly<{
  providerInstallationId: string
  providerProfile: ProviderConfigurationV5ProviderProfile
  providerConnection: ProviderConfigurationV5ProviderConnection
  signal?: AbortSignal
}>

export type ProviderModelDiscoveryResponse = Readonly<{
  strategy: ProviderModelDiscoveryStrategy
  models: readonly ProviderModelDiscoveryCandidate[]
  warnings?: readonly ProviderModelDiscoveryFailureReasonCode[]
  /**
   * True only when the adapter completed a reviewed remote-directory contract.
   * Builtin catalogs and adapters that cannot prove a complete remote scope
   * must omit this value so they can never evidence an upstream withdrawal.
   */
  remoteDirectoryComplete?: true
}>

export type ProviderModelDiscoveryPageRequest = ProviderModelDiscoveryRequest &
  Readonly<{
    cursor?: string | undefined
  }>

export type ProviderModelDiscoveryPage = Readonly<{
  models: readonly ProviderModelDiscoveryCandidate[]
  nextCursor?: string
}>

export type ProviderModelDiscoveryRemotePageLoader = (
  request: ProviderModelDiscoveryPageRequest,
) => Promise<ProviderModelDiscoveryPage>

export type ProviderModelDiscoveryFailureReasonCode =
  | 'provider_model_discovery_authentication_failed'
  | 'provider_model_discovery_permission_denied'
  | 'provider_model_discovery_endpoint_not_found'
  | 'provider_model_discovery_rate_limited'
  | 'provider_model_discovery_service_unavailable'
  | 'provider_model_discovery_network_failed'
  | 'provider_model_discovery_request_incompatible'
  | 'provider_model_discovery_timed_out'
  | 'provider_model_discovery_cancelled'
  | 'provider_model_discovery_pagination_loop'
  | 'provider_model_discovery_page_limit_exceeded'
  | 'provider_model_discovery_response_invalid'
  | 'provider_model_discovery_response_too_large'
  | 'network_proxy_unreachable'
  | 'network_proxy_authentication'
  | 'network_connection'
  | 'network_dns'
  | 'network_fake_ip'
  | 'network_tls'
  | 'network_timeout'
  | 'network_cancelled'
  | 'network_target_invalid'
  | 'network_target_forbidden'
  | 'provider_transport_target_invalid'
  | 'provider_transport_target_forbidden'
  | 'network_unsupported_proxy'
  | 'network_capacity'

export class ProviderModelDiscoveryError extends Error {
  constructor(readonly reasonCode: ProviderModelDiscoveryFailureReasonCode) {
    super(reasonCode)
    this.name = 'ProviderModelDiscoveryError'
  }
}

/** Main-only projection: never carry transport details, causes or raw messages into IPC. */
export const sanitizeDiscoveryFailure = (
  error: unknown,
  signal?: AbortSignal,
  fallback: ProviderModelDiscoveryFailureReasonCode = 'provider_model_discovery_network_failed',
): ProviderModelDiscoveryError => {
  if (signal?.aborted)
    return new ProviderModelDiscoveryError(signal.reason === 'timeout' ? 'network_timeout' : 'provider_model_discovery_cancelled')
  let current: unknown = error
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    if (current instanceof ProviderModelDiscoveryError) return new ProviderModelDiscoveryError(current.reasonCode)
    if (current instanceof ProviderTransportError) {
      const reasons = new Set<ProviderModelDiscoveryFailureReasonCode>([
        'network_proxy_unreachable', 'network_proxy_authentication', 'network_connection', 'network_dns', 'network_fake_ip',
        'network_tls', 'network_timeout', 'network_cancelled', 'network_target_invalid',
        'network_target_forbidden', 'provider_transport_target_invalid', 'provider_transport_target_forbidden',
        'network_unsupported_proxy', 'network_capacity',
      ])
      if (reasons.has(current.messageKey as ProviderModelDiscoveryFailureReasonCode))
        return new ProviderModelDiscoveryError(current.messageKey as ProviderModelDiscoveryFailureReasonCode)
    }
    current = 'cause' in current ? current.cause : undefined
  }
  return new ProviderModelDiscoveryError(fallback)
}

export const MAX_PROVIDER_MODEL_DISCOVERY_MODELS = 1_000
export const MAX_PROVIDER_MODEL_DISCOVERY_PAGES = 50
const MAX_PROVIDER_MODEL_DISCOVERY_IDENTIFIER_LENGTH = 200
const MAX_PROVIDER_MODEL_DISCOVERY_LABEL_LENGTH = 200
const MAX_PROVIDER_MODEL_DISCOVERY_CURSOR_LENGTH = 512
const DIRECTORY_CAPABILITIES = new Set([
  'Music',
  'Reasoning',
  'VU',
  'IG',
  'VG',
  'ASR',
  'TTS',
  'ME',
  'Realtime-Omni',
  'Multimodal-Omni',
  'Realtime-Text-to-Speech',
  'TG',
  'TR',
  'Realtime-ASR',
  'Realtime-Audio-Translate',
  '3D-generation',
  'Realtime-Chatting',
])
const DIRECTORY_MODALITIES = new Set(['Text', 'Image', 'Audio', 'Video'])

/**
 * Adapters are Main-only. Remote adapters must own their reviewed endpoint,
 * auth, pagination, timeout, cancel, bounded-response, and redaction logic.
 */
export type ProviderModelDiscoveryAdapter = Readonly<{
  id: string
  discover(request: ProviderModelDiscoveryRequest): Promise<ProviderModelDiscoveryResponse>
}>

const normalizeCandidate = (
  candidate: ProviderModelDiscoveryCandidate,
): ProviderModelDiscoveryCandidate | undefined => {
  if (
    typeof candidate.upstreamModel !== 'string' ||
    typeof candidate.displayLabel !== 'string' ||
    (candidate.modelFamily !== undefined && typeof candidate.modelFamily !== 'string') ||
    (candidate.directory !== undefined &&
      (!candidate.directory ||
        !['text', 'image', 'video', 'audio', 'unclassified'].includes(candidate.directory.mediaKind) ||
        (candidate.directory.audioCategory !== undefined &&
          !['speech', 'audio_output', 'audio_understanding'].includes(candidate.directory.audioCategory)) ||
        !Array.isArray(candidate.directory.capabilities) ||
        candidate.directory.capabilities.length > 32 ||
        candidate.directory.capabilities.some((value) => !DIRECTORY_CAPABILITIES.has(value)) ||
        !Array.isArray(candidate.directory.requestModalities) ||
        candidate.directory.requestModalities.length > 4 ||
        candidate.directory.requestModalities.some((value) => !DIRECTORY_MODALITIES.has(value)) ||
        !Array.isArray(candidate.directory.responseModalities) ||
        candidate.directory.responseModalities.length > 4 ||
        candidate.directory.responseModalities.some((value) => !DIRECTORY_MODALITIES.has(value))))
  ) {
    return undefined
  }
  const upstreamModel = candidate.upstreamModel.trim()
  const displayLabel = candidate.displayLabel.trim()
  const modelFamily = candidate.modelFamily?.trim()
  if (
    !upstreamModel ||
    upstreamModel.length > MAX_PROVIDER_MODEL_DISCOVERY_IDENTIFIER_LENGTH ||
    !displayLabel ||
    displayLabel.length > MAX_PROVIDER_MODEL_DISCOVERY_LABEL_LENGTH ||
    (modelFamily !== undefined && modelFamily.length > MAX_PROVIDER_MODEL_DISCOVERY_IDENTIFIER_LENGTH)
  ) {
    return undefined
  }
  return {
    upstreamModel,
    displayLabel,
    ...(modelFamily ? { modelFamily } : {}),
    ...(candidate.directory ? { directory: candidate.directory } : {}),
    ...(candidate.directoryConflict ? { directoryConflict: true } : {}),
  }
}

const normalizeResponse = (
  strategy: unknown,
  models: unknown,
  remoteDirectoryComplete: unknown,
): ProviderModelDiscoveryResponse => {
  if (strategy !== 'remote' && strategy !== 'builtin' && strategy !== 'hybrid') {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
  if (remoteDirectoryComplete !== undefined && (remoteDirectoryComplete !== true || strategy === 'builtin')) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
  if (!Array.isArray(models)) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
  if (models.length > MAX_PROVIDER_MODEL_DISCOVERY_MODELS) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_too_large')
  }
  const candidates = new Map<
    string,
    Readonly<{
      labels: Set<string>
      conflicts: Set<boolean>
      modelFamilies: Set<string>
      directories: Map<string, NonNullable<ProviderModelDiscoveryCandidate['directory']>>
    }>
  >()
  for (const candidate of models) {
    if (typeof candidate !== 'object' || candidate === null) {
      throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
    }
    const normalized = normalizeCandidate(candidate as ProviderModelDiscoveryCandidate)
    if (!normalized) {
      throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
    }
    const current = candidates.get(normalized.upstreamModel) ?? {
      labels: new Set<string>(),
      conflicts: new Set<boolean>(),
      modelFamilies: new Set<string>(),
      directories: new Map(),
    }
    current.labels.add(normalized.displayLabel)
    if (normalized.directoryConflict) current.conflicts.add(true)
    if (normalized.modelFamily) current.modelFamilies.add(normalized.modelFamily)
    if (normalized.directory) current.directories.set(JSON.stringify(normalized.directory), normalized.directory)
    candidates.set(normalized.upstreamModel, current)
  }
  return {
    strategy,
    models: [...candidates.entries()]
      .map(([upstreamModel, candidate]) => {
        const displayLabel = [...candidate.labels].sort((left, right) => left.localeCompare(right, 'en'))[0]
        if (!displayLabel) {
          throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
        }
        const modelFamilies = [...candidate.modelFamilies]
        return {
          upstreamModel,
          displayLabel,
          ...(modelFamilies.length === 1 ? { modelFamily: modelFamilies[0] } : {}),
          ...(candidate.directories.size > 1 || candidate.conflicts.size > 0 ? { directoryConflict: true } : {}),
          ...(candidate.directories.size === 1 ? { directory: [...candidate.directories.values()][0] } : {}),
        }
      })
      .sort((left, right) => left.upstreamModel.localeCompare(right.upstreamModel, 'en')),
    ...(remoteDirectoryComplete === true ? { remoteDirectoryComplete: true as const } : {}),
  }
}

export class ProviderModelDiscoveryAdapterRegistry {
  private readonly adapters = new Map<string, ProviderModelDiscoveryAdapter>()

  constructor(adapters: readonly ProviderModelDiscoveryAdapter[] = []) {
    for (const adapter of adapters) this.register(adapter)
  }

  register(adapter: ProviderModelDiscoveryAdapter): void {
    const adapterId = adapter.id.trim()
    if (!adapterId || adapterId !== adapter.id) throw new Error('provider_model_discovery_adapter_invalid')
    if (this.adapters.has(adapterId)) throw new Error('provider_model_discovery_adapter_duplicate')
    this.adapters.set(
      adapterId,
      Object.freeze({
        id: adapterId,
        async discover(request: ProviderModelDiscoveryRequest): Promise<ProviderModelDiscoveryResponse> {
          const response = await adapter.discover(request)
          return {
            ...normalizeResponse(response?.strategy, response?.models, response?.remoteDirectoryComplete),
            ...(response.warnings?.length ? { warnings: response.warnings } : {}),
          }
        },
      }),
    )
  }

  get(adapterId: string): ProviderModelDiscoveryAdapter | undefined {
    return this.adapters.get(adapterId)
  }
}

export const createBuiltinProviderModelDiscoveryAdapter = (
  id: string,
  models: readonly ProviderModelDiscoveryCandidate[],
): ProviderModelDiscoveryAdapter => ({
  id,
  async discover(): Promise<ProviderModelDiscoveryResponse> {
    return normalizeResponse('builtin', models, undefined)
  },
})

const normalizePositiveInteger = (value: number | undefined, fallback: number): number => {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('provider_model_discovery_remote_limit_invalid')
  }
  return value
}

const throwIfCancelled = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_cancelled')
  }
}

/**
 * The provider-specific page loader owns endpoint resolution, authentication,
 * transport security, timeout, response parsing, and redaction. This wrapper
 * owns deterministic pagination and bounded normalized output.
 */
export const createRemoteProviderModelDiscoveryAdapter = (
  id: string,
  loadPage: ProviderModelDiscoveryRemotePageLoader,
  options: Readonly<{ maxPages?: number; maxModels?: number }> = {},
): ProviderModelDiscoveryAdapter => {
  const maxPages = normalizePositiveInteger(options.maxPages, MAX_PROVIDER_MODEL_DISCOVERY_PAGES)
  const maxModels = normalizePositiveInteger(options.maxModels, MAX_PROVIDER_MODEL_DISCOVERY_MODELS)
  if (maxModels > MAX_PROVIDER_MODEL_DISCOVERY_MODELS) {
    throw new Error('provider_model_discovery_remote_limit_invalid')
  }
  return {
    id,
    async discover(request): Promise<ProviderModelDiscoveryResponse> {
      const models: ProviderModelDiscoveryCandidate[] = []
      const seenCursors = new Set<string>()
      let cursor: string | undefined
      for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
        throwIfCancelled(request.signal)
        const page = await loadPage({ ...request, cursor })
        throwIfCancelled(request.signal)
        if (!page || !Array.isArray(page.models)) {
          throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
        }
        if (models.length + page.models.length > maxModels) {
          throw new ProviderModelDiscoveryError('provider_model_discovery_response_too_large')
        }
        models.push(...page.models)
        if (page.nextCursor === undefined || page.nextCursor === null) {
          return normalizeResponse('remote', models, true)
        }
        if (typeof page.nextCursor !== 'string') {
          throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
        }
        const nextCursor = page.nextCursor.trim()
        if (!nextCursor) return normalizeResponse('remote', models, true)
        if (nextCursor.length > MAX_PROVIDER_MODEL_DISCOVERY_CURSOR_LENGTH) {
          throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
        }
        if (seenCursors.has(nextCursor)) {
          throw new ProviderModelDiscoveryError('provider_model_discovery_pagination_loop')
        }
        seenCursors.add(nextCursor)
        cursor = nextCursor
      }
      throw new ProviderModelDiscoveryError('provider_model_discovery_page_limit_exceeded')
    },
  }
}

/**
 * Hybrid discovery keeps every remote candidate visible, including models that
 * are not locally adapted yet. Reviewed builtin rows supplement a remote list
 * only when the upstream model is absent from it. Runtime support still comes
 * exclusively from ModelSupportRegistry, never from this merge.
 */
export const createHybridProviderModelDiscoveryAdapter = (
  id: string,
  remoteAdapter: ProviderModelDiscoveryAdapter,
  builtinAdapter: ProviderModelDiscoveryAdapter,
): ProviderModelDiscoveryAdapter => ({
  id,
  async discover(request): Promise<ProviderModelDiscoveryResponse> {
    if (
      request.providerProfile.connectionKind === 'custom' ||
      request.providerProfile.providerDefinitionId === 'third-party-compatible'
    )
      return remoteAdapter.discover(request)
    const [remoteResult, builtinResult] = await Promise.allSettled([
      remoteAdapter.discover(request),
      builtinAdapter.discover(request),
    ])
    throwIfCancelled(request.signal)
    if (builtinResult.status === 'rejected') throw builtinResult.reason
    const builtin = builtinResult.value
    if (remoteResult.status === 'rejected') {
      return {
        ...normalizeResponse('hybrid', builtin.models, undefined),
        warnings: [
          sanitizeDiscoveryFailure(remoteResult.reason, request.signal, 'provider_model_discovery_service_unavailable').reasonCode,
        ],
      }
    }
    const remote = remoteResult.value
    const normalizedRemote = normalizeResponse('remote', remote.models, remote.remoteDirectoryComplete)
    const normalizedBuiltin = normalizeResponse('builtin', builtin.models, undefined)
    const remoteIds = new Set(normalizedRemote.models.map((candidate) => candidate.upstreamModel))
    return normalizeResponse(
      'hybrid',
      [
        ...normalizedRemote.models,
        ...normalizedBuiltin.models.filter((candidate) => !remoteIds.has(candidate.upstreamModel)),
      ],
      normalizedRemote.remoteDirectoryComplete,
    )
  },
})
