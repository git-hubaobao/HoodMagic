import { sanitizeDesktopPreferences } from './desktopPreferences'
import { sanitizeLibraryViewPreferences } from './libraryViewPreferences'
import { sanitizeProviderOrderPreferences } from './providerOrderPreferences'
import {
  builtInVideoModels,
  type ObjectStorageAuthMode,
  type ObjectStorageConfig,
  type ObjectStorageVendor,
  type VideoModelConfig,
  type VideoProviderConfig,
  type VideoProviderType,
  type VideoRatio,
  type VideoResolution,
  type VideoTask,
} from '@hoodmagic/video-core'
import {
  mergeSanitizedObjectStorageConfig,
  redactStsRequestHeaders,
  sanitizeStsRequestHeaders,
} from './objectStorageConfig'
import type { V5ProviderCatalog } from './providerConfigurationV5'
import type { AppearanceTheme, InterfaceLanguage, VideoToolData, VideoToolSettings } from './schema/types'
import { sanitizeVideoTokenEstimatePolicy } from './usage'

type LegacyVideoToolSettings = VideoToolSettings & {
  activeProvider: VideoProviderType
  providers: Record<VideoProviderType, VideoProviderConfig>
}

const defaultResolution: VideoResolution = '720p'
const defaultRatio: VideoRatio = 'adaptive'

const createProviderConfig = (provider: VideoProviderType): VideoProviderConfig => ({
  provider,
  baseUrl:
    provider === 'volcengine'
      ? 'https://ark.cn-beijing.volces.com'
      : provider === 'minimax'
        ? 'https://api.minimax.cn'
        : '',
  apiKey: '',
  defaultModel: provider === 'minimax' ? 'MiniMax-H3' : (builtInVideoModels[0]?.id ?? 'doubao-seedance-2-0-260128'),
  defaultResolution: provider === 'minimax' ? '768p' : defaultResolution,
  defaultRatio: provider === 'minimax' ? '16:9' : defaultRatio,
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  // MiniMax model capability metadata is adapter-owned; do not inherit Seedance capabilities.
  models: provider === 'volcengine' || provider === 'hoodmagic' ? builtInVideoModels : [],
})

export const createDefaultObjectStorageConfig = (): ObjectStorageConfig => ({
  enabled: false,
  vendor: 'aliyun-oss',
  authMode: 'sts',
  credentialRefreshBeforeExpireSeconds: 300,
  region: 'oss-cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: '',
  keyPrefix: 'hoodmagic-assets/',
  publicDomain: '',
  generatePublicUrl: true,
  autoCreateSeedanceAsset: true,
  autoPollAssetActive: true,
  stsEndpointUrl: '',
  stsRequestHeaders: '',
})

export const createDefaultVideoToolSettings = (): VideoToolSettings => ({
  appearanceTheme: 'dark',
  interfaceLanguage: 'zh',
  objectStorage: createDefaultObjectStorageConfig(),
  network: {
    version: 1,
    mode: 'system',
    revision: 0,
  },
})

export const createDefaultProviderConfigurationV5 = (): V5ProviderCatalog => ({
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
})

export const createDefaultLegacyVideoToolSettings = (): LegacyVideoToolSettings => ({
  ...createDefaultVideoToolSettings(),
  activeProvider: 'hoodmagic',
  providers: {
    hoodmagic: createProviderConfig('hoodmagic'),
    volcengine: createProviderConfig('volcengine'),
    minimax: createProviderConfig('minimax'),
    bailian: createProviderConfig('bailian'),
    kling: createProviderConfig('kling'),
    google: createProviderConfig('google'),
    moyu: createProviderConfig('moyu'),
  },
})

export const createDefaultVideoToolData = (): VideoToolData => ({
  version: 4,
  settings: createDefaultVideoToolSettings(),
  folders: [],
  workspaceItems: [],
  tasks: [],
  pendingProjectCleanups: [],
  mediaProviderProfiles: [],
  providerConfigurationV5: createDefaultProviderConfigurationV5(),
  imageProviderProfiles: [],
  imageTasks: [],
  imageArtifacts: [],
  usageRecords: [],
  promptTemplateCategories: [],
  promptTemplates: [],
  textLibraryItems: [],
  assetCache: {
    groups: [],
    items: [],
  },
})

