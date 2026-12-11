import { createHash } from 'node:crypto'

import type {
  ProviderInstallationDefinitionPublicDto,
  ProviderInstallationPublicDto,
} from '../../../shared/providerInstallationContracts'
import type {
  ProviderCapabilityManifestPublicDto,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../mediaConfigurationV5Contracts'
import {
  inferProviderInstallationConnectionScope,
  officialProviderBaseUrls,
  projectProviderInstallationConnectionScopes,
} from './ProviderInstallationConnectionScopes'

type DefinitionProjection = Readonly<{
  definition: ProviderInstallationDefinitionPublicDto
  legacySetupFields: readonly ProviderInstallationDefinitionPublicDto['setupFields'][number][]
  slotFieldKeys: ReadonlyMap<string, readonly string[]>
}>

const unique = <T>(values: readonly T[]): readonly T[] => [...new Set(values)]

const providerInstallationGroup = (definitionId: string): Readonly<{ id: string; labelKey: string }> => {
  if (definitionId === 'third-party-compatible') return { id: definitionId, labelKey: 'provider.thirdPartyCompatible.label' }
  if (definitionId === 'openai-compatible') {
    return { id: 'openai', labelKey: 'provider.openaiCompatible.label' }
  }
  return { id: definitionId, labelKey: `provider.${definitionId}.label` }
}

/**
 * An installation id is intentionally one-way from the internal profile id.
 * It remains stable for a profile's lifetime but cannot be used by renderer
 * code to recover or join profile/connection records.
 */
export const toProviderInstallationPublicId = (providerProfileId: string): string =>
  `installation_${createHash('sha256').update(`provider-installation-v1:${providerProfileId}`).digest('hex').slice(0, 32)}`

const providerClassification = (
  classification: ProviderCapabilityManifestPublicDto['providerDefinitions'][number]['classification'],
): 'official' | 'custom' => (classification === 'official' ? 'official' : 'custom')

const requiredFieldKeys = (fields: readonly Readonly<{ key: string; required: boolean }>[]): readonly string[] =>
  fields.filter((field) => field.required).map((field) => field.key)

const isEquivalentSetupField = (
  left: ProviderInstallationDefinitionPublicDto['setupFields'][number],
  right: ProviderInstallationDefinitionPublicDto['setupFields'][number],
): boolean => JSON.stringify(left) === JSON.stringify(right)

export const projectProviderInstallationDefinitions = (
  manifest: ProviderCapabilityManifestPublicDto,
): readonly DefinitionProjection[] => {
  const endpointSchemas = new Map(manifest.endpointSchemas.map((schema) => [schema.id, schema]))
  const credentialSchemas = new Map(manifest.credentialSchemas.map((schema) => [schema.id, schema]))

  return manifest.providerDefinitions.map((definition) => {
    const fieldByKey = new Map<string, ProviderInstallationDefinitionPublicDto['setupFields'][number]>()
    const slotFieldKeys = new Map<string, readonly string[]>()
    for (const slot of definition.connectionSlots) {
      const endpointSchema = endpointSchemas.get(slot.endpointSchemaId)
      const credentialSchema = credentialSchemas.get(slot.credentialSchemaId)
      if (!endpointSchema || !credentialSchema) throw new Error('Provider installation definition is invalid.')
      const setupFields = [
        ...endpointSchema.fields.map((field) => ({
          key: field.key,
          labelKey: field.labelKey,
          control: field.control,
          required: field.required,
          ...(field.advanced ? { advanced: field.advanced } : {}),
          ...(field.defaultValue === undefined ? {} : { defaultValue: field.defaultValue }),
          ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option })) }),
        })),
        ...credentialSchema.fields.map((field) => ({
          key: field.key,
          labelKey: field.labelKey,
          control: field.control,
          required: field.required,
          ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option })) }),
        })),
      ] as const
      for (const field of setupFields) {
        const existing = fieldByKey.get(field.key)
        if (existing && !isEquivalentSetupField(existing, field)) {
          throw new Error('Provider installation definition has conflicting setup fields.')
        }
        fieldByKey.set(field.key, field)
      }
      slotFieldKeys.set(
        slot.slotId,
        setupFields.map((field) => field.key),
      )
    }

    const group = providerInstallationGroup(definition.id)
    const supportsOpenAiText = definition.connectionSlots.some((slot) =>
      slot.mediaKinds.includes('text') && slot.allowedAdapterIds.includes('openai.chat-completions'),
    )
    const legacySetupFields = [...fieldByKey.values()]
      .filter((field) => !field.advanced || supportsOpenAiText)
      .map((field) => ({
      ...field,
      ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option })) }),
    }))
    const connectionScopes = projectProviderInstallationConnectionScopes(definition.id)
    const setupFields =
      connectionScopes.length === 0
        ? legacySetupFields
        : [
            { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text' as const, required: true },
            { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text' as const, required: true },
            ...legacySetupFields.filter((field) => field.advanced),
          ]
    const publicDefinition: ProviderInstallationDefinitionPublicDto = {
      id: definition.id,
      ...(officialProviderBaseUrls[definition.id]
        ? { officialUrlPreset: officialProviderBaseUrls[definition.id] }
        : {}),
      manualTemplates: [
        ...(['openai-compatible', 'third-party-compatible'].includes(definition.id)
          ? [
              {
                id: 'openai-compatible-text-v1',
                version: 1 as const,
                mediaKind: 'text' as const,
                labelKey: 'provider.template.basicText',
                upstreamModelIds: manifest.modelPresets.filter(preset => preset.providerDefinitionId === definition.id && preset.mediaKind === 'text' && preset.adapterId === 'openai.chat-completions').map(preset => preset.upstreamModel),
              },
            ]
          : []),
        ...manifest.modelPresets
          .filter(
            (preset) =>
              preset.providerDefinitionId === definition.id &&
              (preset.mediaKind === 'text' || preset.mediaKind === 'image'),
          )
          .map((preset) => ({
            id: `preset:support.${preset.id}`,
            version: 1 as const,
            mediaKind: preset.mediaKind as 'text' | 'image',
            labelKey: preset.labelKey,
            upstreamModelIds: [preset.upstreamModel],
          })),
      ],
      displayNameKey: definition.labelKey,
      classification: providerClassification(definition.classification),
      vendorGroupId: group.id,
      vendorGroupLabelKey: group.labelKey,
      mediaKinds: unique(definition.connectionSlots.flatMap((slot) => slot.mediaKinds)),
      setupFields,
      ...(connectionScopes.length === 0 ? {} : { connectionScopes }),
    }
    return { definition: publicDefinition, legacySetupFields, slotFieldKeys }
  })
}

