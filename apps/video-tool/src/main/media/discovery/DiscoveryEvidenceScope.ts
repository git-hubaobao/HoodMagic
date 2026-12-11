import { createHash } from 'node:crypto'
import type { ProviderConfigurationV5ProviderConnection } from '../mediaConfigurationV5Contracts'

const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  return JSON.stringify(value)
}
/** Main-only scope; directory evidence cannot cross URL, account or service connections. */
export const discoveryConnectionEvidenceScope = (
  providerInstallationId: string,
  connection: ProviderConfigurationV5ProviderConnection,
): string =>
  createHash('sha256')
    .update(
      stableJson({
        providerInstallationId,
        id: connection.id,
        providerProfileId: connection.providerProfileId,
        slotId: connection.slotId,
        endpointSchemaId: connection.endpointSchemaId,
        endpointConfig: connection.endpointConfig,
        credentialSchemaId: connection.credentialSchemaId,
        credentialBindingId: connection.credentialBindingId,
      }),
    )
    .digest('hex')