export const isVideoProviderType = (value: unknown): value is VideoProviderType =>
  value === 'hoodmagic' || value === 'volcengine' || value === 'minimax' || value === 'bailian' || value === 'kling' || value === 'google' || value === 'moyu'

const isObjectStorageVendor = (value: unknown): value is ObjectStorageVendor =>
  value === 'aliyun-oss' || value === 'volcengine-tos' || value === 'tencent-cos'

const isObjectStorageAuthMode = (value: unknown): value is ObjectStorageAuthMode =>
  value === 'long_term_key' || value === 'sts'

const isAppearanceTheme = (value: unknown): value is AppearanceTheme => value === 'dark' || value === 'light'

const isInterfaceLanguage = (value: unknown): value is InterfaceLanguage => value === 'zh' || value === 'en'

const isVideoResolution = (value: unknown): value is VideoResolution =>
  value === '480p' || value === '720p' || value === '768p' || value === '1080p' || value === '2k' || value === '4k'

const isVideoRatio = (value: unknown): value is VideoRatio =>
  value === 'adaptive' ||
  value === '16:9' ||
  value === '9:16' ||
  value === '1:1' ||
  value === '4:3' ||
  value === '3:4' ||
  value === '21:9'

export const asRecord = (value: unknown): Record<string, unknown> => {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export const asString = (value: unknown, fallback: string): string => {
  return typeof value === 'string' ? value : fallback
}

export const asBoolean = (value: unknown, fallback: boolean): boolean => {
  return typeof value === 'boolean' ? value : fallback
}

export const asNumber = (value: unknown, fallback: number): number => {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export const createId = (prefix: string): string => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

export const missingTimestampFallback = '1970-01-01T00:00:00.000Z'

export const taskTitle = (task: VideoTask | undefined, fallback = '新对话'): string => {
  const taskRecord = asRecord(task)
  const requestRecord = asRecord(taskRecord.request)
  const directPrompt = asString(taskRecord.prompt, '').trim()
  const requestPrompt = asString(requestRecord.prompt, '').trim()
  const title = directPrompt || requestPrompt || fallback.trim()
  return title.length > 42 ? `${title.slice(0, 42)}...` : title
}

const sanitizeModelConfig = (value: unknown): VideoModelConfig | undefined => {
  const record = asRecord(value)
  const id = asString(record.id, '').trim()
  const tokenEstimatePolicy = sanitizeVideoTokenEstimatePolicy(record.tokenEstimatePolicy)
  if (!id) {
    return undefined
  }
  if (Object.hasOwn(record, 'tokenEstimatePolicy') && !tokenEstimatePolicy) {
    return undefined
  }

  return {
    id,
    label: asString(record.label, id),
    provider:
      record.provider === 'hoodmagic' ||
      record.provider === 'volcengine' ||
      record.provider === 'minimax' ||
      record.provider === 'both'
        ? record.provider
        : 'both',
    supports1080p: asBoolean(record.supports1080p, !id.includes('fast')),
    supportsWebSearch: asBoolean(record.supportsWebSearch, /seedance-2-0/i.test(id)),
    supportsReturnLastFrame: asBoolean(record.supportsReturnLastFrame, /seedance-2-0/i.test(id)),
    durationMin: asNumber(record.durationMin, /seedance-2-0/i.test(id) ? 4 : 2),
    durationMax: asNumber(record.durationMax, /seedance-2-0/i.test(id) ? 15 : 12),
    allowSmartDuration: asBoolean(record.allowSmartDuration, /seedance-2-0/i.test(id)),
    ...(tokenEstimatePolicy ? { tokenEstimatePolicy } : {}),
  }
}

const sanitizeModels = (provider: VideoProviderType, value: unknown): VideoModelConfig[] => {
  const incoming = Array.isArray(value)
    ? value.map(sanitizeModelConfig).filter((model): model is VideoModelConfig => Boolean(model))
    : []
  const byId = new Map<string, VideoModelConfig>()
  const builtInModels = provider === 'minimax' ? [] : builtInVideoModels
  for (const model of [...builtInModels, ...incoming]) {
    const existing = byId.get(model.id)
    const tokenEstimatePolicy = model.tokenEstimatePolicy ?? existing?.tokenEstimatePolicy
    byId.set(model.id, {
      ...existing,
      ...model,
      ...(tokenEstimatePolicy ? { tokenEstimatePolicy } : {}),
    })
  }

  return [...byId.values()]
}

const sanitizeProviderConfig = (provider: VideoProviderType, value: unknown): VideoProviderConfig => {
  const defaults = createProviderConfig(provider)
  const record = asRecord(value)
  const defaultResolutionValue = record.defaultResolution
  const defaultRatioValue = record.defaultRatio

  return {
    provider,
    baseUrl: asString(record.baseUrl, defaults.baseUrl),
    apiKey: asString(record.apiKey, ''),
    defaultModel: asString(record.defaultModel, defaults.defaultModel),
    defaultResolution: isVideoResolution(defaultResolutionValue) ? defaultResolutionValue : defaults.defaultResolution,
    defaultRatio: isVideoRatio(defaultRatioValue) ? defaultRatioValue : defaults.defaultRatio,
    defaultDuration: asNumber(record.defaultDuration, defaults.defaultDuration),
    generateAudio: asBoolean(record.generateAudio, defaults.generateAudio),
    enableWebSearch: asBoolean(record.enableWebSearch, defaults.enableWebSearch),
    models: sanitizeModels(provider, record.models),
    ...(typeof record.downloadDirectory === 'string' ? { downloadDirectory: record.downloadDirectory } : {}),
  }
}

const optionalString = (record: Record<string, unknown>, key: string): string | undefined => {
  return typeof record[key] === 'string' ? (record[key] as string) : undefined
}

export const sanitizeObjectStorageConfig = (value: unknown): ObjectStorageConfig => {
  const defaults = createDefaultObjectStorageConfig()
  const record = asRecord(value)
  const vendor = isObjectStorageVendor(record.vendor) ? record.vendor : defaults.vendor
  const seedanceAssetGroupId =
    Number.isSafeInteger(record.seedanceAssetGroupId) && (record.seedanceAssetGroupId as number) > 0
      ? (record.seedanceAssetGroupId as number)
      : undefined

  return {
    enabled: asBoolean(record.enabled, defaults.enabled),
    ...(typeof record.connectionId === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(record.connectionId)
      ? { connectionId: record.connectionId }
      : {}),
    ...(typeof record.name === 'string' ? { name: record.name.trim().slice(0, 100) } : {}),
    ...(record.archived === true ? { archived: true } : {}),
    vendor,
    authMode: isObjectStorageAuthMode(record.authMode) ? record.authMode : defaults.authMode,
    ...(optionalString(record, 'accessKeyId') !== undefined
      ? { accessKeyId: optionalString(record, 'accessKeyId') }
      : {}),
    ...(optionalString(record, 'accessKeySecret') !== undefined
      ? { accessKeySecret: optionalString(record, 'accessKeySecret') }
      : {}),
    ...(optionalString(record, 'secretId') !== undefined ? { secretId: optionalString(record, 'secretId') } : {}),
    ...(optionalString(record, 'secretKey') !== undefined ? { secretKey: optionalString(record, 'secretKey') } : {}),
    ...(optionalString(record, 'securityToken') !== undefined
      ? { securityToken: optionalString(record, 'securityToken') }
      : {}),
    ...(optionalString(record, 'stsToken') !== undefined ? { stsToken: optionalString(record, 'stsToken') } : {}),
    region: asString(
      record.region,
      vendor === 'tencent-cos' ? 'ap-beijing' : vendor === 'volcengine-tos' ? 'cn-beijing' : defaults.region,
    ),
    ...(optionalString(record, 'endpoint') !== undefined ? { endpoint: optionalString(record, 'endpoint') } : {}),
    bucket: asString(record.bucket, defaults.bucket),
    keyPrefix: asString(record.keyPrefix, defaults.keyPrefix ?? ''),
    publicDomain: asString(record.publicDomain, ''),
    stsEndpointUrl: asString(record.stsEndpointUrl, ''),
    stsRequestHeaders: sanitizeStsRequestHeaders(record.stsRequestHeaders),
    credentialRefreshBeforeExpireSeconds: asNumber(
      record.credentialRefreshBeforeExpireSeconds,
      defaults.credentialRefreshBeforeExpireSeconds,
    ),
    generatePublicUrl: asBoolean(record.generatePublicUrl, defaults.generatePublicUrl),
    autoCreateSeedanceAsset: asBoolean(record.autoCreateSeedanceAsset, defaults.autoCreateSeedanceAsset),
    autoPollAssetActive: asBoolean(record.autoPollAssetActive, defaults.autoPollAssetActive),
    ...(seedanceAssetGroupId !== undefined ? { seedanceAssetGroupId } : {}),
  }
}

const maskSecret = (value: string | undefined): string | undefined => {
  if (!value) {
    return value
  }

  if (value.length <= 8) {
    return '********'
  }

  return `${value.slice(0, 3)}********${value.slice(-4)}`
}

export const redactObjectStorageConfig = (config: ObjectStorageConfig): ObjectStorageConfig => ({
  ...config,
  ...(config.accessKeyId ? { accessKeyId: maskSecret(config.accessKeyId) } : {}),
  ...(config.accessKeySecret ? { accessKeySecret: maskSecret(config.accessKeySecret) } : {}),
  ...(config.secretId ? { secretId: maskSecret(config.secretId) } : {}),
  ...(config.secretKey ? { secretKey: maskSecret(config.secretKey) } : {}),
  ...(config.securityToken ? { securityToken: maskSecret(config.securityToken) } : {}),
  ...(config.stsToken ? { stsToken: maskSecret(config.stsToken) } : {}),
  stsRequestHeaders: redactStsRequestHeaders(config.stsRequestHeaders),
})

export const mergeRedactedObjectStorageConfig = (
  existing: ObjectStorageConfig,
  incoming: ObjectStorageConfig,
): ObjectStorageConfig => mergeSanitizedObjectStorageConfig(existing, sanitizeObjectStorageConfig(incoming))

export const sanitizeVideoToolSettings = (value: unknown): VideoToolSettings => {
  const defaults = createDefaultVideoToolSettings()
  const record = asRecord(value)
  const desktopPreferences = sanitizeDesktopPreferences(record.desktopPreferences)
  const libraryViewPreferences = sanitizeLibraryViewPreferences(record.libraryViewPreferences)
  const providerOrderPreferences = sanitizeProviderOrderPreferences(record.providerOrderPreferences)
  const networkRecord = asRecord(record.network)
  const manualProxyRecord = asRecord(networkRecord.manualProxy)
  const networkMode =
    networkRecord.mode === 'manual' || networkRecord.mode === 'direct' || networkRecord.mode === 'system'
      ? networkRecord.mode
      : defaults.network!.mode
  const network =
    networkMode === 'manual' &&
    (manualProxyRecord.protocol === 'http' || manualProxyRecord.protocol === 'https') &&
    typeof manualProxyRecord.host === 'string' &&
    manualProxyRecord.host.trim().length > 0 &&
    Number.isSafeInteger(manualProxyRecord.port) &&
    Number(manualProxyRecord.port) >= 1 &&
    Number(manualProxyRecord.port) <= 65535
      ? {
          version: 1 as const,
          mode: 'manual' as const,
          manualProxy: {
            protocol: manualProxyRecord.protocol as 'http' | 'https',
            host: manualProxyRecord.host.trim(),
            port: Number(manualProxyRecord.port),
            authEnabled: manualProxyRecord.authEnabled === true,
            ...(typeof manualProxyRecord.username === 'string' && manualProxyRecord.username.trim()
              ? { username: manualProxyRecord.username.trim() }
              : {}),
          },
          revision:
            Number.isSafeInteger(networkRecord.revision) && Number(networkRecord.revision) >= 0
              ? Number(networkRecord.revision)
              : 0,
          ...(typeof networkRecord.proxyCredentialId === 'string' && networkRecord.proxyCredentialId.trim()
            ? { proxyCredentialId: networkRecord.proxyCredentialId.trim() }
            : {}),
        }
      : {
          version: 1 as const,
          mode: networkMode,
          revision:
            Number.isSafeInteger(networkRecord.revision) && Number(networkRecord.revision) >= 0
              ? Number(networkRecord.revision)
              : 0,
        }

  return {
    appearanceTheme: isAppearanceTheme(record.appearanceTheme) ? record.appearanceTheme : defaults.appearanceTheme,
    ...(desktopPreferences ? { desktopPreferences } : {}),
    ...(libraryViewPreferences ? { libraryViewPreferences } : {}),
    ...(providerOrderPreferences ? { providerOrderPreferences } : {}),
    interfaceLanguage: isInterfaceLanguage(record.interfaceLanguage)
      ? record.interfaceLanguage
      : defaults.interfaceLanguage,
    objectStorage: sanitizeObjectStorageConfig(record.objectStorage),
    network,
    ...(Array.isArray(record.objectStorageConnections)
      ? { objectStorageConnections: record.objectStorageConnections.map(sanitizeObjectStorageConfig) }
      : {}),
    ...(typeof record.defaultObjectStorageConnectionId === 'string'
      ? { defaultObjectStorageConnectionId: record.defaultObjectStorageConnectionId }
      : {}),
    ...(record.seedanceAssetRegistration && typeof record.seedanceAssetRegistration === 'object'
      ? {
          seedanceAssetRegistration: {
            autoCreate: asRecord(record.seedanceAssetRegistration).autoCreate === true,
            autoPoll: asRecord(record.seedanceAssetRegistration).autoPoll === true,
            ...(Number.isSafeInteger(asRecord(record.seedanceAssetRegistration).groupId) &&
            Number(asRecord(record.seedanceAssetRegistration).groupId) > 0
              ? { groupId: Number(asRecord(record.seedanceAssetRegistration).groupId) }
              : {}),
          },
        }
      : {}),
    ...(typeof record.defaultTextModelId === 'string' && record.defaultTextModelId.trim()
      ? { defaultTextModelId: record.defaultTextModelId.trim() }
      : {}),
    ...(typeof record.defaultImageModelId === 'string' && record.defaultImageModelId.trim()
      ? { defaultImageModelId: record.defaultImageModelId.trim() }
      : {}),
    ...(typeof record.defaultVideoModelId === 'string' && record.defaultVideoModelId.trim()
      ? { defaultVideoModelId: record.defaultVideoModelId.trim() }
      : {}),
    ...(typeof record.defaultAudioModelId === 'string' && record.defaultAudioModelId.trim()
      ? { defaultAudioModelId: record.defaultAudioModelId.trim() }
      : {}),
    ...(typeof record.downloadDirectory === 'string' ? { downloadDirectory: record.downloadDirectory } : {}),
  }
}

export const sanitizeLegacyVideoToolSettings = (value: unknown): LegacyVideoToolSettings => {
  const defaults = createDefaultLegacyVideoToolSettings()
  const record = asRecord(value)
  const providers = asRecord(record.providers)
  return {
    ...sanitizeVideoToolSettings(value),
    activeProvider: isVideoProviderType(record.activeProvider) ? record.activeProvider : defaults.activeProvider,
    providers: {
      hoodmagic: sanitizeProviderConfig('hoodmagic', providers.hoodmagic),
      volcengine: sanitizeProviderConfig('volcengine', providers.volcengine),
      minimax: sanitizeProviderConfig('minimax', providers.minimax),
      bailian: sanitizeProviderConfig('bailian', providers.bailian),
      kling: sanitizeProviderConfig('kling', providers.kling),
      google: sanitizeProviderConfig('google', providers.google),
      moyu: sanitizeProviderConfig('moyu', providers.moyu),
    },
  }
}
