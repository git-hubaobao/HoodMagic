import { mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import {
  assertCredentialBindingId,
  assertCredentialBindingSchema,
  assertCredentialId,
  assertEnvelopeMatchesSchema,
  assertUpdatedAt,
  createCredentialBindingStatus,
  createCredentialEnvelope,
  decryptCredentialBinding,
  isEncryptionAvailable,
  matchesCredentialSchema,
} from './credentialStoreBindings'
import {
  COMPATIBILITY_SCHEMA,
  copyBindings,
  emptyDocument,
  MAX_CREDENTIAL_DOCUMENT_BYTES,
  parseCredentialDocument,
  type CredentialDocument,
  type CredentialEnvelope,
} from './credentialStoreDocument'

export {
  CredentialStoreError,
  type CredentialBindingFieldSchema,
  type CredentialBindingSchema,
  type CredentialBindingStatus,
  type CredentialBindingValues,
  type CredentialFieldStorageClass,
  type CredentialStatus,
  type CredentialStoreErrorCode,
  type CredentialStoreOptions,
  type SafeStorageLike,
} from './credentialStoreContracts'

import {
  CredentialStoreError,
  type CredentialBindingSchema,
  type CredentialBindingStatus,
  type CredentialBindingValues,
  type CredentialStatus,
  type CredentialStoreOptions,
  type SafeStorageLike,
} from './credentialStoreContracts'

export class CredentialStore {
  private readonly filePath: string
  private readonly safeStorage: SafeStorageLike
  private readonly now: () => string
  private readonly fileSystem: {
    readFile(path: string): Promise<string>
    mkdir(path: string): Promise<void>
    writeJson(path: string, value: unknown): Promise<void>
  }

  constructor(options: CredentialStoreOptions) {
    this.filePath = resolve(options.filePath)
    this.safeStorage = options.safeStorage
    this.now = options.now ?? (() => new Date().toISOString())
    this.fileSystem = {
      readFile: options.fileSystem?.readFile ?? ((path) => readFile(path, 'utf8')),
      mkdir:
        options.fileSystem?.mkdir ??
        (async (path) => {
          await mkdir(path, { recursive: true })
        }),
      writeJson: options.fileSystem?.writeJson ?? atomicWriteJson,
    }
  }

  async get(credentialId: string): Promise<string | undefined> {
    const id = assertCredentialId(credentialId)
    return serializeJsonPathOperation(this.filePath, async () => {
      const envelope = (await this.readDocument()).bindings[id]
      if (!envelope) return undefined
      return decryptCredentialBinding(this.safeStorage, envelope, COMPATIBILITY_SCHEMA).secret
    })
  }

  async set(credentialId: string, value: string): Promise<void> {
    const id = assertCredentialId(credentialId)
    const envelope = this.createEnvelope(COMPATIBILITY_SCHEMA, { secret: value }, 'invalid_credential_value')
    await serializeJsonPathOperation(this.filePath, async () => {
      const document = await this.readDocument()
      const bindings = copyBindings(document.bindings)
      bindings[id] = envelope
      await this.writeDocument({ version: 2, bindings })
    })
  }

  async delete(credentialId: string): Promise<void> {
    const id = assertCredentialId(credentialId)
    await serializeJsonPathOperation(this.filePath, async () => {
      const document = await this.readDocument()
      if (!Object.hasOwn(document.bindings, id)) return
      const bindings = copyBindings(document.bindings)
      delete bindings[id]
      await this.writeDocument({ version: 2, bindings })
    })
  }

  async status(credentialId: string): Promise<CredentialStatus> {
    const id = assertCredentialId(credentialId)
    return serializeJsonPathOperation(this.filePath, async () => {
      const envelope = (await this.readDocument()).bindings[id]
      const configured = envelope !== undefined && matchesCredentialSchema(envelope, COMPATIBILITY_SCHEMA)
      const usable = configured && isEncryptionAvailable(this.safeStorage)
      return {
        credentialId: id,
        configured,
        usable,
        ...(configured ? { maskedValue: '••••••••' as const } : {}),
        ...(configured && !usable ? { reason: 'encryption_unavailable' as const } : {}),
      }
    })
  }

  /**
   * Stores a complete, named credential binding in one atomic document update.
   * Callers can create a replacement binding before atomically repointing their
   * owning connection, then remove the old binding with deleteBinding.
   */
  async replaceBinding(
    credentialBindingId: string,
    schema: CredentialBindingSchema,
    values: CredentialBindingValues,
  ): Promise<void> {
    const id = assertCredentialBindingId(credentialBindingId)
    const normalizedSchema = assertCredentialBindingSchema(schema)
    const envelope = this.createEnvelope(normalizedSchema, values, 'invalid_credential_field')
    await serializeJsonPathOperation(this.filePath, async () => {
      const document = await this.readDocument()
      const bindings = copyBindings(document.bindings)
      bindings[id] = envelope
      await this.writeDocument({ version: 2, bindings })
    })
  }

  /**
   * Main-process-only credential resolution. Never forward this result through
   * IPC, catalog DTOs, Canvas documents, snapshots, logs, or acceptance output.
   */
  async getBinding(
    credentialBindingId: string,
    schema: CredentialBindingSchema,
  ): Promise<Readonly<Record<string, string>> | undefined> {
    const id = assertCredentialBindingId(credentialBindingId)
    const normalizedSchema = assertCredentialBindingSchema(schema)
    return serializeJsonPathOperation(this.filePath, async () => {
      const envelope = (await this.readDocument()).bindings[id]
      if (!envelope) return undefined
      return decryptCredentialBinding(this.safeStorage, envelope, normalizedSchema)
    })
  }

  async bindingStatus(credentialBindingId: string, schema: CredentialBindingSchema): Promise<CredentialBindingStatus> {
    const id = assertCredentialBindingId(credentialBindingId)
    const normalizedSchema = assertCredentialBindingSchema(schema)
    return serializeJsonPathOperation(this.filePath, async () => {
      const envelope = (await this.readDocument()).bindings[id]
      if (!envelope) return createCredentialBindingStatus(this.safeStorage, normalizedSchema, undefined)
      assertEnvelopeMatchesSchema(envelope, normalizedSchema)
      return createCredentialBindingStatus(this.safeStorage, normalizedSchema, envelope)
    })
  }

  async deleteBinding(credentialBindingId: string, schema: CredentialBindingSchema): Promise<void> {
    const id = assertCredentialBindingId(credentialBindingId)
    const normalizedSchema = assertCredentialBindingSchema(schema)
    await serializeJsonPathOperation(this.filePath, async () => {
      const document = await this.readDocument()
      const envelope = document.bindings[id]
      if (!envelope) return
      assertEnvelopeMatchesSchema(envelope, normalizedSchema)
      const bindings = copyBindings(document.bindings)
      delete bindings[id]
      await this.writeDocument({ version: 2, bindings })
    })
  }

  async deleteBindingField(
    credentialBindingId: string,
    schema: CredentialBindingSchema,
    fieldKey: string,
  ): Promise<void> {
    const id = assertCredentialBindingId(credentialBindingId)
    const normalizedSchema = assertCredentialBindingSchema(schema)
    const field = normalizedSchema.fields.find((candidate) => candidate.key === fieldKey)
    if (!field || field.required) throw new CredentialStoreError('invalid_credential_field')

    await serializeJsonPathOperation(this.filePath, async () => {
      const document = await this.readDocument()
      const envelope = document.bindings[id]
      if (!envelope) return
      assertEnvelopeMatchesSchema(envelope, normalizedSchema)
      if (!Object.hasOwn(envelope.fields, field.key)) return

      const bindings = copyBindings(document.bindings)
      const nextEnvelope = bindings[id]
      if (!nextEnvelope) throw new CredentialStoreError('invalid_credential_document')
      const fields = Object.assign(Object.create(null) as CredentialEnvelope['fields'], nextEnvelope.fields)
      delete fields[field.key]
      bindings[id] = { ...nextEnvelope, fields, updatedAt: assertUpdatedAt(this.now) }
      await this.writeDocument({ version: 2, bindings })
    })
  }

  private createEnvelope(
    schema: CredentialBindingSchema,
    values: CredentialBindingValues,
    invalidValueCode: 'invalid_credential_field' | 'invalid_credential_value',
  ): CredentialEnvelope {
    return createCredentialEnvelope(
      this.safeStorage,
      schema,
      values,
      assertUpdatedAt(this.now),
      invalidValueCode,
    )
  }

  private async readDocument(): Promise<CredentialDocument> {
    let contents: string
    try {
      contents = await this.fileSystem.readFile(this.filePath)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return emptyDocument()
      throw new CredentialStoreError('credential_persist_failed')
    }
    if (typeof contents !== 'string' || Buffer.byteLength(contents, 'utf8') > MAX_CREDENTIAL_DOCUMENT_BYTES) {
      throw new CredentialStoreError('invalid_credential_document')
    }
    let value: unknown
    try {
      value = JSON.parse(contents) as unknown
    } catch {
      throw new CredentialStoreError('invalid_credential_document')
    }
    return parseCredentialDocument(value)
  }

  private async writeDocument(document: CredentialDocument): Promise<void> {
    const serialized = JSON.stringify(document)
    if (Buffer.byteLength(serialized, 'utf8') > MAX_CREDENTIAL_DOCUMENT_BYTES) {
      throw new CredentialStoreError('invalid_credential_document')
    }
    try {
      await this.fileSystem.mkdir(dirname(this.filePath))
      await this.fileSystem.writeJson(this.filePath, document)
    } catch {
      throw new CredentialStoreError('credential_persist_failed')
    }
  }
}
