import type { MediaKind } from '@hoodmagic/image-core'
import { isBailianAudioBaseUrl, isBailianOfficialHost, isBailianOfficialBaseUrl, isMiniMaxOfficialBaseUrl } from '@hoodmagic/video-core'
export { isBailianOfficialHost } from '@hoodmagic/video-core'

export type ProviderInstallationConnectionScope = Readonly<{
  id: string
  providerDefinitionId: string
  slotIds: readonly string[]
  endpointSchemaId: string
  credentialSchemaId: string
  generatedNameBase: string
  labelKey: string
  mediaKinds: readonly MediaKind[]
  /**
   * Legacy one-slot profiles can retain a reviewed replacement URL without
   * becoming an automatic candidate for a new URL/Key installation.
   */
  availableForNewInstallation?: boolean
  explicitSelectionOnly?: boolean
  acceptsUrl(url: URL): boolean
}>

/**
 * These are Main-owned connection launch contracts. They are intentionally
 * scoped to a reviewed provider service, never inferred from a vendor label,
 * endpoint shape, or credential schema.
 */
const normalizedPath = (url: URL): string => url.pathname.replace(/\/+$/u, '').toLowerCase()

const isSafeHttpsBaseUrl = (url: URL): boolean =>
  url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password && !url.search && !url.hash

const endsWithOperationPath = (url: URL, operationPath: string): boolean => {
  const path = normalizedPath(url)
  return path === operationPath || path.endsWith(operationPath) || path.includes(`${operationPath}/`)
}

const avoidsOperationPaths =
  (...operationPaths: readonly string[]) =>
  (url: URL): boolean =>
    operationPaths.every((operationPath) => !endsWithOperationPath(url, operationPath))

const isMiniMaxCompatibleRoot = avoidsOperationPaths(
  '/v1/models',
  '/v1/chat/completions',
  '/v1/image_generation',
  '/v2/video_generation',
  '/v2/query/video_generation',
)

/**
 * A Seed Audio relay must explicitly identify the service in its preserved
 * path prefix. URL-only installation otherwise cannot distinguish an
 * arbitrary Volcengine-compatible relay from the separate Ark contract.
 */
const isVolcengineSeedAudioCompatibleRoot = (url: URL): boolean => {
  const path = normalizedPath(url)
  return (
    isSafeHttpsBaseUrl(url) &&
    avoidsOperationPaths('/api/v3/tts/create')(url) &&
    (url.hostname.toLowerCase() === 'openspeech.bytedance.com' || /(?:^|\/)seed-audio(?:\/v1)?$/u.test(path))
  )
}

/**
 * The Ark language/image/video scope is one reviewed Bearer contract. A
 * compatible relay can therefore retain its own HTTPS root and path prefix,
 * but this never grants the separate Seed Audio contract. Audio keeps its
 * independently reviewed endpoint and X-Api-Key credential boundary.
 */
const isVolcengineArkCompatibleRoot = (url: URL): boolean =>
  isSafeHttpsBaseUrl(url) &&
  url.hostname.toLowerCase() !== 'openspeech.bytedance.com' &&
  !isVolcengineSeedAudioCompatibleRoot(url) &&
  // Both the service root and the official SDK's /api/v3 base URL are roots.
  // Anything below /api/v3 is an operation, including an unknown operation.
  !/\/api\/v3\//u.test(normalizedPath(url))

