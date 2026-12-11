import type { UpsertProviderInstallationRequest } from '../../../shared/providerInstallationContracts'
import type {
  ProviderCapabilityManifestPublicDto,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../mediaConfigurationV5Contracts'
import {
  type ProviderInstallationConnectionScope,
  providerInstallationConnectionScopesFor,
  resolveProviderInstallationConnectionScope,
  resolveProviderInstallationConnectionScopeForUrl,
} from './ProviderInstallationConnectionScopes'
import {
  failProviderInstallation,
  filterProviderInstallationValues,
  hasProviderInstallationValues,
  ProviderInstallationServiceError,
  type ProviderInstallationStringMap,
  type ProviderInstallationWriteOnlySecretMap,
  validateProviderInstallationApiKey,
  validateProviderInstallationBoolean,
  validateProviderInstallationDisplayName,
  validateProviderInstallationFingerprint,
  validateProviderInstallationIdentifier,
  validateProviderInstallationStringMap,
  validateProviderInstallationUrl,
} from './ProviderInstallationValidation'

type ProviderDefinition = ProviderCapabilityManifestPublicDto['providerDefinitions'][number]

export type ValidatedProviderInstallationUpsertRequest = Readonly<{
  connectionKind?: 'official' | 'custom'
  registryFingerprint: string
  providerInstallationId?: string
  providerDefinitionId?: string
  displayName?: string
  enabled?: boolean
  url?: string
  apiKey?: string
  connectionScope?: string
  endpointValues: ProviderInstallationStringMap
  writeOnlySecretValues: ProviderInstallationWriteOnlySecretMap
  compatibleProtocol?: 'seedance_video'
}>

export const expectedConnectionForSlot = (
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
  profileId: string,
  slotId: string,
) => {
  const matches = catalog.providerConnections.filter(
    (connection) => connection.providerProfileId === profileId && connection.slotId === slotId,
  )
  if (matches.length > 1) return failProviderInstallation('provider_installation_ambiguous_connection')
  return matches[0]
}

/**
 * These mappings are explicit contract declarations, not a schema-name
 * heuristic. A new vendor or slot must opt in only after its URL and bearer
 * credential semantics have been verified together.
 */
export const routeUrlKeyInstallation = (
  manifest: ProviderCapabilityManifestPublicDto,
  definition: ProviderDefinition,
  url: string | undefined,
  persistedConnectionScope: string | undefined,
  requestedConnectionScope: string | undefined,
): ProviderInstallationConnectionScope => {
  const explicitlySelected = requestedConnectionScope === undefined ? undefined : resolveProviderInstallationConnectionScope(definition.id, requestedConnectionScope)
  const route =
    persistedConnectionScope === undefined
      ? url === undefined
        ? undefined
        : explicitlySelected?.explicitSelectionOnly && explicitlySelected.acceptsUrl(new URL(url))
          ? explicitlySelected
          : resolveProviderInstallationConnectionScopeForUrl(definition.id, url)
      : resolveProviderInstallationConnectionScope(definition.id, persistedConnectionScope)
  if (requestedConnectionScope !== undefined && requestedConnectionScope !== route?.id) {
    return failProviderInstallation('provider_installation_url_key_unsupported')
  }
  if (!route) return failProviderInstallation('provider_installation_url_key_unsupported')
  for (const slotId of route.slotIds) {
    const slot = definition.connectionSlots.find((candidate) => candidate.slotId === slotId)
    if (
      !slot ||
      slot.endpointSchemaId !== route.endpointSchemaId ||
      slot.credentialSchemaId !== route.credentialSchemaId
    ) {
      return failProviderInstallation('provider_installation_url_key_unsupported')
    }
  }
  const endpointSchema = manifest.endpointSchemas.find((schema) => schema.id === route.endpointSchemaId)
  const credentialSchema = manifest.credentialSchemas.find((schema) => schema.id === route.credentialSchemaId)
  if (
    !endpointSchema ||
    !credentialSchema ||
    endpointSchema.fields.some((field) =>
      field.key !== 'baseUrl' &&
      (!field.advanced || !['textProtocol', 'chatTokenParameter', 'textOutputTokenLimit'].includes(field.key)),
    ) ||
    endpointSchema.fields[0]?.key !== 'baseUrl' ||
    credentialSchema.fields.length !== 1 ||
    credentialSchema.fields[0]?.key !== 'apiKey'
  ) {
    return failProviderInstallation('provider_installation_url_key_unsupported')
  }
  return route
}

export const assertProviderInstallationConnectionScope = (
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
  profileId: string | undefined,
  route: ProviderInstallationConnectionScope | undefined,
): void => {
  if (!profileId || !route) return
  const targetedSlots = new Set(route.slotIds)
  if (
    catalog.providerConnections.some(
      (connection) => connection.providerProfileId === profileId && !targetedSlots.has(connection.slotId),
    )
  ) {
    failProviderInstallation('provider_installation_invalid')
  }
}

export const projectProviderInstallationConnectionScopes = (
  providerDefinitionId: string,
): readonly Readonly<{
  id: string
  labelKey: string
  mediaKinds: readonly ('text' | 'image' | 'video' | 'audio')[]
}>[] =>
  providerInstallationConnectionScopesFor(providerDefinitionId).filter(scope => scope.availableForNewInstallation !== false && scope.id !== 'minimax.language-image-video').map((scope) => ({
    id: scope.id,
    labelKey: scope.labelKey,
    mediaKinds: scope.mediaKinds,
  }))

const validateCredentialUpdates = (
  value: unknown,
  apiKey: unknown,
  legacy: unknown,
): ProviderInstallationWriteOnlySecretMap => {
  if (apiKey !== undefined || legacy !== undefined || !value || typeof value !== 'object' || Array.isArray(value))
    return failProviderInstallation('provider_installation_invalid')
  const result: Record<string, string | undefined> = {}
  for (const [key, intent] of Object.entries(value)) {
    if (!intent || typeof intent !== 'object' || Array.isArray(intent))
      return failProviderInstallation('provider_installation_invalid')
    const update = intent as Record<string, unknown>
    if (Object.keys(update).some((key) => key !== 'action' && key !== 'value'))
      return failProviderInstallation('provider_installation_invalid')
    if (update.action === 'replace') {
      const secret = validateProviderInstallationApiKey(update.value)
      if (/^[•●*]+$/u.test(secret)) return failProviderInstallation('provider_installation_invalid')
      result[key] = secret
    } else if (update.action === 'clear' && update.value === undefined) result[key] = undefined
    else if (update.action !== 'unchanged' || update.value !== undefined)
      return failProviderInstallation('provider_installation_invalid')
  }
  return result
}

export const validateProviderInstallationUpsertRequest = (
  request: UpsertProviderInstallationRequest,
): ValidatedProviderInstallationUpsertRequest => {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return failProviderInstallation('provider_installation_invalid')
  }
  const raw = request as Record<string, unknown>
  const allowed = [
    'connectionKind',
    'registryFingerprint',
    'providerInstallationId',
    'providerDefinitionId',
    'displayName',
    'enabled',
    'url',
    'apiKey',
    'credentialUpdates',
    'connectionScope',
    'endpointValues',
    'writeOnlySecretValues',
    'compatibleProtocol',
  ]
  if (Object.keys(raw).some((key) => !allowed.includes(key))) {
    return failProviderInstallation('provider_installation_invalid')
  }
  return {
    ...(raw.connectionKind === undefined
      ? {}
      : raw.connectionKind === 'official' || raw.connectionKind === 'custom'
        ? { connectionKind: raw.connectionKind }
        : failProviderInstallation('provider_installation_invalid')),
    registryFingerprint: validateProviderInstallationFingerprint(raw.registryFingerprint),
    ...(raw.providerInstallationId === undefined
      ? {}
      : { providerInstallationId: validateProviderInstallationIdentifier(raw.providerInstallationId) }),
    ...(raw.providerDefinitionId === undefined
      ? {}
      : { providerDefinitionId: validateProviderInstallationIdentifier(raw.providerDefinitionId) }),
    ...(raw.displayName === undefined ? {} : { displayName: validateProviderInstallationDisplayName(raw.displayName) }),
    ...(raw.enabled === undefined ? {} : { enabled: validateProviderInstallationBoolean(raw.enabled) }),
    ...(raw.url === undefined ? {} : { url: validateProviderInstallationUrl(raw.url) }),
    ...(raw.apiKey === undefined ? {} : { apiKey: validateProviderInstallationApiKey(raw.apiKey) }),
    ...(raw.connectionScope === undefined
      ? {}
      : { connectionScope: validateProviderInstallationIdentifier(raw.connectionScope) }),
    endpointValues:
      raw.endpointValues === undefined
        ? {}
        : (validateProviderInstallationStringMap(raw.endpointValues, false) as ProviderInstallationStringMap),
    writeOnlySecretValues:
      raw.credentialUpdates !== undefined
        ? validateCredentialUpdates(raw.credentialUpdates, raw.apiKey, raw.writeOnlySecretValues)
        : raw.writeOnlySecretValues === undefined
          ? {}
          : (validateProviderInstallationStringMap(
              raw.writeOnlySecretValues,
              true,
            ) as ProviderInstallationWriteOnlySecretMap),
    ...(raw.compatibleProtocol === undefined
      ? {}
      : raw.compatibleProtocol === 'seedance_video'
        ? { compatibleProtocol: 'seedance_video' as const }
        : failProviderInstallation('provider_installation_compatible_protocol_invalid')),
  }
}

