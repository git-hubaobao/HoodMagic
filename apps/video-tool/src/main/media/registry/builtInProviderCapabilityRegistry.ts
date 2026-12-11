import { createProviderCapabilityRegistry } from './ProviderCapabilityRegistry'
import type { ProviderCapabilityRegistryInput } from './ProviderCapabilityRegistry.types'
import { builtInAdapterDefinitions, builtInProviderDefinitions } from './builtInProviderDefinitions'
import { builtInModelPresets } from './builtInProviderPresets'
import {
  builtInCredentialSchemas,
  builtInEndpointSchemas,
  builtInModelCapabilitySchemas,
} from './builtInProviderSchemas'
import { createBuiltInProviderGenerationAdapterRegistrations } from '../runtime/builtInProviderGenerationAdapters'
import {
  ProviderGenerationAdapterRegistry,
  type ProviderGenerationAdapterRegistration,
} from '../runtime/ProviderGenerationAdapterRegistry'

/**
 * Static capability metadata is paired with concrete Main runtime adapter
 * registrations before a safe manifest can expose a ready model.
 */
export const createBuiltInProviderCapabilityRegistryInput = (
  runtimeAdapterRegistrations: readonly ProviderGenerationAdapterRegistration[] = createBuiltInProviderGenerationAdapterRegistrations(),
): ProviderCapabilityRegistryInput => ({
  providerDefinitions: builtInProviderDefinitions(),
  adapterDefinitions: builtInAdapterDefinitions(),
  credentialSchemas: builtInCredentialSchemas(),
  endpointSchemas: builtInEndpointSchemas(),
  modelCapabilitySchemas: builtInModelCapabilitySchemas(),
  modelPresets: builtInModelPresets(),
  runtimeAdapterRegistrations,
  executorRegistrations: [],
})

export const createBuiltInProviderCapabilityRegistry = (
  runtimeAdapterRegistrations?: readonly ProviderGenerationAdapterRegistration[],
) => {
  const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(
    runtimeAdapterRegistrations ?? createBuiltInProviderGenerationAdapterRegistrations(),
  )
  runtimeAdapterRegistry.activateAllForTest()
  return createProviderCapabilityRegistry({
    ...createBuiltInProviderCapabilityRegistryInput(runtimeAdapterRegistry.list()),
    runtimeAdapterRegistry,
  })
}
