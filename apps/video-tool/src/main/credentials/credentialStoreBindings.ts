import {
  CredentialStoreError,
  type CredentialBindingFieldSchema,
  type CredentialBindingSchema,
  type CredentialBindingStatus,
  type CredentialBindingValues,
  type CredentialStoreErrorCode,
  type SafeStorageLike,
} from './credentialStoreContracts'
import {
  createRecord,
  isCanonicalBase64,
  isRecord,
  isSafeCredentialFieldKey,
  isSafeCredentialId,
  MAX_CREDENTIAL_ENVELOPE_BYTES,
  MAX_CREDENTIAL_FIELD_VALUE_BYTES,
  MAX_FIELDS_PER_BINDING,
  MAX_SCHEMA_VERSION,
  MAX_UPDATED_AT_LENGTH,
  type CredentialEnvelope,
} from './credentialStoreDocument'

type InvalidCredentialValueCode = Extract<
  CredentialStoreErrorCode,
  'invalid_credential_field' | 'invalid_credential_value'
>

export const assertCredentialId = (value: string): string => {
  if (typeof value !== 'string') throw new CredentialStoreError('invalid_credential_id')
  const id = value.trim()
  if (id !== value || !isSafeCredentialId(id)) throw new CredentialStoreError('invalid_credential_id')
  return id
}

export const assertCredentialBindingId = (value: string): string => {
  if (typeof value !== 'string') throw new CredentialStoreError('invalid_credential_binding')
  const id = value.trim()
  if (id !== value || !isSafeCredentialId(id)) throw new CredentialStoreError('invalid_credential_binding')
  return id
}

export const assertCredentialBindingSchema = (value: CredentialBindingSchema): CredentialBindingSchema => {
  if (!isRecord(value) || typeof value.id !== 'string' || !isSafeCredentialId(value.id)) {
    throw new CredentialStoreError('invalid_credential_schema')
  }
  if (!Number.isSafeInteger(value.version) || value.version < 1 || value.version > MAX_SCHEMA_VERSION) {
    throw new CredentialStoreError('invalid_credential_schema')
  }
  if (!Array.isArray(value.fields) || value.fields.length === 0 || value.fields.length > MAX_FIELDS_PER_BINDING) {
    throw new CredentialStoreError('invalid_credential_schema')
  }

  const seenFieldKeys = new Set<string>()
  const fields: CredentialBindingFieldSchema[] = []
  for (const rawField of value.fields) {
    if (!isRecord(rawField) || typeof rawField.key !== 'string' || !isSafeCredentialFieldKey(rawField.key)) {
      throw new CredentialStoreError('invalid_credential_schema')
    }
    const maxLength = rawField.maxLength
    const minLength = rawField.minLength
    if (seenFieldKeys.has(rawField.key)) throw new CredentialStoreError('invalid_credential_schema')
    if (rawField.storageClass !== 'encrypted' && rawField.storageClass !== 'public') {
      throw new CredentialStoreError('invalid_credential_schema')
    }
    if (typeof rawField.required !== 'boolean') throw new CredentialStoreError('invalid_credential_schema')
    if (
      typeof maxLength !== 'number' ||
      !Number.isSafeInteger(maxLength) ||
      maxLength < 1 ||
      maxLength > MAX_CREDENTIAL_FIELD_VALUE_BYTES
    ) {
      throw new CredentialStoreError('invalid_credential_schema')
    }
    if (
      minLength !== undefined &&
      (typeof minLength !== 'number' || !Number.isSafeInteger(minLength) || minLength < 0 || minLength > maxLength)
    ) {
      throw new CredentialStoreError('invalid_credential_schema')
    }

    seenFieldKeys.add(rawField.key)
    fields.push({
      key: rawField.key,
      storageClass: rawField.storageClass,
      required: rawField.required,
      ...(minLength === undefined ? {} : { minLength }),
      maxLength,
    })
  }

  return { id: value.id, version: value.version, fields }
}

export const isEncryptionAvailable = (safeStorage: SafeStorageLike): boolean => {
  try {
    return safeStorage.isEncryptionAvailable() === true
  } catch {
    return false
  }
}

export const assertEncryptionAvailable = (safeStorage: SafeStorageLike): void => {
  if (!isEncryptionAvailable(safeStorage)) throw new CredentialStoreError('encryption_unavailable')
}

const assertCredentialBindingValues = (
  schema: CredentialBindingSchema,
  values: CredentialBindingValues,
  invalidValueCode: InvalidCredentialValueCode,
): Record<string, string> => {
  if (!isRecord(values)) throw new CredentialStoreError(invalidValueCode)
  const knownFieldKeys = new Set(schema.fields.map((field) => field.key))
  const valueKeys = Object.keys(values)
  if (valueKeys.length > schema.fields.length || valueKeys.some((key) => !knownFieldKeys.has(key))) {
    throw new CredentialStoreError(invalidValueCode)
  }

  const configuredValues = createRecord<string>()
  for (const field of schema.fields) {
    const value = values[field.key]
    if (value === undefined) {
      if (field.required) throw new CredentialStoreError(invalidValueCode)
      continue
    }
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length < (field.minLength ?? 0) ||
      value.length > field.maxLength ||
      Buffer.byteLength(value, 'utf8') > MAX_CREDENTIAL_FIELD_VALUE_BYTES
    ) {
      throw new CredentialStoreError(invalidValueCode)
    }
    configuredValues[field.key] = value
  }
  return configuredValues
}

