import {
  type CredentialBindingSchema,
  type CredentialFieldStorageClass,
  CredentialStoreError,
} from './credentialStoreContracts'

export type CredentialFieldEnvelope = {
  storageClass: CredentialFieldStorageClass
  ciphertextBase64: string
}

export type CredentialEnvelope = {
  version: 1
  schemaId: string
  schemaVersion: number
  fields: Record<string, CredentialFieldEnvelope>
  updatedAt: string
}

export type CredentialDocument = { version: 2; bindings: Record<string, CredentialEnvelope> }

type LegacyCredentialEntry = { ciphertextBase64: string; updatedAt: string }
type LegacyCredentialDocument = { version: 1; entries: Record<string, LegacyCredentialEntry> }

export const MAX_BINDINGS_PER_DOCUMENT = 1_024
export const MAX_FIELDS_PER_BINDING = 16
export const MAX_CREDENTIAL_FIELD_VALUE_BYTES = 16 * 1_024
export const MAX_CREDENTIAL_DOCUMENT_BYTES = 1_024 * 1_024
export const MAX_CREDENTIAL_ENVELOPE_BYTES = 64 * 1_024
export const MAX_CIPHERTEXT_BASE64_LENGTH = 64 * 1_024
export const MAX_SCHEMA_VERSION = 65_535
export const MAX_UPDATED_AT_LENGTH = 128

export const COMPATIBILITY_SCHEMA: CredentialBindingSchema = {
  id: 'credential.compatibility.single-secret.v1',
  version: 1,
  fields: [
    {
      key: 'secret',
      storageClass: 'encrypted',
      required: true,
      minLength: 1,
      maxLength: MAX_CREDENTIAL_FIELD_VALUE_BYTES,
    },
  ],
}

const credentialIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const credentialFieldKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
const forbiddenCredentialIds = new Set(['__proto__', 'constructor', 'prototype', 'toString'])

export const createRecord = <T>(): Record<string, T> => Object.create(null) as Record<string, T>

export const emptyDocument = (): CredentialDocument => ({ version: 2, bindings: createRecord<CredentialEnvelope>() })

export const isSafeCredentialId = (value: string): boolean =>
  credentialIdPattern.test(value) && !forbiddenCredentialIds.has(value)

export const isSafeCredentialFieldKey = (value: string): boolean =>
  credentialFieldKeyPattern.test(value) && !forbiddenCredentialIds.has(value)

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key))

export const isCanonicalBase64 = (value: unknown): value is string => {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > MAX_CIPHERTEXT_BASE64_LENGTH ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    return false
  }
  try {
    return Buffer.from(value, 'base64').toString('base64') === value
  } catch {
    return false
  }
}

const parseUpdatedAt = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > MAX_UPDATED_AT_LENGTH) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  return value
}

const parseLegacyEntry = (value: unknown): LegacyCredentialEntry => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['ciphertextBase64', 'updatedAt'])) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  if (!isCanonicalBase64(value.ciphertextBase64)) {
    throw new CredentialStoreError('invalid_credential_ciphertext')
  }
  return { ciphertextBase64: value.ciphertextBase64, updatedAt: parseUpdatedAt(value.updatedAt) }
}

const parseFieldEnvelope = (value: unknown): CredentialFieldEnvelope => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['storageClass', 'ciphertextBase64'])) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  if (value.storageClass !== 'encrypted' && value.storageClass !== 'public') {
    throw new CredentialStoreError('invalid_credential_document')
  }
  if (!isCanonicalBase64(value.ciphertextBase64)) {
    throw new CredentialStoreError('invalid_credential_ciphertext')
  }
  return { storageClass: value.storageClass, ciphertextBase64: value.ciphertextBase64 }
}

const parseEnvelope = (value: unknown): CredentialEnvelope => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'schemaId', 'schemaVersion', 'fields', 'updatedAt'])) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  const schemaVersion = value.schemaVersion
  if (
    value.version !== 1 ||
    typeof value.schemaId !== 'string' ||
    !isSafeCredentialId(value.schemaId) ||
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1 ||
    schemaVersion > MAX_SCHEMA_VERSION ||
    !isRecord(value.fields)
  ) {
    throw new CredentialStoreError('invalid_credential_document')
  }

  const entries = Object.entries(value.fields)
  if (entries.length > MAX_FIELDS_PER_BINDING) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  const fields = createRecord<CredentialFieldEnvelope>()
  for (const [fieldKey, rawField] of entries) {
    if (!isSafeCredentialFieldKey(fieldKey)) {
      throw new CredentialStoreError('invalid_credential_document')
    }
    fields[fieldKey] = parseFieldEnvelope(rawField)
  }
  return {
    version: 1,
    schemaId: value.schemaId,
    schemaVersion,
    fields,
    updatedAt: parseUpdatedAt(value.updatedAt),
  }
}

const migrateLegacyDocumentInMemory = (document: LegacyCredentialDocument): CredentialDocument => {
  const bindings = createRecord<CredentialEnvelope>()
  for (const [credentialId, entry] of Object.entries(document.entries)) {
    bindings[credentialId] = {
      version: 1,
      schemaId: COMPATIBILITY_SCHEMA.id,
      schemaVersion: COMPATIBILITY_SCHEMA.version,
      fields: {
        secret: {
          storageClass: 'encrypted',
          ciphertextBase64: entry.ciphertextBase64,
        },
      },
      updatedAt: entry.updatedAt,
    }
  }
  return { version: 2, bindings }
}

export const parseCredentialDocument = (value: unknown): CredentialDocument => {
  if (!isRecord(value)) {
    throw new CredentialStoreError('invalid_credential_document')
  }

  if (value.version === 1) {
    if (!hasOnlyKeys(value, ['version', 'entries']) || !isRecord(value.entries)) {
      throw new CredentialStoreError('invalid_credential_document')
    }
    const rawEntries = Object.entries(value.entries)
    if (rawEntries.length > MAX_BINDINGS_PER_DOCUMENT) {
      throw new CredentialStoreError('invalid_credential_document')
    }
    const entries = createRecord<LegacyCredentialEntry>()
    for (const [credentialId, rawEntry] of rawEntries) {
      if (!isSafeCredentialId(credentialId)) {
        throw new CredentialStoreError('invalid_credential_document')
      }
      entries[credentialId] = parseLegacyEntry(rawEntry)
    }
    return migrateLegacyDocumentInMemory({ version: 1, entries })
  }

  if (value.version !== 2 || !hasOnlyKeys(value, ['version', 'bindings']) || !isRecord(value.bindings)) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  const rawBindings = Object.entries(value.bindings)
  if (rawBindings.length > MAX_BINDINGS_PER_DOCUMENT) {
    throw new CredentialStoreError('invalid_credential_document')
  }
  const bindings = createRecord<CredentialEnvelope>()
  for (const [bindingId, rawBinding] of rawBindings) {
    if (!isSafeCredentialId(bindingId)) {
      throw new CredentialStoreError('invalid_credential_document')
    }
    bindings[bindingId] = parseEnvelope(rawBinding)
  }
  return { version: 2, bindings }
}

export const copyBindings = (bindings: Record<string, CredentialEnvelope>): Record<string, CredentialEnvelope> => {
  const copy = createRecord<CredentialEnvelope>()
  Object.assign(copy, bindings)
  return copy
}
