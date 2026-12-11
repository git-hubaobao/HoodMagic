import { MEDIA_IPC_CHANNELS } from '../../shared/video'
import { ProviderInstallationService } from '../media/installations/ProviderInstallationService'
import { registerProviderInstallationIpc } from '../media/installations/registerProviderInstallationIpc'
import type { ImageIpcDependencies, ImageIpcHandler, ImageIpcRegistrar } from './registerImageIpcContracts'
import { safeHandler } from './registerImageIpcSafety'
import {
  assertArgumentCount,
  fail,
  parseBoolean,
  parseDisplayName,
  parseIdentifier,
  parseObjectRequest,
  parseTrimmedString,
} from './registerImageIpcValidation'

const parseSchemaFieldValues = (
  value: unknown,
  field: string,
  allowedValue: (value: unknown) => boolean,
): Record<string, string | number | boolean> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${field} must be an object.`)
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 32) fail(`${field} has too many fields.`)
  const parsed: Record<string, string | number | boolean> = {}
  for (const [key, entry] of entries) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(key) || !allowedValue(entry)) {
      fail(`${field} is invalid.`)
    }
    if (typeof entry === 'string' && entry.length > 16_384) fail(`${field} is invalid.`)
    parsed[key] = entry as string | number | boolean
  }
  return parsed
}

const parseCapabilityValues = (value: unknown): Record<string, string | number | boolean | readonly string[]> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('capabilityValues must be an object.')
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 32) fail('capabilityValues has too many fields.')
  const parsed: Record<string, string | number | boolean | readonly string[]> = {}
  for (const [key, entry] of entries) {
    const validStringArray =
      Array.isArray(entry) &&
      entry.length <= 32 &&
      entry.every((item) => typeof item === 'string' && item.length <= 512)
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(key) ||
      !(
        typeof entry === 'string' ||
        typeof entry === 'boolean' ||
        (typeof entry === 'number' && Number.isFinite(entry)) ||
        validStringArray
      )
    ) {
      fail('capabilityValues is invalid.')
    }
    if (typeof entry === 'string' && entry.length > 512) fail('capabilityValues is invalid.')
    parsed[key] = entry as string | number | boolean | readonly string[]
  }
  return parsed
}

const parseMediaKind = (value: unknown): 'text' | 'image' | 'video' | 'audio' => {
  if (value === 'text' || value === 'image' || value === 'video' || value === 'audio') return value
  return fail('mediaKind must be text, image, video, or audio.')
}

export const registerImageMediaIpcHandlers = (
  registrar: ImageIpcRegistrar,
  dependencies: ImageIpcDependencies,
): void => {
  const handle = (channel: string, handler: ImageIpcHandler): void => registrar.handle(channel, safeHandler(handler))

  // The V5 image IPC surface remains for migration compatibility. Ordinary
  // provider setup enters through the redacted installation facade below.
  registerProviderInstallationIpc(registrar, {
    ...(dependencies.resolveTextModelExecution ? { resolveTextModelExecution: dependencies.resolveTextModelExecution } : {}),
    ...(dependencies.providerInstallationRemovalService === undefined
      ? {}
      : { providerInstallationRemovalService: dependencies.providerInstallationRemovalService }),
    providerInstallationService: new ProviderInstallationService({
      mediaConfigurationV5Service: dependencies.mediaConfigurationV5Service as never,
      ...(dependencies.providerModelDiscoveryService === undefined
        ? {}
        : { providerModelDiscoveryService: dependencies.providerModelDiscoveryService }),
    }),
  })

  handle(MEDIA_IPC_CHANNELS.listProviderCapabilityManifest, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    return dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
  })

  handle(MEDIA_IPC_CHANNELS.listProviderRuntimeCatalog, async (_event, ...args) => {
    assertArgumentCount(args, 0)
    return dependencies.mediaConfigurationV5Service.listRendererGenerationRuntimeCatalog()
  })

  const assertRegistryFingerprint = async (value: unknown): Promise<void> => {
    const fingerprint = parseTrimmedString(value, 'registryFingerprint', 128)
    const manifest = await dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (fingerprint !== manifest.registryFingerprint) fail('Registry configuration has changed.')
  }

  handle(MEDIA_IPC_CHANNELS.createProviderProfile, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'providerDefinitionId', 'name', 'enabled'],
      ['registryFingerprint', 'providerDefinitionId', 'name'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    return dependencies.mediaConfigurationV5Service.createProviderProfile({
      providerDefinitionId: parseIdentifier(request.providerDefinitionId, 'providerDefinitionId'),
      name: parseDisplayName(request.name, 'name'),
      ...(Object.hasOwn(request, 'enabled') ? { enabled: parseBoolean(request.enabled, 'enabled') } : {}),
      registryFingerprint: request.registryFingerprint as string,
    })
  })

  handle(MEDIA_IPC_CHANNELS.configureProviderConnectionEndpoint, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'providerProfileId', 'slotId', 'endpointConfig', 'enabled'],
      ['registryFingerprint', 'providerProfileId', 'slotId'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    return dependencies.mediaConfigurationV5Service.createProviderConnection({
      providerProfileId: parseIdentifier(request.providerProfileId, 'providerProfileId'),
      slotId: parseIdentifier(request.slotId, 'slotId'),
      ...(Object.hasOwn(request, 'endpointConfig')
        ? {
            endpointConfig: parseSchemaFieldValues(
              request.endpointConfig,
              'endpointConfig',
              (value) =>
                typeof value === 'string' ||
                typeof value === 'boolean' ||
                (typeof value === 'number' && Number.isFinite(value)),
            ),
          }
        : {}),
      ...(Object.hasOwn(request, 'enabled') ? { enabled: parseBoolean(request.enabled, 'enabled') } : {}),
      registryFingerprint: request.registryFingerprint as string,
    })
  })

  handle(MEDIA_IPC_CHANNELS.setProviderConnectionCredentials, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'providerConnectionId', 'credentialValues'],
      ['registryFingerprint', 'providerConnectionId', 'credentialValues'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    const connectionId = parseIdentifier(request.providerConnectionId, 'providerConnectionId')
    const catalog = await dependencies.mediaConfigurationV5Service.listRuntimeCatalog()
    const connection = catalog.providerConnections.find((candidate) => candidate.id === connectionId)
    if (!connection) return fail('Provider connection was not found.')
    const credentialValues = parseSchemaFieldValues(
      request.credentialValues,
      'credentialValues',
      (value) => typeof value === 'string',
    )
    return dependencies.mediaConfigurationV5Service.replaceProviderConnectionCredentials(
      connection.providerProfileId,
      connection.id,
      credentialValues as Record<string, string>,
      request.registryFingerprint as string,
    )
  })

  handle(MEDIA_IPC_CHANNELS.createMediaModelFromPreset, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'providerConnectionId', 'modelPresetId', 'enabled'],
      ['registryFingerprint', 'providerConnectionId', 'modelPresetId'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    return dependencies.mediaConfigurationV5Service.createMediaModelFromPreset(
      parseIdentifier(request.providerConnectionId, 'providerConnectionId'),
      parseIdentifier(request.modelPresetId, 'modelPresetId'),
      Object.hasOwn(request, 'enabled') ? parseBoolean(request.enabled, 'enabled') : true,
      request.registryFingerprint as string,
    )
  })

  handle(MEDIA_IPC_CHANNELS.createProviderModel, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      [
        'registryFingerprint',
        'providerProfileId',
        'providerConnectionId',
        'adapterId',
        'label',
        'upstreamModel',
        'capabilityValues',
        'enabled',
      ],
      ['registryFingerprint', 'providerProfileId', 'providerConnectionId', 'adapterId', 'upstreamModel'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    return dependencies.mediaConfigurationV5Service.createMediaModel({
      providerProfileId: parseIdentifier(request.providerProfileId, 'providerProfileId'),
      providerConnectionId: parseIdentifier(request.providerConnectionId, 'providerConnectionId'),
      adapterId: parseIdentifier(request.adapterId, 'adapterId'),
      upstreamModel: parseTrimmedString(request.upstreamModel, 'upstreamModel', 512),
      ...(Object.hasOwn(request, 'label') ? { label: parseDisplayName(request.label, 'label') } : {}),
      ...(Object.hasOwn(request, 'capabilityValues')
        ? { capabilityValues: parseCapabilityValues(request.capabilityValues) }
        : {}),
      ...(Object.hasOwn(request, 'enabled') ? { enabled: parseBoolean(request.enabled, 'enabled') } : {}),
      registryFingerprint: request.registryFingerprint as string,
    })
  })

  handle(MEDIA_IPC_CHANNELS.setProviderModelEnabled, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'providerProfileId', 'modelConfigId', 'enabled'],
      ['registryFingerprint', 'providerProfileId', 'modelConfigId', 'enabled'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    return dependencies.mediaConfigurationV5Service.setMediaModelEnabled(
      parseIdentifier(request.providerProfileId, 'providerProfileId'),
      parseIdentifier(request.modelConfigId, 'modelConfigId'),
      parseBoolean(request.enabled, 'enabled'),
      request.registryFingerprint as string,
    )
  })

  handle(MEDIA_IPC_CHANNELS.setProviderModelDefault, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'mediaKind', 'modelConfigId'],
      ['registryFingerprint', 'mediaKind'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    return dependencies.mediaConfigurationV5Service.setDefaultMediaModel(
      parseMediaKind(request.mediaKind),
      Object.hasOwn(request, 'modelConfigId') ? parseIdentifier(request.modelConfigId, 'modelConfigId') : undefined,
      request.registryFingerprint as string,
    )
  })

  handle(MEDIA_IPC_CHANNELS.executeProviderConnectionTest, async (_event, ...args) => {
    const request = parseObjectRequest(
      args,
      ['registryFingerprint', 'providerProfileId', 'providerConnectionId', 'adapterId', 'contractVersion'],
      ['registryFingerprint', 'providerProfileId', 'providerConnectionId', 'adapterId', 'contractVersion'],
    )
    await assertRegistryFingerprint(request.registryFingerprint)
    if (request.contractVersion !== 1) fail('contractVersion must be 1.')
    return dependencies.mediaConfigurationV5Service.executeProviderConnectionTest({
      providerProfileId: parseIdentifier(request.providerProfileId, 'providerProfileId'),
      providerConnectionId: parseIdentifier(request.providerConnectionId, 'providerConnectionId'),
      adapterId: parseIdentifier(request.adapterId, 'adapterId'),
      contractVersion: 1,
      registryFingerprint: request.registryFingerprint as string,
    })
  })
}
