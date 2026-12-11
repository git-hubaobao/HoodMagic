import { MediaConfigurationV5ServiceConnectionManagementBase } from './MediaConfigurationV5ServiceConnectionManagementBase'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  MediaKind,
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from './mediaConfigurationV5Contracts'
import { clone, fail, toCredentialBindingSchema, validateId } from './mediaConfigurationV5Contracts'

/**
 * Main-only runtime-binding resolution. Its result intentionally remains
 * outside all public catalog and IPC projections.
 */
export abstract class MediaConfigurationV5ServiceRuntimeBindingBase extends MediaConfigurationV5ServiceConnectionManagementBase {
  private readonly runtimeInspections = new Map<string, Promise<{
    catalog: ProviderConfigurationV5RuntimeCatalogPublicDto
    bindings: ReadonlyMap<string, MainOnlyResolvedProviderRuntimeBinding>
  }>>()
  /** Main-only, read-only inspection of one catalog snapshot. Listing models
   * must not resolve each candidate through another complete catalog read and
   * projection. Credentials are read once per connection, remain in Main, and
   * are never retained after inspection completion or used for execution admission. */
  async inspectRuntimeBindings(expectedMediaKind: MediaKind): Promise<{
    catalog: ProviderConfigurationV5RuntimeCatalogPublicDto
    bindings: ReadonlyMap<string, MainOnlyResolvedProviderRuntimeBinding>
  }> {
    const source = await this.readCatalog({ persistUpgrades: false })
    // Only unfinished inspections of the exact same persisted configuration
    // share work. A changed binding ID/model/connection gets a different key;
    // there is no settled cache and execution resolution never uses this map.
    const key = JSON.stringify([expectedMediaKind, source])
    const current = this.runtimeInspections.get(key)
    if (current) return current
    const pending = this.inspectRuntimeBindingsSnapshot(source, expectedMediaKind).finally(() => {
      if (this.runtimeInspections.get(key) === pending) this.runtimeInspections.delete(key)
    })
    this.runtimeInspections.set(key, pending)
    return pending
  }

  private async inspectRuntimeBindingsSnapshot(
    source: Awaited<ReturnType<MediaConfigurationV5ServiceRuntimeBindingBase['readCatalog']>>,
    expectedMediaKind: MediaKind,
  ) {
    const catalog = await this.projectRuntimeCatalog(source)
    const ready = new Set(catalog.mediaModelConfigs.filter(model =>
      model.mediaKind === expectedMediaKind && model.runtimeReadiness.state === 'ready',
    ).map(model => model.id))
    const credentials = new Map<string, Promise<Readonly<Record<string, string>> | undefined>>()
    const bindings = new Map<string, MainOnlyResolvedProviderRuntimeBinding>()
    await Promise.all(source.mediaModelConfigs.filter(model => ready.has(model.id)).map(async model => {
      const connection = this.requireConnection(source, model.providerConnectionId)
      let pending = credentials.get(connection.id)
      if (!pending) {
        const schema = this.requireCredentialSchema(connection.credentialSchemaId)
        pending = this.credentialStore.getBinding(connection.credentialBindingId, toCredentialBindingSchema(schema)).catch(() => undefined)
        credentials.set(connection.id, pending)
      }
      const values = await pending
      if (!values) return
      try { bindings.set(model.id, this.toMainOnlyRuntimeBinding(source, model, values)) } catch { /* Unavailable candidates remain listed without a binding. */ }
    }))
    return { catalog, bindings }
  }

  async resolveRuntimeBinding(
    modelConfigId: string,
    expectedMediaKind?: MediaKind,
  ): Promise<MainOnlyResolvedProviderRuntimeBinding> {
    const id = validateId(modelConfigId, 'media_model_not_found')
    const catalog = await this.readCatalog()
    const model = catalog.mediaModelConfigs.find((candidate) => candidate.id === id)
    if (!model) {
      if (catalog.retiredModelBindings.some((binding) => binding.modelConfigId === id)) {
        return fail('model_protocol_retired')
      }
      return fail('media_model_not_found')
    }
    if (expectedMediaKind !== undefined && model.mediaKind !== expectedMediaKind)
      return fail('media_model_kind_mismatch')
    const evaluation = await this.evaluateModel(catalog, model)
    if (evaluation.runtimeReadiness.state !== 'ready') return fail(
      evaluation.buildStatus.state === 'retired' ? 'model_protocol_retired' : 'model_runtime_unavailable',
    )
    const connection = this.requireConnection(catalog, model.providerConnectionId)
    const credentialSchema = this.requireCredentialSchema(connection.credentialSchemaId)
    let credentials: Readonly<Record<string, string>> | undefined
    try {
      credentials = await this.credentialStore.getBinding(
        connection.credentialBindingId,
        toCredentialBindingSchema(credentialSchema),
      )
    } catch {
      return fail('model_runtime_unavailable')
    }
    if (!credentials) return fail('model_runtime_unavailable')
    try {
      return this.toMainOnlyRuntimeBinding(catalog, model, credentials)
    } catch {
      return fail('model_runtime_unavailable')
    }
  }

