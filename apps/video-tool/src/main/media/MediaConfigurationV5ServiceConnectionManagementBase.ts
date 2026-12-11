import { MediaConfigurationV5ServiceEvaluationBase } from './MediaConfigurationV5ServiceEvaluationBase'
import type {
  ExecuteProviderConnectionTestV5Input,
  ProviderConfigurationV5ProviderConnectionPublicDto,
  ProviderConnectionTestResultPublicDto,
} from './mediaConfigurationV5Contracts'
import { assertExactKeys, clone, fail, toCredentialBindingSchema, validateId } from './mediaConfigurationV5Contracts'

/**
 * Operations used by the installation facade to retain its user-selected
 * connection identity or compensate a partially-created installation.
 */
export abstract class MediaConfigurationV5ServiceConnectionManagementBase extends MediaConfigurationV5ServiceEvaluationBase {
  /**
   * Replaces a connection endpoint without changing its connection or model
   * identities. The installation facade uses this for a user-requested Base
   * URL/region update after validating the same Main-owned endpoint schema.
   */
  async updateProviderConnectionEndpoint(
    providerProfileId: string,
    providerConnectionId: string,
    endpointConfig: Readonly<Record<string, unknown>>,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5ProviderConnectionPublicDto> {
    return this.withProviderConfigurationAdmission(async () => {
      this.assertRegistryFingerprint(registryFingerprint)
      const profileId = validateId(providerProfileId, 'provider_profile_not_found')
      const connectionId = validateId(providerConnectionId, 'provider_connection_not_found')
      const current = await this.readCatalog()
      this.requireProfile(current, profileId)
      const existingConnection = this.requireConnection(current, connectionId)
      this.requireConnectionProfile(existingConnection, profileId)
      const endpointSchema = this.requireEndpointSchema(existingConnection.endpointSchemaId)
      const normalizedEndpointConfig = this.validateEndpointConfig(endpointSchema, endpointConfig)
      await this.assertProviderConfigurationMutationAllowed({
        providerConnectionIds: [existingConnection.id],
      })
      const catalog = await this.transactCatalog(async (next) => {
        this.requireProfile(next, profileId)
        const connection = this.requireConnection(next, connectionId)
        this.requireConnectionProfile(connection, profileId)
        if (connection.endpointSchemaId !== endpointSchema.id) return fail('provider_connection_contract_mismatch')
        return this.reconcileDefaults({
          ...next,
          providerConnections: next.providerConnections.map((candidate) =>
            candidate.id === connectionId ? { ...candidate, endpointConfig: normalizedEndpointConfig } : candidate,
          ),
        })
      })
      return this.requirePublicConnection(await this.projectRuntimeCatalog(catalog), connectionId)
    })
  }

  /**
   * This is intentionally narrower than a normal removal operation. It only
   * compensates a fresh installation that has not created models, runs, or
   * history-bearing state. User removal is handled by the installation removal service.
   */
  async removeProviderProfileForFailedInstallation(
    providerProfileId: string,
    registryFingerprint?: string,
  ): Promise<void> {
    return this.withProviderConfigurationAdmission(async () => {
      this.assertRegistryFingerprint(registryFingerprint)
      const profileId = validateId(providerProfileId, 'provider_profile_not_found')
      const current = await this.readCatalog()
      const profile = this.requireProfile(current, profileId)
      const connections = current.providerConnections.filter(
        (connection) => connection.providerProfileId === profile.id,
      )
      const connectionIds = new Set(connections.map((connection) => connection.id))
      if (current.mediaModelConfigs.some((model) => connectionIds.has(model.providerConnectionId))) {
        return fail('provider_connection_contract_mismatch')
      }
      await this.assertProviderConfigurationMutationAllowed({
        providerProfileIds: [profile.id],
        providerConnectionIds: [...connectionIds],
      })
      const credentialSchemas = connections.map((connection) => ({
        bindingId: connection.credentialBindingId,
        schema: this.requireCredentialSchema(connection.credentialSchemaId),
      }))
      await this.transactCatalog(async (next) => {
        this.requireProfile(next, profileId)
        const nextConnections = next.providerConnections.filter(
          (connection) => connection.providerProfileId === profileId,
        )
        const nextConnectionIds = new Set(nextConnections.map((connection) => connection.id))
        if (next.mediaModelConfigs.some((model) => nextConnectionIds.has(model.providerConnectionId))) {
          return fail('provider_connection_contract_mismatch')
        }
        return this.reconcileDefaults({
          ...next,
          providerProfiles: next.providerProfiles.filter((candidate) => candidate.id !== profileId),
          providerConnections: next.providerConnections.filter(
            (candidate) => candidate.providerProfileId !== profileId,
          ),
        })
      })
      await Promise.all(
        credentialSchemas.map(({ bindingId, schema }) => this.deleteBindingBestEffort(bindingId, schema)),
      )
    })
  }

  /**
   * Executes only a Registry-declared non-billable probe. Billable adapters
   * deliberately stop at a confirmation requirement; this service does not
   * synthesize a provider request or a confirmation token.
   */
  async executeProviderConnectionTest(
    input: ExecuteProviderConnectionTestV5Input,
  ): Promise<ProviderConnectionTestResultPublicDto> {
    const raw = assertExactKeys(
      input,
      ['providerProfileId', 'providerConnectionId', 'adapterId', 'contractVersion', 'registryFingerprint'],
      ['providerProfileId', 'providerConnectionId', 'adapterId', 'contractVersion'],
      'invalid_provider_catalog',
    )
    this.assertRegistryFingerprint(raw.registryFingerprint)
    const profileId = validateId(raw.providerProfileId, 'provider_profile_not_found')
    const connectionId = validateId(raw.providerConnectionId, 'provider_connection_not_found')
    const adapterId = validateId(raw.adapterId, 'provider_connection_contract_mismatch')
    if (raw.contractVersion !== 1) return fail('provider_connection_contract_mismatch')
    const adapter = this.registry.adapters.get(adapterId, raw.contractVersion)
    if (!adapter) {
      return fail('provider_connection_contract_mismatch')
    }

    const catalog = await this.readCatalog()
    const profile = this.requireProfile(catalog, profileId)
    const connection = this.requireConnection(catalog, connectionId)
    this.requireConnectionProfile(connection, profile.id)
    const definition = this.requireProviderDefinition(profile)
    const slot = this.requireSlot(definition, connection.slotId)
    this.assertConnectionMatchesAdapter(profile, connection, slot, adapter)
    const identity = {
      adapterId: adapter.adapterId,
      contractVersion: adapter.contractVersion,
      mediaKind: adapter.mediaKind,
    }
    if (adapter.connectionTestSupport.mode === 'unsupported') {
      return { state: 'unsupported', ...identity, reasonCode: adapter.connectionTestSupport.reasonCode }
    }
    if (adapter.connectionTestSupport.mode === 'billable_confirmation') {
      return {
        state: 'confirmation_required',
        ...identity,
        confirmationCopyKey: adapter.connectionTestSupport.confirmationCopyKey,
      }
    }

    const evaluation = await this.evaluateConnection(profile, connection)
    if (evaluation.configurationStatus.state === 'invalid') {
      return { state: 'unavailable', ...identity, reasonCode: 'configuration_invalid' }
    }
    if (evaluation.configurationStatus.state === 'incomplete') {
      return { state: 'unavailable', ...identity, reasonCode: 'configuration_incomplete' }
    }
    const executor = this.connectionTestExecutors.get(
      this.connectionTestExecutorKey(adapter.adapterId, adapter.contractVersion),
    )
    if (!executor) return { state: 'unavailable', ...identity, reasonCode: 'connection_test_executor_missing' }
    const credentialSchema = this.requireCredentialSchema(connection.credentialSchemaId)
    let credentials: Readonly<Record<string, string>> | undefined
    try {
      credentials = await this.credentialStore.getBinding(
        connection.credentialBindingId,
        toCredentialBindingSchema(credentialSchema),
      )
    } catch {
      return { state: 'unavailable', ...identity, reasonCode: 'configuration_invalid' }
    }
    if (!credentials) return { state: 'unavailable', ...identity, reasonCode: 'configuration_incomplete' }
    try {
      const result = await executor.execute({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        ...identity,
        endpointSchemaId: connection.endpointSchemaId,
        endpointConfig: clone(connection.endpointConfig),
        credentials: clone(credentials),
      })
      if (result.succeeded) return { state: 'succeeded', ...identity }
      return {
        state: 'failed',
        ...identity,
        reasonCode: this.validateConnectionTestReasonCode(result.reasonCode),
      }
    } catch {
      return { state: 'failed', ...identity, reasonCode: 'connection_test_failed' }
    }
  }
}