export const assertKnownProviderInstallationSetupFields = (
  manifest: ProviderCapabilityManifestPublicDto,
  definition: ProviderDefinition,
  endpointValues: ProviderInstallationStringMap,
  writeOnlySecretValues: ProviderInstallationWriteOnlySecretMap,
): void => {
  const endpointKeys = new Set<string>()
  const credentialKeys = new Set<string>()
  for (const slot of definition.connectionSlots) {
    const endpointSchema = manifest.endpointSchemas.find((schema) => schema.id === slot.endpointSchemaId)
    const credentialSchema = manifest.credentialSchemas.find((schema) => schema.id === slot.credentialSchemaId)
    if (!endpointSchema || !credentialSchema) {
      throw new ProviderInstallationServiceError('provider_installation_definition_not_found')
    }
    for (const field of endpointSchema.fields) endpointKeys.add(field.key)
    for (const field of credentialSchema.fields) credentialKeys.add(field.key)
  }
  if (
    Object.keys(endpointValues).some((key) => !endpointKeys.has(key)) ||
    Object.keys(writeOnlySecretValues).some((key) => !credentialKeys.has(key))
  ) {
    failProviderInstallation('provider_installation_invalid')
  }
}

export const assertRequiredProviderInstallationSetupForMissingSlots = (
  manifest: ProviderCapabilityManifestPublicDto,
  definition: ProviderDefinition,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
  profileId: string | undefined,
  endpointValues: ProviderInstallationStringMap,
  writeOnlySecretValues: ProviderInstallationWriteOnlySecretMap,
  slotIds: readonly string[] = definition.connectionSlots.filter((slot) =>
    slot.slotId !== 'speech-generation' && slot.slotId !== 'music-generation'
  ).map((slot) => slot.slotId),
): void => {
  for (const slot of definition.connectionSlots) {
    if (!slotIds.includes(slot.slotId)) continue
    if (profileId !== undefined && expectedConnectionForSlot(catalog, profileId, slot.slotId)) continue
    const endpointSchema = manifest.endpointSchemas.find((schema) => schema.id === slot.endpointSchemaId)
    const credentialSchema = manifest.credentialSchemas.find((schema) => schema.id === slot.credentialSchemaId)
    if (!endpointSchema || !credentialSchema) {
      throw new ProviderInstallationServiceError('provider_installation_definition_not_found')
    }
    const endpointMissing = endpointSchema.fields.some(
      (field) => field.required && endpointValues[field.key] === undefined,
    )
    const credentialMissing = credentialSchema.fields.some(
      (field) => field.required && writeOnlySecretValues[field.key] === undefined,
    )
    if (endpointMissing || credentialMissing) failProviderInstallation('provider_installation_invalid')
  }
}

