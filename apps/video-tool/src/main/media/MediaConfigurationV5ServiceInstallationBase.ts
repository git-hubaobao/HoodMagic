import { MAX_PROFILE_COUNT } from '@hoodmagic/storage'
import { audioServiceMigrationId } from './providerAudioServiceScopeMigration'
import {
  isOfficialProviderUrl,
  providerInstallationConnectionScopeAcceptsUrl,
} from './installations/ProviderInstallationConnectionScopes'
import { MediaConfigurationV5ServiceRuntimeBindingBase } from './MediaConfigurationV5ServiceRuntimeBindingBase'
import type {
  CredentialBindingValues,
  EndpointConfig,
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderProfile,
  ProviderConfigurationV5ProviderProfilePublicDto,
} from './mediaConfigurationV5Contracts'
import {
  assertExactKeys,
  fail,
  MAX_LABEL_LENGTH,
  toCredentialBindingSchema,
  validateDisplayString,
  validateId,
} from './mediaConfigurationV5Contracts'

/**
 * Main-only installation transaction input. It deliberately contains internal
 * profile and connection identities and must not cross an IPC boundary.
 */
export type ApplyProviderInstallationPlanV5Input = Readonly<{
  connectionKind?: 'official' | 'custom'
  providerProfileId?: string
  providerDefinitionId: string
  displayName?: string
  autoNameBase?: string
  enabled?: boolean
  registryFingerprint: string
  connections: readonly Readonly<{
    slotId: string
    endpointConfig?: Readonly<Record<string, unknown>>
    credentialValues?: CredentialBindingValues
  }>[]
}>

type PlannedProviderInstallationConnection = Readonly<{
  slotId: string
  existingConnection?: ProviderConfigurationV5ProviderConnection
  connectionId: string
  endpointSchemaId: string
  endpointConfig: EndpointConfig
  credentialSchemaId: string
  credentialBindingId: string
  credentialValues?: CredentialBindingValues
}>

const sameProfileSnapshot = (
  current: ProviderConfigurationV5ProviderProfile,
  baseline: ProviderConfigurationV5ProviderProfile,
): boolean =>
  current.id === baseline.id &&
  current.providerDefinitionId === baseline.providerDefinitionId &&
  current.connectionKind === baseline.connectionKind &&
  current.name === baseline.name &&
  current.enabled === baseline.enabled

const sameConnectionSnapshot = (
  current: ProviderConfigurationV5ProviderConnection,
  baseline: ProviderConfigurationV5ProviderConnection,
): boolean =>
  current.id === baseline.id &&
  current.providerProfileId === baseline.providerProfileId &&
  current.slotId === baseline.slotId &&
  current.endpointSchemaId === baseline.endpointSchemaId &&
  JSON.stringify(current.endpointConfig) === JSON.stringify(baseline.endpointConfig) &&
  current.credentialSchemaId === baseline.credentialSchemaId &&
  current.credentialBindingId === baseline.credentialBindingId &&
  current.enabled === baseline.enabled

const allocateProviderInstallationName = (
  catalog: ProviderConfigurationV5Catalog,
  providerDefinitionId: string,
  base: string,
): string => {
  const names = new Set(
    catalog.providerProfiles
      .filter((profile) => profile.providerDefinitionId === providerDefinitionId)
      .map((profile) => profile.name),
  )
  for (let index = 1; index <= 10_000; index += 1) {
    const candidate = `${base} ${index}`
    if (!names.has(candidate)) return candidate
  }
  return fail('invalid_provider_catalog')
}

