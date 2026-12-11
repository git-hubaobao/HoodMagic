import { createHash } from 'node:crypto'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'

/** Private, one-way exact account/service identity. Never expose the key or its digest in renderer DTOs. */
export const audioBindingFingerprint = (binding: MainOnlyResolvedProviderRuntimeBinding): string =>
  createHash('sha256').update(JSON.stringify({
    providerConnectionId: binding.providerConnectionId,
    endpointSchemaId: binding.endpointSchemaId,
    endpointConfig: Object.entries(binding.endpointConfig).sort(([a], [b]) => a.localeCompare(b)),
    credentialBindingId: binding.credentialBindingId,
    credentials: Object.entries(binding.credentials).sort(([a], [b]) => a.localeCompare(b)),
  })).digest('hex')
