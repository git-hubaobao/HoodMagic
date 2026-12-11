import { sanitizeStsRequestHeaders } from '@hoodmagic/storage'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'

import type { CredentialStore } from './credentialStore'

export const OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID = 'object-storage:configuration-credentials'
export const LEGACY_OBJECT_STORAGE_STS_HEADERS_CREDENTIAL_ID = 'object-storage:sts-request-headers'

export type ObjectStorageCredentialStore = Pick<CredentialStore, 'delete' | 'get' | 'set'>

export type SecuredObjectStorageConfig = Readonly<{
  persisted: ObjectStorageConfig
  runtime: ObjectStorageConfig
  migratedPlaintext: boolean
  rollback(): Promise<void>
}>

export type ObjectStorageCredentialMutation = Readonly<{
  persisted: ObjectStorageConfig
  rollback(): Promise<void>
}>

type ObjectStorageCredentialDocument = Readonly<{
  version: 1
  accessKeyId?: string
  accessKeySecret?: string
  secretId?: string
  secretKey?: string
  securityToken?: string
  stsToken?: string
  stsRequestHeaders?: string
}>

type CredentialField = Exclude<keyof ObjectStorageCredentialDocument, 'version'>

const credentialFields = [
  'accessKeyId',
  'accessKeySecret',
  'secretId',
  'secretKey',
  'securityToken',
  'stsToken',
  'stsRequestHeaders',
] as const satisfies readonly CredentialField[]

const credentialFieldSet = new Set<string>(credentialFields)
const maxCredentialValueLength = 262_144

const assertCredentialValue = (field: CredentialField, value: unknown): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length === 0 || value.length > maxCredentialValueLength) {
    throw new Error('object_storage_credential_document_invalid')
  }
  if (field === 'stsRequestHeaders' && sanitizeStsRequestHeaders(value) !== value) {
    throw new Error('object_storage_sts_headers_invalid')
  }
  return value
}

const readCredentialDocument = (value: string): ObjectStorageCredentialDocument => {
  let parsed: unknown
  try {
    parsed = JSON.parse(value) as unknown
  } catch {
    throw new Error('object_storage_credential_document_invalid')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('object_storage_credential_document_invalid')
  }
  const record = parsed as Record<string, unknown>
  if (record.version !== 1 || Object.keys(record).some((key) => key !== 'version' && !credentialFieldSet.has(key))) {
    throw new Error('object_storage_credential_document_invalid')
  }

  const document: {
    version: 1
    accessKeyId?: string
    accessKeySecret?: string
    secretId?: string
    secretKey?: string
    securityToken?: string
    stsToken?: string
    stsRequestHeaders?: string
  } = { version: 1 }
  for (const field of credentialFields) {
    const credentialValue = assertCredentialValue(field, record[field])
    if (credentialValue !== undefined) document[field] = credentialValue
  }
  if (JSON.stringify(document) !== value) {
    throw new Error('object_storage_credential_document_invalid')
  }
  return document
}

const credentialDocumentFromConfig = (config: ObjectStorageConfig): ObjectStorageCredentialDocument => {
  const document: {
    version: 1
    accessKeyId?: string
    accessKeySecret?: string
    secretId?: string
    secretKey?: string
    securityToken?: string
    stsToken?: string
    stsRequestHeaders?: string
  } = { version: 1 }
  for (const field of credentialFields) {
    if (config[field] === undefined || config[field] === '') continue
    const credentialValue = assertCredentialValue(field, config[field])
    if (credentialValue !== undefined) document[field] = credentialValue
  }
  return document
}

const mergeCredentialDocuments = (
  secured: ObjectStorageCredentialDocument,
  persisted: ObjectStorageCredentialDocument,
): ObjectStorageCredentialDocument => {
  const merged: {
    version: 1
    accessKeyId?: string
    accessKeySecret?: string
    secretId?: string
    secretKey?: string
    securityToken?: string
    stsToken?: string
    stsRequestHeaders?: string
  } = { version: 1 }
  for (const field of credentialFields) {
    const value = persisted[field] ?? secured[field]
    if (value !== undefined) merged[field] = value
  }
  return merged
}

const withoutCredentials = (config: ObjectStorageConfig): ObjectStorageConfig => {
  const {
    accessKeyId: _accessKeyId,
    accessKeySecret: _accessKeySecret,
    secretId: _secretId,
    secretKey: _secretKey,
    securityToken: _securityToken,
    stsToken: _stsToken,
    ...safeConfig
  } = config
  return { ...safeConfig, stsRequestHeaders: '' }
}