  /**
   * Produces a Main-only transport for a reviewed connection before a model
   * config exists. Model discovery uses this same adapter/slot/schema check
   * as runtime resolution, but never exposes the endpoint or headers through
   * a public catalog or IPC response.
   */
  async resolveProviderConnectionTransport(
    providerProfileId: string,
    providerConnectionId: string,
    adapterId: string,
  ): Promise<Readonly<{ endpoint: string; headers: Readonly<Record<string, string>> }>> {
    const profileId = validateId(providerProfileId, 'provider_profile_not_found')
    const connectionId = validateId(providerConnectionId, 'provider_connection_not_found')
    const normalizedAdapterId = validateId(adapterId, 'provider_connection_contract_mismatch')
    const catalog = await this.readCatalog()
    const profile = this.requireProfile(catalog, profileId)
    const connection = this.requireConnection(catalog, connectionId)
    this.requireConnectionProfile(connection, profile.id)
    const definition = this.requireProviderDefinition(profile)
    const slot = this.requireSlot(definition, connection.slotId)
    const adapter = this.registry.adapters.get(normalizedAdapterId, 1)
    if (!adapter || !this.registry.hasExecutor(adapter.adapterId, adapter.contractVersion)) {
      return fail('provider_connection_contract_mismatch')
    }
    this.assertConnectionMatchesAdapter(profile, connection, slot, adapter)
    const evaluation = await this.evaluateConnection(profile, connection)
    if (evaluation.configurationStatus.state !== 'complete') return fail('model_runtime_unavailable')
    const credentialSchema = this.requireCredentialSchema(connection.credentialSchemaId)
    let credentials: Readonly<Record<string, string>> | undefined
    try {
      credentials = await this.credentialStore.getBinding(
        connection.credentialBindingId,
        toCredentialBindingSchema(credentialSchema),
      )
    } catch {
      return fail('model_runtime_unavailable')
    }
    if (!credentials) return fail('model_runtime_unavailable')
    const transport = this.transportBindingResolver.resolve({
      adapterId: adapter.adapterId,
      contractVersion: adapter.contractVersion,
      endpointSchemaId: connection.endpointSchemaId,
      endpointConfig: clone(connection.endpointConfig),
      credentialSchemaId: connection.credentialSchemaId,
      credentials: clone(credentials),
    })
    return { endpoint: transport.endpoint, headers: transport.headers }
  }

  private toMainOnlyRuntimeBinding(
    catalog: Awaited<ReturnType<MediaConfigurationV5ServiceRuntimeBindingBase['readCatalog']>>,
    model: ProviderConfigurationV5MediaModelConfig,
    credentials: Readonly<Record<string, string>>,
  ): MainOnlyResolvedProviderRuntimeBinding {
    const connection = this.requireConnection(catalog, model.providerConnectionId)
    const profile = this.requireProfile(catalog, connection.providerProfileId)
    const endpointConfig = clone(connection.endpointConfig)
    const resolvedCredentials = clone(credentials)
    return {
      modelConfigId: model.id,
      providerDefinitionId: profile.providerDefinitionId,
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: model.adapterId,
      contractVersion: model.contractVersion,
      mediaKind: model.mediaKind,
      upstreamModel: model.upstreamModel,
      endpointSchemaId: connection.endpointSchemaId,
      endpointConfig,
      credentialBindingId: connection.credentialBindingId,
      credentials: resolvedCredentials,
      transport: this.transportBindingResolver.resolve({
        adapterId: model.adapterId,
        contractVersion: model.contractVersion,
        endpointSchemaId: connection.endpointSchemaId,
        endpointConfig,
        credentialSchemaId: connection.credentialSchemaId,
        credentials: resolvedCredentials,
      }),
      capabilitySchemaId: model.capabilitySchemaId,
      capabilityValues: clone(model.capabilityValues),
    }
  }
}