const CONNECTION_SCOPES = [
  { id: 'google.text', providerDefinitionId: 'google', slotIds: ['text-generation'], endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1', generatedNameBase: 'Google Text', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'], explicitSelectionOnly: true, acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && url.hostname === 'generativelanguage.googleapis.com' && !url.port && ['', '/v1beta'].includes(normalizedPath(url)) },
  { id: 'bailian.hosted-speech', providerDefinitionId: 'bailian', slotIds: ['hosted-speech'], endpointSchemaId: 'endpoint.bailian-hosted-speech.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Bailian Hosted MiniMax', labelKey: 'provider.connection.hostedSpeech', mediaKinds: ['audio'], explicitSelectionOnly: true, acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && url.hostname === 'dashscope.aliyuncs.com' && !url.port && normalizedPath(url) === '' },
  { id: 'bailian.image', providerDefinitionId: 'bailian', slotIds: ['image-generation'], endpointSchemaId: 'endpoint.bailian-image.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Bailian Image', labelKey: 'provider.connection.imageGeneration', mediaKinds: ['image'], explicitSelectionOnly: true, acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && isBailianOfficialHost(url.hostname) && !url.port && ['', '/api/v1'].includes(normalizedPath(url)) },
  { id: 'kling.multimedia', providerDefinitionId: 'kling', slotIds: ['image-generation', 'video-generation', 'audio-generation'], endpointSchemaId: 'endpoint.kling.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Kling', labelKey: 'provider.connection.multimedia', mediaKinds: ['image', 'video', 'audio'], acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && url.hostname === 'api-beijing.klingai.com' && !url.port && normalizedPath(url) === '' },
  { id: 'google.video', providerDefinitionId: 'google', slotIds: ['video-generation'], endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1', generatedNameBase: 'Google Video', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video'], explicitSelectionOnly: true, acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && url.hostname === 'generativelanguage.googleapis.com' && !url.port && ['', '/v1beta'].includes(normalizedPath(url)) },
  { id: 'google.audio', providerDefinitionId: 'google', slotIds: ['audio-generation'], endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1', generatedNameBase: 'Google Audio', labelKey: 'provider.connection.audioGeneration', mediaKinds: ['audio'], explicitSelectionOnly: true, acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && url.hostname === 'generativelanguage.googleapis.com' && !url.port && ['', '/v1beta'].includes(normalizedPath(url)) },
  { id: 'third-party.multimedia', providerDefinitionId: 'third-party-compatible', slotIds: ['text-generation', 'image-generation', 'video-generation', 'audio-generation'], endpointSchemaId: 'endpoint.openai-compatible.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Third Party', labelKey: 'provider.connection.thirdPartyMultimedia', mediaKinds: ['text', 'image', 'video', 'audio'], acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && avoidsOperationPaths('/models', '/chat/completions', '/images/generations', '/images/edits', '/video/generations', '/interactions')(url) && !url.pathname.includes(':generateContent') },
  { id: 'minimax.video', providerDefinitionId: 'minimax', slotIds: ['video-generation'], endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1', generatedNameBase: 'MiniMax Video', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video'], explicitSelectionOnly: true, acceptsUrl: isMiniMaxCompatibleRoot },
  { id: 'minimax.speech', providerDefinitionId: 'minimax', slotIds: ['audio-generation'], endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1', generatedNameBase: 'MiniMax Speech', labelKey: 'provider.connection.speechSynthesis', mediaKinds: ['audio'], explicitSelectionOnly: true, acceptsUrl: isMiniMaxCompatibleRoot },
  { id: 'minimax.music', providerDefinitionId: 'minimax', slotIds: ['music-generation'], endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1', generatedNameBase: 'MiniMax Music', labelKey: 'provider.connection.musicGeneration', mediaKinds: ['audio'], explicitSelectionOnly: true, acceptsUrl: isMiniMaxCompatibleRoot },
  { id: 'bailian.video', providerDefinitionId: 'bailian', slotIds: ['video-generation'], endpointSchemaId: 'endpoint.bailian-wan.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Bailian Video', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video'], acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && isBailianOfficialHost(url.hostname) && ['', '/api/v1'].includes(normalizedPath(url)) },
  { id: 'bailian.audio', providerDefinitionId: 'bailian', slotIds: ['audio-generation'], endpointSchemaId: 'endpoint.bailian-audio.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Bailian Audio', labelKey: 'provider.connection.audioGeneration', mediaKinds: ['audio'], explicitSelectionOnly: true, acceptsUrl: isBailianAudioBaseUrl },
  { id: 'bailian.music', providerDefinitionId: 'bailian', slotIds: ['music-generation'], endpointSchemaId: 'endpoint.bailian-audio.v1', credentialSchemaId: 'credential.openai-bearer.v1', generatedNameBase: 'Bailian Music', labelKey: 'provider.connection.musicGeneration', mediaKinds: ['audio'], explicitSelectionOnly: true, acceptsUrl: isBailianAudioBaseUrl },
  { id: 'minimax.language-image-legacy', providerDefinitionId: 'minimax', slotIds: ['text-generation', 'image-generation'], endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1', generatedNameBase: 'MiniMax', labelKey: 'provider.connection.languageImage', mediaKinds: ['text', 'image'], availableForNewInstallation: false, acceptsUrl: isMiniMaxCompatibleRoot },
  {
    id: 'deepseek.text', providerDefinitionId: 'deepseek', slotIds: ['text-generation'],
    endpointSchemaId: 'endpoint.openai-compatible.v1', credentialSchemaId: 'credential.openai-bearer.v1',
    generatedNameBase: 'DeepSeek', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'],
    acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && url.hostname === 'api.deepseek.com' && ['', '/v1'].includes(normalizedPath(url)),
  },
  {
    id: 'bailian.text', providerDefinitionId: 'bailian', slotIds: ['text-generation'],
    endpointSchemaId: 'endpoint.openai-compatible.v1', credentialSchemaId: 'credential.openai-bearer.v1',
    generatedNameBase: 'Bailian', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'],
    acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && isBailianOfficialHost(url.hostname) && normalizedPath(url) === '/compatible-mode/v1',
  },
  {
    id: 'google.gemini-image', providerDefinitionId: 'google', slotIds: ['image-generation'],
    endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1',
    generatedNameBase: 'Gemini', labelKey: 'provider.connection.imageGeneration', mediaKinds: ['image'],
    acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) && ['', '/', '/v1beta'].includes(normalizedPath(url)),
  },
  {
    id: 'openai.language-image',
    providerDefinitionId: 'openai-compatible',
    slotIds: ['text-generation', 'image-generation'],
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    credentialSchemaId: 'credential.openai-bearer.v1',
    generatedNameBase: 'OpenAI',
    labelKey: 'provider.connection.languageImage',
    mediaKinds: ['text', 'image'],
    acceptsUrl: avoidsOperationPaths(
      '/v1/models',
      '/v1/chat/completions',
      '/v1/images/generations',
      '/v1/images/edits',
    ),
  },
  {
    id: 'minimax.language-image-video',
    providerDefinitionId: 'minimax',
    slotIds: ['text-generation', 'image-generation', 'video-generation', 'audio-generation'],
    endpointSchemaId: 'endpoint.minimax-h3.v1',
    credentialSchemaId: 'credential.minimax-bearer.v1',
    generatedNameBase: 'MiniMax',
    labelKey: 'provider.connection.multimedia',
    mediaKinds: ['text', 'image', 'video', 'audio'],
    acceptsUrl: isMiniMaxCompatibleRoot,
  },
  {
    id: 'volcengine.ark-language-image-video',
    providerDefinitionId: 'volcengine',
    slotIds: ['text-generation', 'image-generation', 'video-generation'],
    endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
    credentialSchemaId: 'credential.volcengine-ark.v1',
    generatedNameBase: 'Volcengine',
    labelKey: 'provider.connection.volcengineArk',
    mediaKinds: ['text', 'image', 'video'],
    acceptsUrl: isVolcengineArkCompatibleRoot,
  },
  {
    id: 'volcengine.seedance-video',
    providerDefinitionId: 'volcengine',
    slotIds: ['video-generation'],
    endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
    credentialSchemaId: 'credential.volcengine-ark.v1',
    generatedNameBase: 'Volcengine',
    labelKey: 'provider.connection.videoGeneration',
    mediaKinds: ['video'],
    // Stable legacy scope only. Existing Seedance-only profiles retain a
    // reviewed Ark-compatible URL update without becoming a new-install
    // routing candidate.
    availableForNewInstallation: false,
    acceptsUrl: isVolcengineArkCompatibleRoot,
  },
  {
    id: 'volcengine.seed-audio',
    providerDefinitionId: 'volcengine',
    slotIds: ['audio-generation'],
    endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
    credentialSchemaId: 'credential.volcengine-seed-audio.v1',
    generatedNameBase: 'Volcengine Seed Audio',
    labelKey: 'provider.connection.volcengineSeedAudio',
    mediaKinds: ['audio'],
    acceptsUrl: isVolcengineSeedAudioCompatibleRoot,
  },
  {
    id: 'volcengine.seed-tts', providerDefinitionId: 'volcengine', slotIds: ['speech-generation'],
    endpointSchemaId: 'endpoint.volcengine-seed-tts-url.v1',
    credentialSchemaId: 'credential.volcengine-seed-audio.v1',
    generatedNameBase: 'Volcengine Seed TTS', labelKey: 'provider.connection.volcengineSeedTts',
    mediaKinds: ['audio'], explicitSelectionOnly: true,
    acceptsUrl: (url: URL) => isSafeHttpsBaseUrl(url) &&
      url.hostname.toLowerCase() === 'openspeech.bytedance.com' && normalizedPath(url) === '',
  },
] as const satisfies readonly ProviderInstallationConnectionScope[]

export const providerInstallationConnectionScopesFor = (
  providerDefinitionId: string,
): readonly ProviderInstallationConnectionScope[] =>
  CONNECTION_SCOPES.filter((scope) => scope.providerDefinitionId === providerDefinitionId)

export const projectProviderInstallationConnectionScopes = (
  providerDefinitionId: string,
): readonly Readonly<{
  id: string
  labelKey: string
  mediaKinds: readonly MediaKind[]
  officialUrlPreset?: string
}>[] =>
  providerInstallationConnectionScopesFor(providerDefinitionId).filter(scope => scope.availableForNewInstallation !== false && scope.id !== 'minimax.language-image-video').map((scope) => ({
    id: scope.id,
    labelKey: scope.labelKey,
    mediaKinds: scope.mediaKinds,
    ...((scope.id === 'bailian.audio' || scope.id === 'bailian.music' || scope.id === 'bailian.image') ? { officialUrlPreset: 'https://dashscope.aliyuncs.com/api/v1' } :
      scope.id === 'volcengine.seed-tts' ? { officialUrlPreset: 'https://openspeech.bytedance.com' } :
      scope.id === 'volcengine.seed-audio' ? { officialUrlPreset: 'https://openspeech.bytedance.com' } :
      scope.id === 'volcengine.ark-language-image-video' ? { officialUrlPreset: 'https://ark.cn-beijing.volces.com/api/v3' } : {}),
  }))

export const resolveProviderInstallationConnectionScope = (
  providerDefinitionId: string,
  requestedScopeId: string | undefined,
): ProviderInstallationConnectionScope | undefined => {
  const scopes = providerInstallationConnectionScopesFor(providerDefinitionId)
  if (requestedScopeId === undefined) return scopes.length === 1 ? scopes[0] : undefined
  return scopes.find((scope) => scope.id === requestedScopeId)
}

/**
 * Resolves a new URL/Key installation without accepting a renderer-controlled
 * service selector. A persisted scope can support a credential-only rotation,
 * but any replacement URL must be resolved here again and agree with that
 * persisted adapter/slot identity before Main writes it.
 */
export const resolveProviderInstallationConnectionScopeForUrl = (
  providerDefinitionId: string,
  value: string,
): ProviderInstallationConnectionScope | undefined => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (!isSafeHttpsBaseUrl(url)) return undefined
  const matches = providerInstallationConnectionScopesFor(providerDefinitionId).filter(
    (scope) => scope.availableForNewInstallation !== false && !scope.explicitSelectionOnly && scope.acceptsUrl(url),
  )
  return matches.length === 1 ? matches[0] : undefined
}

export const providerInstallationConnectionScopeAcceptsUrl = (
  providerDefinitionId: string,
  scopeId: string,
  value: string,
): boolean => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (!isSafeHttpsBaseUrl(url)) return false
  return Boolean(resolveProviderInstallationConnectionScope(providerDefinitionId, scopeId)?.acceptsUrl(url))
}