export const planProviderInstallationConnections = (
  manifest: ProviderCapabilityManifestPublicDto,
  definition: ProviderDefinition,
  existingProfileId: string | undefined,
  endpointValues: ProviderInstallationStringMap,
  writeOnlySecretValues: ProviderInstallationWriteOnlySecretMap,
  slotIds: readonly string[] = definition.connectionSlots.filter((slot) =>
    slot.slotId !== 'speech-generation' && slot.slotId !== 'music-generation'
  ).map((slot) => slot.slotId),
) =>
  definition.connectionSlots.flatMap((slot) => {
    if (!slotIds.includes(slot.slotId)) return []
    const endpointSchema = manifest.endpointSchemas.find((schema) => schema.id === slot.endpointSchemaId)
    const credentialSchema = manifest.credentialSchemas.find((schema) => schema.id === slot.credentialSchemaId)
    if (!endpointSchema || !credentialSchema) {
      return failProviderInstallation('provider_installation_definition_not_found')
    }
    const slotEndpointValues = filterProviderInstallationValues(
      endpointValues,
      endpointSchema.fields.map((field) => field.key),
    )
    const slotCredentialValues = filterProviderInstallationValues(
      writeOnlySecretValues,
      credentialSchema.fields.map((field) => field.key),
    )
    if (
      existingProfileId !== undefined &&
      !hasProviderInstallationValues(slotEndpointValues) &&
      !hasProviderInstallationValues(slotCredentialValues)
    ) {
      return []
    }
    return [
      {
        slotId: slot.slotId,
        ...(hasProviderInstallationValues(slotEndpointValues) ? { endpointConfig: slotEndpointValues } : {}),
        ...(hasProviderInstallationValues(slotCredentialValues) ? { credentialValues: slotCredentialValues } : {}),
      },
    ]
  })
