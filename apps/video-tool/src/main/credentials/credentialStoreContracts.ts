export type SafeStorageLike = {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

export type CredentialFieldStorageClass = 'encrypted' | 'public'

export type CredentialBindingFieldSchema = Readonly<{
  key: string
  storageClass: CredentialFieldStorageClass
  required: boolean
  minLength?: number
  maxLength: number
}>

export type CredentialBindingSchema = Readonly<{
  id: string
  version: number
  fields: readonly CredentialBindingFieldSchema[]
}>

export type CredentialBindingValues = Readonly<Record<string, string | undefined>>

export type CredentialBindingStatus = Readonly<{
  schemaId: string
  fields: readonly Readonly<{ fieldKey: string; configured: boolean }>[]
  complete: boolean
  usable: boolean
  reason?: 'encryption_unavailable'
}>

export type CredentialStatus = {
  credentialId: string
  configured: boolean
  usable: boolean
  maskedValue?: '••••••••'
  reason?: 'encryption_unavailable'
}

export type CredentialStoreErrorCode =
  | 'encryption_unavailable'
  | 'invalid_credential_document'
  | 'invalid_credential_ciphertext'
  | 'credential_encrypt_failed'
  | 'credential_decrypt_failed'
  | 'credential_persist_failed'
  | 'invalid_credential_id'
  | 'invalid_credential_value'
  | 'invalid_credential_binding'
  | 'invalid_credential_schema'
  | 'invalid_credential_field'
  | 'credential_schema_mismatch'

export class CredentialStoreError extends Error {
  constructor(readonly code: CredentialStoreErrorCode) {
    super(code)
    this.name = 'CredentialStoreError'
  }
}

export type CredentialStoreOptions = {
  filePath: string
  safeStorage: SafeStorageLike
  now?: () => string
  fileSystem?: Partial<{
    readFile(path: string): Promise<string>
    mkdir(path: string): Promise<void>
    writeJson(path: string, value: unknown): Promise<void>
  }>
}