/**
 * A persisted scoped profile is unambiguous only when all of its actual slots
 * exactly match one reviewed scope. Legacy multi-slot profiles deliberately
 * return undefined: Main must never guess which service should receive a
 * replacement URL/key pair.
 */
export const inferProviderInstallationConnectionScope = (
  providerDefinitionId: string,
  actualSlotIds: readonly string[],
): ProviderInstallationConnectionScope | undefined => {
  const actualSlots = new Set(actualSlotIds)
  if (actualSlots.size !== actualSlotIds.length || actualSlots.size === 0) return undefined
  return providerInstallationConnectionScopesFor(providerDefinitionId).find(
    (scope) => scope.slotIds.length === actualSlots.size && scope.slotIds.every((slotId) => actualSlots.has(slotId)),
  )
}

/** Public static defaults; never read saved credentials or endpoints into these values. */
export const officialProviderBaseUrls: Readonly<Record<string, string>> = {
  kling: 'https://api-beijing.klingai.com',
  deepseek: 'https://api.deepseek.com/v1',
  bailian: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  'openai-compatible': 'https://api.openai.com/v1',
  minimax: 'https://api.minimax.cn',
  volcengine: 'https://ark.cn-beijing.volces.com/api/v3',
}

export const isOfficialProviderUrl = (providerDefinitionId: string, value: unknown): boolean => {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    if (!isSafeHttpsBaseUrl(url) || url.port) return false
    const path = normalizedPath(url)
    if (providerDefinitionId === 'kling') return url.hostname === 'api-beijing.klingai.com' && path === ''
    if (providerDefinitionId === 'deepseek') return url.hostname === 'api.deepseek.com' && ['', '/v1'].includes(path)
    if (providerDefinitionId === 'bailian') return isBailianOfficialBaseUrl(url)
    if (providerDefinitionId === 'google')
      return url.hostname === 'generativelanguage.googleapis.com' && ['', '/v1beta'].includes(path)
    if (providerDefinitionId === 'openai-compatible')
      return url.hostname === 'api.openai.com' && ['', '/v1'].includes(path)
    if (providerDefinitionId === 'minimax')
      return isMiniMaxOfficialBaseUrl(url)
    return (
      providerDefinitionId === 'volcengine' &&
      ((url.hostname === 'ark.cn-beijing.volces.com' && ['', '/api/v3'].includes(path)) ||
        (url.hostname === 'openspeech.bytedance.com' && path === ''))
    )
  } catch {
    return false
  }
}