const withCredentials = (
  config: ObjectStorageConfig,
  document: ObjectStorageCredentialDocument,
): ObjectStorageConfig => {
  const runtime = withoutCredentials(config)
  for (const field of credentialFields) {
    const value = document[field]
    if (value !== undefined) runtime[field] = value
  }
  return runtime
}

const containsPersistedCredentials = (config: ObjectStorageConfig): boolean =>
  credentialFields.some((field) => config[field] !== undefined && config[field] !== '')

export const hasPersistedObjectStorageCredentials = containsPersistedCredentials

type StoredCredentialState = Readonly<{
  document: ObjectStorageCredentialDocument
  serializedCurrent?: string
}>

export class ObjectStorageCredentialVault {
  constructor(
    private readonly credentialStore: ObjectStorageCredentialStore,
    private readonly connectionId?: string,
  ) {}

  private get credentialId(): string {
    return this.connectionId && this.connectionId !== 'legacy-oss'
      ? 'object-storage:connection:' + this.connectionId
      : OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID
  }

  async securePersistedConfig(config: ObjectStorageConfig): Promise<SecuredObjectStorageConfig> {
    const stored = await this.readStoredCredentials()
    const persistedCredentials = credentialDocumentFromConfig(config)
    const migratedPlaintext = containsPersistedCredentials(config)
    const runtimeCredentials = mergeCredentialDocuments(stored.document, persistedCredentials)
    const serializedNext = JSON.stringify(runtimeCredentials)
    const changedEncryptedValue = migratedPlaintext && serializedNext !== stored.serializedCurrent

    if (changedEncryptedValue) {
      await this.credentialStore.set(this.credentialId, serializedNext)
    }

    return {
      persisted: withoutCredentials(config),
      runtime: withCredentials(config, runtimeCredentials),
      migratedPlaintext,
      rollback: changedEncryptedValue ? this.createRollback(stored.serializedCurrent) : async () => undefined,
    }
  }

  async prepareMutation(
    previousRuntimeConfig: ObjectStorageConfig,
    nextRuntimeConfig: ObjectStorageConfig,
  ): Promise<ObjectStorageCredentialMutation> {
    const stored = await this.readStoredCredentials()
    const previousCredentials = credentialDocumentFromConfig(previousRuntimeConfig)
    if (JSON.stringify(previousCredentials) !== JSON.stringify(stored.document)) {
      throw new Error('object_storage_credential_state_changed')
    }

    const nextCredentials = credentialDocumentFromConfig(nextRuntimeConfig)
    const serializedNext = JSON.stringify(nextCredentials)
    const changedEncryptedValue = serializedNext !== JSON.stringify(previousCredentials)
    if (changedEncryptedValue) {
      await this.credentialStore.set(this.credentialId, serializedNext)
    }

    return {
      persisted: withoutCredentials(nextRuntimeConfig),
      rollback: changedEncryptedValue ? this.createRollback(stored.serializedCurrent) : async () => undefined,
    }
  }

  private async readStoredCredentials(): Promise<StoredCredentialState> {
    const serializedCurrent = await this.credentialStore.get(this.credentialId)
    if (serializedCurrent !== undefined) {
      return {
        document: readCredentialDocument(serializedCurrent),
        serializedCurrent,
      }
    }

    if (this.connectionId && this.connectionId !== 'legacy-oss') return { document: { version: 1 } }
    const legacyHeaders = await this.credentialStore.get(LEGACY_OBJECT_STORAGE_STS_HEADERS_CREDENTIAL_ID)
    if (legacyHeaders === undefined) {
      return { document: { version: 1 } }
    }
    if (sanitizeStsRequestHeaders(legacyHeaders) !== legacyHeaders) {
      throw new Error('object_storage_sts_headers_invalid')
    }
    return {
      document: {
        version: 1,
        stsRequestHeaders: legacyHeaders,
      },
    }
  }

  private createRollback(previousSerializedValue: string | undefined): () => Promise<void> {
    return previousSerializedValue === undefined
      ? () => this.credentialStore.delete(this.credentialId)
      : () => this.credentialStore.set(this.credentialId, previousSerializedValue)
  }
}
