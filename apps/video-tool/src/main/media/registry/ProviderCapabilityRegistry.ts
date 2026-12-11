import {
  type ProviderGenerationAdapterRegistration,
  ProviderGenerationAdapterRegistry,
} from '../runtime/ProviderGenerationAdapterRegistry'
import { ProviderProtocolAvailabilityMatrix } from '../runtime/ProviderProtocolAvailabilityMatrix'
import type {
  ProviderCapabilityManifestPublicDto,
  ProviderCapabilityRegistryInput,
} from './ProviderCapabilityRegistry.types'
import {
  AdapterDefinitionRegistry,
  CredentialSchemaRegistry,
  EndpointSchemaRegistry,
  ModelCapabilitySchemaRegistry,
  ModelPresetRegistry,
  ProviderDefinitionRegistry,
} from './RegistryDefinitionRegistries'
import { validateRegistryIntegrity } from './RegistryIntegrityValidation'
import { createPublicManifest } from './RegistryManifest'

export {
  AdapterDefinitionRegistry,
  CredentialSchemaRegistry,
  EndpointSchemaRegistry,
  ModelCapabilitySchemaRegistry,
  ModelPresetRegistry,
  ProviderDefinitionRegistry,
} from './RegistryDefinitionRegistries'
export { ProviderCapabilityRegistryError } from './RegistryValidation'

/**
 * Main-owned immutable composition of validated provider capability metadata
 * plus Main-composed runtime adapter instances. Static capability definitions
 * cannot make a model executable without a matching runtime registration.
 */
export class ProviderCapabilityRegistry {
  readonly providerDefinitions: ProviderDefinitionRegistry
  readonly adapters: AdapterDefinitionRegistry
  readonly credentialSchemas: CredentialSchemaRegistry
  readonly endpointSchemas: EndpointSchemaRegistry
  readonly modelCapabilitySchemas: ModelCapabilitySchemaRegistry
  readonly modelPresets: ModelPresetRegistry
  readonly runtimeAdapters: ProviderGenerationAdapterRegistry
  readonly protocolAvailability: ProviderProtocolAvailabilityMatrix
  readonly #manifest: ProviderCapabilityManifestPublicDto

  constructor(input: ProviderCapabilityRegistryInput) {
    this.providerDefinitions = new ProviderDefinitionRegistry(input.providerDefinitions)
    this.credentialSchemas = new CredentialSchemaRegistry(input.credentialSchemas)
    this.endpointSchemas = new EndpointSchemaRegistry(input.endpointSchemas)
    this.modelCapabilitySchemas = new ModelCapabilitySchemaRegistry(input.modelCapabilitySchemas)
    this.adapters = new AdapterDefinitionRegistry(input.adapterDefinitions)
    this.modelPresets = new ModelPresetRegistry(input.modelPresets)
    validateRegistryIntegrity(
      this.providerDefinitions,
      this.adapters,
      this.credentialSchemas,
      this.endpointSchemas,
      this.modelCapabilitySchemas,
      this.modelPresets,
    )
    this.runtimeAdapters =
      input.runtimeAdapterRegistry ?? new ProviderGenerationAdapterRegistry(input.runtimeAdapterRegistrations)
    this.protocolAvailability = new ProviderProtocolAvailabilityMatrix(this.adapters.list(), this.runtimeAdapters)
    this.#manifest = createPublicManifest(
      this.providerDefinitions.list(),
      this.adapters.list(),
      this.credentialSchemas.list(),
      this.endpointSchemas.list(),
      this.modelCapabilitySchemas.list(),
      this.modelPresets.list(),
    )
    Object.freeze(this)
  }

  hasExecutor(adapterId: string, contractVersion: 1): boolean {
    return this.runtimeAdapters.isRuntimeActive(adapterId, contractVersion)
  }

  runtimeRegistration(adapterId: string, contractVersion: 1): ProviderGenerationAdapterRegistration | undefined {
    return this.runtimeAdapters.getActive(adapterId, contractVersion)
  }

  toPublicManifest(): ProviderCapabilityManifestPublicDto {
    return this.#manifest
  }
}

export const createProviderCapabilityRegistry = (input: ProviderCapabilityRegistryInput): ProviderCapabilityRegistry =>
  new ProviderCapabilityRegistry(input)