export abstract class MediaConfigurationV5ServiceInstallationBase extends MediaConfigurationV5ServiceRuntimeBindingBase {
  /** Main-only explicit service addition. Existing slots, including disabled ones, are never revived. */
  async addMiniMaxInstallationService(input: {
    providerProfileId: string
    registryFingerprint: string
    mediaKind: 'video' | 'audio'
    apiKey?: string
  }): Promise<void> {
    this.assertRegistryFingerprint(input.registryFingerprint)
    const catalog = await this.readCatalog()
    const profile = this.requireProfile(catalog, input.providerProfileId)
    if (profile.providerDefinitionId !== 'minimax' || profile.connectionKind !== 'official')
      return fail('provider_connection_contract_mismatch')
    const slotId = input.mediaKind === 'video' ? 'video-generation' : 'audio-generation'
    const connections = catalog.providerConnections.filter((item) => item.providerProfileId === profile.id)
    if (connections.some((item) => item.slotId === slotId) || catalog.providerConnections.some(item =>
      item.providerProfileId === audioServiceMigrationId('profile', `${profile.id}:${slotId}`) && item.slotId === slotId)) return
    const source =
      connections.find((item) => item.enabled && item.slotId === 'text-generation') ??
      connections.find((item) => item.enabled)
    if (!source) return fail('provider_connection_contract_mismatch')
    const baseUrl = source.endpointConfig.baseUrl
    if (
      typeof baseUrl !== 'string' ||
      !providerInstallationConnectionScopeAcceptsUrl(
        'minimax',
        input.mediaKind === 'video' ? 'minimax.video' : 'minimax.speech',
        baseUrl,
      ) ||
      !isOfficialProviderUrl('minimax', baseUrl)
    )
      return fail('endpoint_schema_invalid')
    const credentials =
      input.apiKey === undefined
        ? await this.credentialStore.getBinding(
            source.credentialBindingId,
            toCredentialBindingSchema(this.requireCredentialSchema(source.credentialSchemaId)),
          )
        : { apiKey: input.apiKey }
    if (!credentials?.apiKey) return fail('credential_operation_failed')
    try {
      await this.applyProviderInstallationPlan({
        providerProfileId: profile.id,
        providerDefinitionId: profile.providerDefinitionId,
        registryFingerprint: input.registryFingerprint,
        connections: [{ slotId, endpointConfig: { baseUrl }, credentialValues: { apiKey: credentials.apiKey } }],
      })
    } catch (error) {
      // Concurrent repeats converge on the already published service; the losing
      // transaction has already reclaimed its uncommitted credential binding.
      if (error instanceof Error && error.message === 'provider_configuration_conflict') {
        const latest = await this.readCatalog()
        if (latest.providerConnections.some((item) => item.providerProfileId === profile.id && item.slotId === slotId))
          return
      }
      throw error
    }
  }