export const isOfficialArkVideoConnection = (
  profile: Readonly<{ providerDefinitionId: string; connectionKind?: 'official' | 'custom' }>,
  connection: Readonly<{
    endpointSchemaId: string
    endpointConfig: Readonly<Record<string, string | number | boolean>>
  }>,
): boolean =>
  profile.providerDefinitionId === 'volcengine' &&
  profile.connectionKind !== 'custom' &&
  ((connection.endpointSchemaId === 'endpoint.volcengine-ark.v1' &&
    connection.endpointConfig.region === 'cn-beijing') ||
    (typeof connection.endpointConfig.baseUrl === 'string' &&
      isOfficialProviderUrl('volcengine', connection.endpointConfig.baseUrl) &&
      new URL(connection.endpointConfig.baseUrl).hostname === 'ark.cn-beijing.volces.com'))

export const isOfficialVideoConnection = (
  profile: Parameters<typeof isOfficialArkVideoConnection>[0],
  connection: Parameters<typeof isOfficialArkVideoConnection>[1],
): boolean => isOfficialArkVideoConnection(profile, connection) || (
  profile.connectionKind !== 'custom' &&
  ((profile.providerDefinitionId === 'minimax' && connection.endpointSchemaId === 'endpoint.minimax-h3.v1') ||
    (profile.providerDefinitionId === 'bailian' && connection.endpointSchemaId === 'endpoint.bailian-wan.v1') ||
    (profile.providerDefinitionId === 'kling' && connection.endpointSchemaId === 'endpoint.kling.v1') ||
    (profile.providerDefinitionId === 'google' && connection.endpointSchemaId === 'endpoint.google-gemini.v1')) &&
  isOfficialProviderUrl(profile.providerDefinitionId, connection.endpointConfig.baseUrl)
)

/** Explicit relay contract, never inferred from a custom URL or model name. */
export const isRunnableVideoConnection = (
  profile: Parameters<typeof isOfficialArkVideoConnection>[0],
  connection: Parameters<typeof isOfficialArkVideoConnection>[1],
): boolean => isOfficialVideoConnection(profile, connection) || (
  profile.providerDefinitionId === 'third-party-compatible' &&
  connection.endpointSchemaId === 'endpoint.openai-compatible.v1' &&
  typeof connection.endpointConfig.baseUrl === 'string' &&
  providerInstallationConnectionScopeAcceptsUrl('third-party-compatible', 'third-party.multimedia', connection.endpointConfig.baseUrl)
)
