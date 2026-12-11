import { migrateProviderConfigurationV4ToV5, type VideoToolData } from '@hoodmagic/storage'

import type { CredentialBindingSchema, CredentialBindingValues, CredentialStore } from '../credentials/credentialStore'
import type { ProviderCapabilityRegistry } from './registry/ProviderCapabilityRegistry'
import type { CredentialSchema } from './registry/ProviderCapabilityRegistry.types'

export type ProviderConfigurationV5CredentialMigration = Readonly<{
  prepare(data: VideoToolData): Promise<Readonly<{ rollback(): Promise<void> }>>
}>

type CredentialMigrationStore = Pick<CredentialStore, 'get' | 'bindingStatus' | 'replaceBinding' | 'deleteBinding'>

const toBindingSchema = (schema: CredentialSchema): CredentialBindingSchema => ({
  id: schema.id,
  version: schema.version,
  fields: schema.fields.map((field) => ({
    key: field.key,
    storageClass: field.storageClass,
    required: field.required,
    ...(field.minLength === undefined ? {} : { minLength: field.minLength }),
    maxLength: field.maxLength,
  })),
})

const apiKeyValues = (schema: CredentialSchema, apiKey: string): CredentialBindingValues => {
  if (
    schema.fields.length !== 1 ||
    schema.fields[0]?.key !== 'apiKey' ||
    schema.fields[0].required !== true ||
    schema.fields[0].storageClass !== 'encrypted'
  ) {
    throw new Error(`V4 credential migration cannot fan out unsupported schema ${schema.id}.`)
  }
  return { apiKey }
}

const credentialFanOutByTargetBinding = (data: VideoToolData) =>
  new Map(
    migrateProviderConfigurationV4ToV5({
      version: 4,
      settings: data.settings,
      mediaProviderProfiles: data.mediaProviderProfiles,
    }).mainOnly.migrationPlan.credentialFanOut.map((operation) => [operation.targetCredentialBindingId, operation]),
  )

const deleteCreatedBindings = async (
  credentialStore: CredentialMigrationStore,
  created: readonly Readonly<{ bindingId: string; schema: CredentialBindingSchema }>[],
): Promise<void> => {
  const results = await Promise.allSettled(
    created.map((entry) => credentialStore.deleteBinding(entry.bindingId, entry.schema)),
  )
  const failures = results
    .flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
    .filter((reason): reason is unknown => reason !== undefined)
  if (failures.length > 0) {
    throw new AggregateError(failures, 'V5 provider credential fan-out rollback failed.')
  }
}

/**
 * Copies a V4 profile's encrypted single API key into every V5 connection
 * before the V5 catalog is written. It is intentionally used only when the
 * persisted document has not yet published providerConfigurationV5.
 */
export const createProviderConfigurationV5CredentialMigration = (
  credentialStore: CredentialMigrationStore,
  registry: ProviderCapabilityRegistry,
): ProviderConfigurationV5CredentialMigration => ({
  async prepare(data) {
    const created: Array<Readonly<{ bindingId: string; schema: CredentialBindingSchema }>> = []
    try {
      const fanOutByTargetBinding = credentialFanOutByTargetBinding(data)
      for (const connection of data.providerConfigurationV5?.providerConnections ?? []) {
        const operation = fanOutByTargetBinding.get(connection.credentialBindingId)
        if (!operation) {
          throw new Error(`V5 connection ${connection.id} is missing its V4 credential fan-out operation.`)
        }
        const legacyProfile = data.mediaProviderProfiles.find(
          (profile) =>
            profile.id === operation.sourceV4ProfileId && profile.credentialId === operation.sourceCredentialId,
        )
        if (!legacyProfile) {
          throw new Error(`V5 connection ${connection.id} has no matching V4 credential source.`)
        }

        const schema = registry.credentialSchemas.get(connection.credentialSchemaId)
        if (!schema)
          throw new Error(`V5 connection references an unknown credential schema ${connection.credentialSchemaId}.`)
        const bindingSchema = toBindingSchema(schema)
        const current = await credentialStore.bindingStatus(connection.credentialBindingId, bindingSchema)
        if (current.complete) continue

        const apiKey = await credentialStore.get(operation.sourceCredentialId)
        if (apiKey === undefined) continue
        await credentialStore.replaceBinding(
          connection.credentialBindingId,
          bindingSchema,
          apiKeyValues(schema, apiKey),
        )
        created.push({ bindingId: connection.credentialBindingId, schema: bindingSchema })
      }
    } catch (error) {
      try {
        await deleteCreatedBindings(credentialStore, created)
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'V5 provider credential fan-out and rollback both failed.')
      }
      throw error
    }

    return {
      rollback: async () => deleteCreatedBindings(credentialStore, created),
    }
  },
})