const projectInvalidReason = (reasonCode: string): string => {
  if (reasonCode === 'provider_profile_disabled') return 'provider_disabled'
  if (reasonCode === 'provider_connection_disabled') return 'connection_disabled'
  if (reasonCode === 'credential_unusable') return 'credential_unusable'
  return 'configuration_invalid'
}

export const projectProviderInstallations = (
  manifest: ProviderCapabilityManifestPublicDto,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
): readonly ProviderInstallationPublicDto[] => {
  const definitions = new Map(
    projectProviderInstallationDefinitions(manifest).map((entry) => [entry.definition.id, entry] as const),
  )
  return catalog.providerProfiles.flatMap((profile) => {
    const definition = definitions.get(profile.providerDefinitionId)
    if (!definition) return []
    const slots = manifest.providerDefinitions.find(
      (candidate) => candidate.id === profile.providerDefinitionId,
    )?.connectionSlots
    if (!slots) return []
    const connectionsBySlot = new Map(
      catalog.providerConnections
        .filter((connection) => connection.providerProfileId === profile.id)
        .map((connection) => [connection.slotId, connection] as const),
    )
    const connectionIds = new Set(
      catalog.providerConnections
        .filter((connection) => connection.providerProfileId === profile.id)
        .map((connection) => connection.id),
    )
    const mediaKinds = unique(
      slots.filter((slot) => connectionsBySlot.has(slot.slotId)).flatMap((slot) => slot.mediaKinds),
    )
    const fieldStatuses = new Map<string, boolean>()
    const missingFieldKeys: string[] = []
    const invalidReasonCodes: string[] = []

    for (const slot of slots) {
      const connection = connectionsBySlot.get(slot.slotId)
      const fieldKeys = definition.slotFieldKeys.get(slot.slotId) ?? []
      if (!connection) {
        continue
      }
      const credentialFieldStatuses = new Map(
        connection.credential.fields.map((field) => [field.fieldKey, field.configured] as const),
      )
      for (const fieldKey of fieldKeys) {
        const configured = credentialFieldStatuses.get(fieldKey) ?? connection.endpoint.status === 'configured'
        fieldStatuses.set(fieldKey, (fieldStatuses.get(fieldKey) ?? true) && configured)
      }
      if (connection.configurationStatus.state === 'incomplete') {
        for (const fieldKey of connection.configurationStatus.missingFieldKeys) {
          const publicFieldKey = fieldKey.startsWith('credential.') ? fieldKey.slice('credential.'.length) : fieldKey
          if (fieldKeys.includes(publicFieldKey)) missingFieldKeys.push(publicFieldKey)
        }
      } else if (connection.configurationStatus.state === 'invalid') {
        invalidReasonCodes.push(...connection.configurationStatus.reasonCodes.map(projectInvalidReason))
      }
    }

    const actualScope = inferProviderInstallationConnectionScope(profile.providerDefinitionId, [
      ...connectionsBySlot.keys(),
    ])
    const visibleSetupFields =
      actualScope === undefined ? definition.legacySetupFields : definition.definition.setupFields
    const fieldStatusEntries = visibleSetupFields.map((field) => ({
      key: field.key,
      configured: fieldStatuses.get(field.key) ?? false,
    }))
    const configurationStatus =
      invalidReasonCodes.length > 0
        ? ({ state: 'invalid', reasonCodes: unique(invalidReasonCodes) } as const)
        : missingFieldKeys.length > 0 || fieldStatusEntries.some((field) => !field.configured)
          ? ({
              state: 'incomplete',
              missingFieldKeys: unique([
                ...missingFieldKeys,
                ...fieldStatusEntries.filter((field) => !field.configured).map((field) => field.key),
              ]),
            } as const)
          : ({ state: 'ready' } as const)
    return [
      {
        id: toProviderInstallationPublicId(profile.id),
        providerDefinitionId: profile.providerDefinitionId,
        connectionKind: profile.connectionKind ?? 'custom',
        vendorGroupId: definition.definition.vendorGroupId,
        ...(actualScope ? { serviceScope: actualScope.id } : {}),
        displayName: profile.name,
        enabled: profile.enabled,
        mediaKinds:
          profile.connectionKind === 'custom'
            ? mediaKinds.filter((kind) => kind === 'text' || kind === 'image')
            : mediaKinds,
        modelCount: catalog.mediaModelConfigs.filter((model) => connectionIds.has(model.providerConnectionId)).length,
        fieldStatuses: fieldStatusEntries,
        configurationStatus,
      },
    ]
  })
}

export const requiredInstallationFieldsForSlot = (
  manifest: ProviderCapabilityManifestPublicDto,
  providerDefinitionId: string,
  slotId: string,
): Readonly<{
  endpointFieldKeys: readonly string[]
  credentialFieldKeys: readonly string[]
}> => {
  const definition = manifest.providerDefinitions.find((candidate) => candidate.id === providerDefinitionId)
  const slot = definition?.connectionSlots.find((candidate) => candidate.slotId === slotId)
  if (!slot) throw new Error('Provider installation slot is invalid.')
  const endpointSchema = manifest.endpointSchemas.find((schema) => schema.id === slot.endpointSchemaId)
  const credentialSchema = manifest.credentialSchemas.find((schema) => schema.id === slot.credentialSchemaId)
  if (!endpointSchema || !credentialSchema) throw new Error('Provider installation schema is invalid.')
  return {
    endpointFieldKeys: requiredFieldKeys(endpointSchema.fields),
    credentialFieldKeys: requiredFieldKeys(credentialSchema.fields),
  }
}