export const createCredentialEnvelope = (
  safeStorage: SafeStorageLike,
  schema: CredentialBindingSchema,
  values: CredentialBindingValues,
  updatedAt: string,
  invalidValueCode: InvalidCredentialValueCode,
): CredentialEnvelope => {
  const configuredValues = assertCredentialBindingValues(schema, values, invalidValueCode)
  assertEncryptionAvailable(safeStorage)

  const fields = createRecord<CredentialEnvelope['fields'][string]>()
  try {
    for (const field of schema.fields) {
      const value = configuredValues[field.key]
      if (value === undefined) continue
      const encrypted = safeStorage.encryptString(value)
      if (!Buffer.isBuffer(encrypted)) throw new Error('invalid encryption result')
      const ciphertextBase64 = encrypted.toString('base64')
      if (!isCanonicalBase64(ciphertextBase64)) throw new Error('invalid encryption result')
      fields[field.key] = { storageClass: field.storageClass, ciphertextBase64 }
    }
  } catch {
    throw new CredentialStoreError('credential_encrypt_failed')
  }

  const envelope: CredentialEnvelope = {
    version: 1,
    schemaId: schema.id,
    schemaVersion: schema.version,
    fields,
    updatedAt,
  }
  if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') > MAX_CREDENTIAL_ENVELOPE_BYTES) {
    throw new CredentialStoreError(invalidValueCode)
  }
  return envelope
}

export const assertEnvelopeMatchesSchema = (envelope: CredentialEnvelope, schema: CredentialBindingSchema): void => {
  if (envelope.schemaId !== schema.id || envelope.schemaVersion !== schema.version) {
    throw new CredentialStoreError('credential_schema_mismatch')
  }
  const schemaByFieldKey = new Map(schema.fields.map((field) => [field.key, field]))
  for (const [fieldKey, encryptedField] of Object.entries(envelope.fields)) {
    const schemaField = schemaByFieldKey.get(fieldKey)
    if (!schemaField || encryptedField.storageClass !== schemaField.storageClass) {
      throw new CredentialStoreError('credential_schema_mismatch')
    }
  }
  for (const field of schema.fields) {
    if (field.required && !Object.hasOwn(envelope.fields, field.key)) {
      throw new CredentialStoreError('credential_schema_mismatch')
    }
  }
}

export const decryptCredentialBinding = (
  safeStorage: SafeStorageLike,
  envelope: CredentialEnvelope,
  schema: CredentialBindingSchema,
): Record<string, string> => {
  assertEnvelopeMatchesSchema(envelope, schema)
  assertEncryptionAvailable(safeStorage)

  const values = createRecord<string>()
  try {
    for (const field of schema.fields) {
      const encryptedField = envelope.fields[field.key]
      if (!encryptedField) continue
      const value = safeStorage.decryptString(Buffer.from(encryptedField.ciphertextBase64, 'base64'))
      if (typeof value !== 'string') throw new Error('invalid decryption result')
      values[field.key] = value
    }
  } catch {
    throw new CredentialStoreError('credential_decrypt_failed')
  }

  try {
    return assertCredentialBindingValues(schema, values, 'invalid_credential_field')
  } catch {
    throw new CredentialStoreError('invalid_credential_document')
  }
}

export const matchesCredentialSchema = (envelope: CredentialEnvelope, schema: CredentialBindingSchema): boolean => {
  try {
    assertEnvelopeMatchesSchema(envelope, schema)
    return true
  } catch {
    return false
  }
}

export const createCredentialBindingStatus = (
  safeStorage: SafeStorageLike,
  schema: CredentialBindingSchema,
  envelope: CredentialEnvelope | undefined,
): CredentialBindingStatus => {
  const fields = schema.fields.map((field) => ({
    fieldKey: field.key,
    configured: envelope !== undefined && Object.hasOwn(envelope.fields, field.key),
  }))
  const complete = schema.fields.every(
    (field) => !field.required || (envelope !== undefined && Object.hasOwn(envelope.fields, field.key)),
  )
  const usable = complete && isEncryptionAvailable(safeStorage)
  return {
    schemaId: schema.id,
    fields,
    complete,
    usable,
    ...(complete && !usable ? { reason: 'encryption_unavailable' as const } : {}),
  }
}

export const assertUpdatedAt = (now: () => string): string => {
  try {
    const updatedAt = now()
    if (typeof updatedAt !== 'string' || updatedAt.length > MAX_UPDATED_AT_LENGTH) {
      throw new Error('invalid clock value')
    }
    return updatedAt
  } catch {
    throw new CredentialStoreError('credential_persist_failed')
  }
}