  /**
   * Publishes one installation's profile and all affected connection pointers
   * in a single catalog transaction. New credential bindings are prepared
   * before publication and removed when publication cannot complete. Existing
   * bindings are intentionally retained after rotation: an in-flight Main run
   * may still resolve the binding captured before the catalog pointer changes.
   */
  async applyProviderInstallationPlan(
    input: ApplyProviderInstallationPlanV5Input,
  ): Promise<ProviderConfigurationV5ProviderProfilePublicDto> {
    return this.withProviderConfigurationAdmission(async () => {
    const raw = assertExactKeys(
      input,
      [
        'connectionKind',
        'providerProfileId',
        'providerDefinitionId',
        'displayName',
        'autoNameBase',
        'enabled',
        'registryFingerprint',
        'connections',
      ],
      ['providerDefinitionId', 'registryFingerprint', 'connections'],
      'invalid_provider_catalog',
    )
    if (raw.connectionKind !== undefined && raw.connectionKind !== 'official' && raw.connectionKind !== 'custom')
      return fail('invalid_provider_catalog')
    const connectionKind = raw.connectionKind as 'official' | 'custom' | undefined
    this.assertRegistryFingerprint(raw.registryFingerprint)
    const providerDefinitionId = validateId(raw.providerDefinitionId, 'provider_definition_not_found')
    const definition = this.registry.providerDefinitions.get(providerDefinitionId)
    if (!definition) return fail('provider_definition_not_found')
    const providerProfileId =
      raw.providerProfileId === undefined ? undefined : validateId(raw.providerProfileId, 'provider_profile_not_found')
    const displayName =
      raw.displayName === undefined
        ? undefined
        : validateDisplayString(raw.displayName, MAX_LABEL_LENGTH, 'invalid_provider_catalog')
    const autoNameBase =
      raw.autoNameBase === undefined
        ? undefined
        : validateDisplayString(raw.autoNameBase, MAX_LABEL_LENGTH - 8, 'invalid_provider_catalog')
    if (displayName !== undefined && autoNameBase !== undefined) return fail('invalid_provider_catalog')
    const enabled =
      raw.enabled === undefined ? undefined : this.validateBoolean(raw.enabled, 'invalid_provider_catalog')
    if (!Array.isArray(raw.connections) || raw.connections.length > definition.connectionSlots.length) {
      return fail('invalid_provider_catalog')
    }

    const connectionInputs = raw.connections.map((value) => {
      const connection = assertExactKeys(
        value,
        ['slotId', 'endpointConfig', 'credentialValues'],
        ['slotId'],
        'invalid_provider_catalog',
      )
      return {
        slotId: validateId(connection.slotId, 'provider_connection_contract_mismatch'),
        ...(connection.endpointConfig === undefined ? {} : { endpointConfig: connection.endpointConfig }),
        ...(connection.credentialValues === undefined ? {} : { credentialValues: connection.credentialValues }),
      }
    })
    if (new Set(connectionInputs.map((connection) => connection.slotId)).size !== connectionInputs.length) {
      return fail('invalid_provider_catalog')
    }

    const current = await this.readCatalog()
    const existingProfile =
      providerProfileId === undefined ? undefined : this.requireProfile(current, providerProfileId)
    if (existingProfile && existingProfile.providerDefinitionId !== definition.id) {
      return fail('provider_connection_contract_mismatch')
    }
    if (!existingProfile && displayName === undefined && autoNameBase === undefined) {
      return fail('invalid_provider_catalog')
    }
    if (existingProfile && autoNameBase !== undefined) return fail('invalid_provider_catalog')
    // Known-full catalogs reject new installations before preparing secret
    // bindings. The atomic parser still rechecks capacity at publication if
    // another writer changes the catalog after this read.
    if (!existingProfile && current.providerProfiles.length >= MAX_PROFILE_COUNT)
      return fail('provider_profile_capacity_exceeded')

    const profileId = existingProfile?.id ?? this.nextId('invalid_provider_catalog')
    const reservedIds = new Set<string>()
    const reserveIdentity = (id: string): void => {
      if (reservedIds.has(id)) fail('media_model_identity_conflict')
      this.assertUnusedIdentity(current, id)
      reservedIds.add(id)
    }
    if (!existingProfile) reserveIdentity(profileId)

    const connectionsBySlot = new Map<string, ProviderConfigurationV5ProviderConnection>()
    for (const connection of current.providerConnections) {
      if (connection.providerProfileId !== profileId) continue
      if (connectionsBySlot.has(connection.slotId)) return fail('provider_connection_contract_mismatch')
      connectionsBySlot.set(connection.slotId, connection)
    }

    const plannedConnections: readonly PlannedProviderInstallationConnection[] = connectionInputs.map((input) => {
      const slot = this.requireSlot(definition, input.slotId)
      const existingConnection = connectionsBySlot.get(slot.slotId)
      const endpointSchema = this.requireEndpointSchema(slot.endpointSchemaId)
      const credentialSchema = this.requireCredentialSchema(slot.credentialSchemaId)
      if (
        existingConnection &&
        (existingConnection.endpointSchemaId !== endpointSchema.id ||
          existingConnection.credentialSchemaId !== credentialSchema.id)
      ) {
        return fail('provider_connection_contract_mismatch')
      }
      const endpointConfig =
        input.endpointConfig === undefined
          ? (existingConnection?.endpointConfig ?? this.validateEndpointConfig(endpointSchema, {}))
          : this.validateEndpointConfig(endpointSchema, { ...existingConnection?.endpointConfig, ...input.endpointConfig })
      const credentialValues =
        input.credentialValues === undefined
          ? undefined
          : this.validateCredentialValues(credentialSchema, input.credentialValues)
      const connectionId = existingConnection?.id ?? this.nextId('invalid_provider_catalog')
      if (!existingConnection) reserveIdentity(connectionId)
      const credentialBindingId =
        credentialValues === undefined && existingConnection
          ? existingConnection.credentialBindingId
          : this.nextId('invalid_provider_catalog')
      if (credentialValues !== undefined || !existingConnection) reserveIdentity(credentialBindingId)
      return {
        slotId: slot.slotId,
        ...(existingConnection === undefined ? {} : { existingConnection }),
        connectionId,
        endpointSchemaId: endpointSchema.id,
        endpointConfig,
        credentialSchemaId: credentialSchema.id,
        credentialBindingId,
        ...(credentialValues === undefined ? {} : { credentialValues }),
      }
    })

    // An explicit clear publishes a fresh, unconfigured binding identity. The
    // credential vault deliberately refuses incomplete required-field envelopes;
    // do not write an empty envelope or delete the original before publication.
    const preparedBindings = plannedConnections.filter(
      (
        connection,
      ): connection is PlannedProviderInstallationConnection & { credentialValues: CredentialBindingValues } =>
        connection.credentialValues !== undefined && Object.keys(connection.credentialValues).length > 0,
    )
    const existingConnectionIds = plannedConnections.flatMap((connection) =>
      connection.existingConnection === undefined ? [] : [connection.existingConnection.id],
    )
    const disablesExistingProfile = existingProfile?.enabled && enabled === false
    if (disablesExistingProfile || existingConnectionIds.length > 0) {
      await this.assertProviderConfigurationMutationAllowed({
        ...(disablesExistingProfile ? { providerProfileIds: [profileId] } : {}),
        providerConnectionIds: disablesExistingProfile
          ? [...connectionsBySlot.values()].map((connection) => connection.id)
          : existingConnectionIds,
      })
    }
    try {
      for (const connection of preparedBindings) {
        const schema = this.requireCredentialSchema(connection.credentialSchemaId)
        await this.replaceBindingBeforeCatalogPublish(
          connection.credentialBindingId,
          schema,
          connection.credentialValues,
        )
      }
    } catch (error) {
      await Promise.all(
        preparedBindings.map(async (connection) => {
          const schema = this.requireCredentialSchema(connection.credentialSchemaId)
          await this.deleteBindingBestEffort(connection.credentialBindingId, schema)
        }),
      )
      throw error
    }

    let published = false
    try {
      const catalog = await this.transactCatalog(async (next) => {
        const profile =
          existingProfile === undefined
            ? {
                ...(connectionKind === undefined ? {} : { connectionKind }),
                id: profileId,
                providerDefinitionId: definition.id,
                name:
                  displayName ??
                  allocateProviderInstallationName(next, definition.id, autoNameBase ?? definition.labelKey),
                enabled: enabled ?? true,
              }
            : (() => {
                const currentProfile = this.requireProfile(next, existingProfile.id)
                if (!sameProfileSnapshot(currentProfile, existingProfile)) {
                  return fail('provider_configuration_conflict')
                }
                return {
                  ...currentProfile,
                  ...(connectionKind === undefined ? {} : { connectionKind }),
                  ...(displayName === undefined ? {} : { name: displayName }),
                  ...(enabled === undefined ? {} : { enabled }),
                }
              })()
        if (existingProfile === undefined) this.assertUnusedIdentity(next, profile.id)

        for (const planned of plannedConnections) {
          if (planned.existingConnection === undefined) continue
          const currentConnection = this.requireConnection(next, planned.existingConnection.id)
          if (!sameConnectionSnapshot(currentConnection, planned.existingConnection)) {
            return fail('provider_configuration_conflict')
          }
        }

        const connectionUpdates = new Map<string, ProviderConfigurationV5ProviderConnection>()
        const newConnections: ProviderConfigurationV5ProviderConnection[] = []
        for (const planned of plannedConnections) {
          if (planned.existingConnection === undefined) {
            if (
              next.providerConnections.some(
                (item) => item.providerProfileId === profile.id && item.slotId === planned.slotId,
              )
            )
              return fail('provider_configuration_conflict')
            this.assertUnusedIdentity(next, planned.connectionId)
            this.assertUnusedIdentity(next, planned.credentialBindingId)
            newConnections.push({
              id: planned.connectionId,
              providerProfileId: profile.id,
              slotId: planned.slotId,
              endpointSchemaId: planned.endpointSchemaId,
              endpointConfig: planned.endpointConfig,
              credentialSchemaId: planned.credentialSchemaId,
              credentialBindingId: planned.credentialBindingId,
              enabled: true,
            })
            continue
          }
          connectionUpdates.set(planned.existingConnection.id, {
            ...planned.existingConnection,
            endpointConfig: planned.endpointConfig,
            credentialBindingId: planned.credentialBindingId,
          })
        }

        return this.reconcileDefaults({
          ...next,
          providerProfiles:
            existingProfile === undefined
              ? [...next.providerProfiles, profile]
              : next.providerProfiles.map((candidate) => (candidate.id === profile.id ? profile : candidate)),
          providerConnections: [
            ...next.providerConnections.map((connection) => connectionUpdates.get(connection.id) ?? connection),
            ...newConnections,
          ],
        })
      })
      published = true
      const profile = (await this.projectRuntimeCatalog(catalog)).providerProfiles.find(
        (candidate) => candidate.id === profileId,
      )
      if (!profile) return fail('media_configuration_storage_failed')
      return profile
    } catch (error) {
      if (!published) {
        await Promise.all(
          preparedBindings.map(async (connection) => {
            const schema = this.requireCredentialSchema(connection.credentialSchemaId)
            await this.deleteBindingBestEffort(connection.credentialBindingId, schema)
          }),
        )
      }
      throw error
    }
      })
  }
}
