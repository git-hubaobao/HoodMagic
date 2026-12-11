import { dirname as retentionDataDirectory } from 'node:path'
import { withContentPublication } from './persistence/ContentPublicationGate'
import { publishVideoToolDataCommitted } from './persistence/VideoToolDataEvents'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import {
  assertCompleteVideoToolDataV3,
  assertCompleteVideoToolDataV4,
  assertCompleteVideoToolDataV4Input,
  createDefaultVideoToolData,
  parseLegacyVideoToolDataV1,
  parseLegacyVideoToolDataV2,
  sanitizeVideoToolData,
  toPersistedVideoToolData,
  UnsupportedVideoToolDataVersionError,
  type VideoToolData,
} from '@hoodmagic/storage'

import {
  hasPersistedObjectStorageCredentials,
  type ObjectStorageCredentialStore,
  ObjectStorageCredentialVault,
} from './credentials/objectStorageCredentialVault'
import { atomicPublishFileIfAbsent, atomicWriteJson, serializeJsonPathOperation } from './persistence/atomicJson'

const restoreMissingV4Collections = (persisted: Record<string, unknown>): Record<string, unknown> => {
  if (persisted.textLibraryItems !== undefined) return persisted
  return { ...persisted, textLibraryItems: [] }
}

export type VideoToolDataRecoveryReason =
  | 'invalid_json'
  | 'unsupported_version'
  | 'invalid_v1_source'
  | 'invalid_v1_backup'
  | 'invalid_v2_source'
  | 'invalid_v2_backup'
  | 'invalid_v3_source'
  | 'invalid_v4_source'
  | 'credential_migration_failed'
  | 'credential_hydration_failed'
  | 'backup_source_mismatch'
  | 'source_changed_during_migration'

export class VideoToolDataRecoveryError extends Error {
  readonly dataPath: string
  readonly reason: VideoToolDataRecoveryReason
  readonly recoveryCause: unknown

  constructor(dataPath: string, reason: VideoToolDataRecoveryReason, recoveryCause: unknown) {
    const descriptions: Record<VideoToolDataRecoveryReason, string> = {
      invalid_json: 'HoodMagic V1 local data structure is damaged and must be recovered before it can be changed',
      unsupported_version:
        'HoodMagic V1 local data structure is unsupported or incomplete and must be recovered before it can be used',
      invalid_v1_source: 'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
      invalid_v1_backup:
        'The recovery backup for the HoodMagic V1 local data structure is incomplete and must be recovered manually',
      invalid_v2_source: 'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
      invalid_v2_backup:
        'The recovery backup for the HoodMagic V1 local data structure is incomplete and must be recovered manually',
      invalid_v3_source: 'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
      invalid_v4_source: 'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
      credential_migration_failed:
        'HoodMagic V1 local data structure recovery could not migrate object storage credentials securely',
      credential_hydration_failed:
        'HoodMagic V1 local data structure recovery could not load object storage credentials securely',
      backup_source_mismatch:
        'The HoodMagic V1 local data structure recovery backup does not byte-for-byte match the current source',
      source_changed_during_migration: 'HoodMagic V1 local data structure changed while recovery was in progress',
    }
    super(`${descriptions[reason]}: ${dataPath}`)
    this.name = 'VideoToolDataRecoveryError'
    this.dataPath = dataPath
    this.reason = reason
    this.recoveryCause = recoveryCause
  }
}

export class VideoProjectNotFoundError extends Error {
  readonly projectId: string

  constructor(projectId: string) {
    super(`Video project not found: ${projectId}`)
    this.name = 'VideoProjectNotFoundError'
    this.projectId = projectId
  }
}

export class VideoCanvasItemNotFoundError extends Error {
  readonly itemId: string

  constructor(itemId: string) {
    super(`Canvas workspace item not found: ${itemId}`)
    this.name = 'VideoCanvasItemNotFoundError'
    this.itemId = itemId
  }
}

export class VideoWorkflowOwnerNotFoundError extends Error {
  readonly workflowOwnerId: string

  constructor(workflowOwnerId: string) {
    super(`Canvas workflow owner not found: ${workflowOwnerId}`)
    this.name = 'VideoWorkflowOwnerNotFoundError'
    this.workflowOwnerId = workflowOwnerId
  }
}

export type ProviderConfigurationV5CredentialMigration = Readonly<{
  prepare(data: VideoToolData): Promise<Readonly<{ rollback(): Promise<void> }>>
}>

export class VideoToolDataStore {
  readonly dataPath: string
  private readonly credentialVault: ObjectStorageCredentialVault | undefined
  private readonly objectStorageCredentialStore: ObjectStorageCredentialStore | undefined
  private readonly providerConfigurationV5CredentialMigration: ProviderConfigurationV5CredentialMigration | undefined

  constructor(
    dataPath: string,
    options: {
      credentialStore?: ObjectStorageCredentialStore
      providerConfigurationV5CredentialMigration?: ProviderConfigurationV5CredentialMigration
    } = {},
  ) {
    this.dataPath = resolve(dataPath)
    this.objectStorageCredentialStore = options.credentialStore
    this.credentialVault = options.credentialStore
      ? new ObjectStorageCredentialVault(options.credentialStore)
      : undefined
    this.providerConfigurationV5CredentialMigration = options.providerConfigurationV5CredentialMigration
  }

  async read(): Promise<VideoToolData> {
    return serializeJsonPathOperation(this.dataPath, () => this.readUnlocked(true))
  }

  async readStrict(): Promise<VideoToolData> {
    return serializeJsonPathOperation(this.dataPath, () => this.readUnlocked(false))
  }

  /** Main-only migration snapshot. Preserve unknown legacy template fields before
   * normalizers can drop them; no settings, credentials, or full profile cross IPC. */
  async readPromptTemplateMigrationSnapshot(): Promise<{ categories: readonly unknown[]; templates: readonly unknown[] }> {
    return serializeJsonPathOperation(this.dataPath, async () => {
      const data = await this.readUnlocked(false)
      let raw: unknown
      try { raw = JSON.parse(await readFile(this.dataPath, 'utf8')) }
      catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { categories: structuredClone(data.promptTemplateCategories), templates: structuredClone(data.promptTemplates) }; throw error }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_v4_source', new Error('Invalid template migration source.'))
      const source = raw as Record<string, unknown>
      if (!Array.isArray(source.promptTemplateCategories) || !Array.isArray(source.promptTemplates)) throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_v4_source', new Error('Template collections are missing.'))
      return { categories: structuredClone(source.promptTemplateCategories), templates: structuredClone(source.promptTemplates) }
    })
  }

  async transact(mutator: (data: VideoToolData) => VideoToolData | Promise<VideoToolData>): Promise<VideoToolData> {
    return withContentPublication(retentionDataDirectory(this.dataPath), async () => {
    return serializeJsonPathOperation(this.dataPath, async () => {
      const currentData = await this.readUnlocked(false)
      const mutationResult = await mutator(currentData)
      assertCompleteVideoToolDataV4(mutationResult)
      const nextData = sanitizeVideoToolData(mutationResult)
      const mutation = await this.prepareMutation(currentData, nextData)
      try {
        await atomicWriteJson(this.dataPath, mutation.persisted)
      } catch (writeError) {
        try {
          await mutation.rollback()
        } catch (rollbackError) {
          throw new AggregateError(
            [writeError, rollbackError],
            'Video tool data publication and credential rollback both failed.',
          )
        }
        throw writeError
      }
      publishVideoToolDataCommitted(this.dataPath)
      return nextData
    })
  
    })
  }

  async assertExistingProject(projectId: string): Promise<void> {
    await this.getLegacyPrimaryWorkflowOwner(projectId)
  }

  async assertExistingWorkflowOwner(workflowOwnerId: string): Promise<void> {
    return serializeJsonPathOperation(this.dataPath, async () => {
      const data = await this.readUnlocked(false)
      if (!data.workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === workflowOwnerId)) {
        throw new VideoWorkflowOwnerNotFoundError(workflowOwnerId)
      }
    })
  }

  async getCanvasWorkflowOwner(itemId: string): Promise<string> {
    return serializeJsonPathOperation(this.dataPath, async () => {
      const data = await this.readUnlocked(false)
      const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
      if (!item || item.kind !== 'canvas') {
        throw new VideoCanvasItemNotFoundError(itemId)
      }
      return item.workflowOwnerId
    })
  }

  async getLegacyPrimaryWorkflowOwner(projectId: string): Promise<string> {
    return serializeJsonPathOperation(this.dataPath, async () => {
      const data = await this.readUnlocked(false)
      if (data.workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === projectId)) {
        return projectId
      }

      if (!data.folders.some((folder) => folder.id === projectId)) {
        throw new VideoProjectNotFoundError(projectId)
      }

      const defaultCanvas = data.workspaceItems
        .map((item, index) => ({ item, index }))
        .filter(
          (
            entry,
          ): entry is {
            item: Extract<(typeof data.workspaceItems)[number], { kind: 'canvas' }>
            index: number
          } => entry.item.kind === 'canvas' && entry.item.folderId === projectId,
        )
        .sort((left, right) => left.item.sortOrder - right.item.sortOrder || left.index - right.index)[0]?.item

      if (!defaultCanvas) {
        throw new VideoProjectNotFoundError(projectId)
      }
      return defaultCanvas.workflowOwnerId
    })
  }

  private async readUnlocked(allowDamagedFallback: boolean): Promise<VideoToolData> {
    await mkdir(dirname(this.dataPath), { recursive: true })
    if (!existsSync(this.dataPath)) {
      const data = createDefaultVideoToolData()
      await atomicWriteJson(this.dataPath, data)
      return data
    }

    let rawBytes: Buffer
    let persisted: unknown
    try {
      rawBytes = await readFile(this.dataPath)
      persisted = JSON.parse(rawBytes.toString('utf8')) as unknown
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error
      }
      if (!allowDamagedFallback) {
        throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_json', error)
      }
      return createDefaultVideoToolData()
    }

    const persistedRecord =
      persisted && typeof persisted === 'object' && !Array.isArray(persisted)
        ? (persisted as Record<string, unknown>)
        : undefined

    if (
      !persistedRecord ||
      (persistedRecord.version !== 1 &&
        persistedRecord.version !== 2 &&
        persistedRecord.version !== 3 &&
        persistedRecord.version !== 4)
    ) {
      throw new VideoToolDataRecoveryError(
        this.dataPath,
        'unsupported_version',
        new UnsupportedVideoToolDataVersionError(persistedRecord?.version),
      )
    }

    if (persistedRecord.version === 1) {
      try {
        parseLegacyVideoToolDataV1(persisted)
      } catch (error) {
        throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_v1_source', error)
      }
      const data = sanitizeVideoToolData(persisted)
      await this.publishLegacyBackup(1, rawBytes)
      await this.assertMigrationSourceUnchanged(rawBytes)
      return this.securePersistedData(data, true, rawBytes, this.providerConfigurationV5CredentialMigration)
    }

    if (persistedRecord.version === 2) {
      try {
        parseLegacyVideoToolDataV2(persisted)
      } catch (error) {
        throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_v2_source', error)
      }
      const data = sanitizeVideoToolData(persisted)
      await this.publishLegacyBackup(2, rawBytes)
      await this.assertMigrationSourceUnchanged(rawBytes)
      return this.securePersistedData(data, true, rawBytes, this.providerConfigurationV5CredentialMigration)
    }

    if (persistedRecord.version === 3) {
      try {
        assertCompleteVideoToolDataV3(persisted)
      } catch (error) {
        throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_v3_source', error)
      }
      const canonical = sanitizeVideoToolData(persisted)
      await this.assertMigrationSourceUnchanged(rawBytes)
      return this.securePersistedData(canonical, true, rawBytes, this.providerConfigurationV5CredentialMigration)
    }

    const compatiblePersisted = restoreMissingV4Collections(persistedRecord)
    try {
      assertCompleteVideoToolDataV4Input(compatiblePersisted)
    } catch (error) {
      throw new VideoToolDataRecoveryError(this.dataPath, 'invalid_v4_source', error)
    }
    const canonical = sanitizeVideoToolData(compatiblePersisted)
    return this.securePersistedData(
      canonical,
      !isDeepStrictEqual(toPersistedVideoToolData(canonical), persisted),
      rawBytes,
      Object.hasOwn(persistedRecord, 'providerConfigurationV5')
        ? undefined
        : this.providerConfigurationV5CredentialMigration,
    )
  }

  private async securePersistedData(
    data: VideoToolData,
    requiresCanonicalWrite: boolean,
    sourceBytes: Uint8Array,
    providerConfigurationMigration?: ProviderConfigurationV5CredentialMigration,
  ): Promise<VideoToolData> {
    const connectionIds = data.settings.objectStorageConnections?.map((config) => config.connectionId)
    if (
      connectionIds &&
      (connectionIds.some((id) => !id) ||
        new Set(connectionIds).size !== connectionIds.length ||
        (data.settings.defaultObjectStorageConnectionId &&
          !connectionIds.includes(data.settings.defaultObjectStorageConnectionId)))
    ) {
      throw new Error('object_storage_connection_identity_invalid')
    }
    const providerMigration =
      requiresCanonicalWrite && providerConfigurationMigration
        ? await providerConfigurationMigration.prepare(data)
        : undefined
    try {
      const persistedCredentials = [
        data.settings.objectStorage,
        ...(data.settings.objectStorageConnections ?? []),
      ].some(hasPersistedObjectStorageCredentials)
      if (!this.credentialVault) {
        if (persistedCredentials) {
          throw new VideoToolDataRecoveryError(
            this.dataPath,
            'credential_migration_failed',
            new Error('Credential storage is unavailable.'),
          )
        }
        if (requiresCanonicalWrite) {
          await this.assertMigrationSourceUnchanged(sourceBytes)
          await atomicWriteJson(this.dataPath, toPersistedVideoToolData(data))
        }
        return data
      }

      let secured: Awaited<ReturnType<ObjectStorageCredentialVault['securePersistedConfig']>>
      try {
        secured = await new ObjectStorageCredentialVault(
          this.objectStorageCredentialStore!,
          data.settings.objectStorage.connectionId,
        ).securePersistedConfig(data.settings.objectStorage)
      } catch (error) {
        throw new VideoToolDataRecoveryError(
          this.dataPath,
          persistedCredentials ? 'credential_migration_failed' : 'credential_hydration_failed',
          error,
        )
      }
      const connectionSecurity: Awaited<ReturnType<ObjectStorageCredentialVault['securePersistedConfig']>>[] = []
      try {
        for (const config of data.settings.objectStorageConnections ?? []) {
          if (!config.connectionId) throw new Error('object_storage_connection_id_missing')
          connectionSecurity.push(
            await new ObjectStorageCredentialVault(
              this.objectStorageCredentialStore!,
              config.connectionId,
            ).securePersistedConfig(config),
          )
        }
      } catch (error) {
        for (const item of connectionSecurity.reverse()) await item.rollback()
        await secured.rollback()
        throw error
      }
      const persistedData: VideoToolData = {
        ...data,
        settings: {
          ...data.settings,
          objectStorage: secured.persisted,
          ...(data.settings.objectStorageConnections
            ? { objectStorageConnections: connectionSecurity.map((item) => item.persisted) }
            : {}),
        },
      }
      if (
        requiresCanonicalWrite ||
        secured.migratedPlaintext ||
        connectionSecurity.some((item) => item.migratedPlaintext)
      ) {
        try {
          await this.assertMigrationSourceUnchanged(sourceBytes)
          await atomicWriteJson(this.dataPath, toPersistedVideoToolData(persistedData))
        } catch (writeError) {
          try {
            for (const item of [...connectionSecurity].reverse()) await item.rollback()
            await secured.rollback()
          } catch (rollbackError) {
            throw new AggregateError(
              [writeError, rollbackError],
              'Video tool data migration and credential rollback both failed.',
            )
          }
          throw writeError
        }
      }
      return {
        ...data,
        settings: {
          ...data.settings,
          objectStorage: data.settings.objectStorageConnections
            ? (connectionSecurity.find(
                (item) => item.runtime.connectionId === data.settings.defaultObjectStorageConnectionId,
              )?.runtime ?? secured.runtime)
            : secured.runtime,
          ...(data.settings.objectStorageConnections
            ? { objectStorageConnections: connectionSecurity.map((item) => item.runtime) }
            : {}),
        },
      }
    } catch (error) {
      if (providerMigration) {
        try {
          await providerMigration.rollback()
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            'Video tool data migration and provider credential rollback both failed.',
          )
        }
      }
      throw error
    }
  }

  private async prepareMutation(
    currentData: VideoToolData,
    nextData: VideoToolData,
  ): Promise<Readonly<{ persisted: VideoToolData; rollback(): Promise<void> }>> {
    const connectionIds = nextData.settings.objectStorageConnections?.map((config) => config.connectionId)
    if (
      connectionIds &&
      (connectionIds.some((id) => !id) ||
        new Set(connectionIds).size !== connectionIds.length ||
        (nextData.settings.defaultObjectStorageConnectionId &&
          !connectionIds.includes(nextData.settings.defaultObjectStorageConnectionId)))
    ) {
      throw new Error('object_storage_connection_identity_invalid')
    }
    const nextHasCredentials = [
      nextData.settings.objectStorage,
      ...(nextData.settings.objectStorageConnections ?? []),
    ].some(hasPersistedObjectStorageCredentials)
    if (!this.credentialVault) {
      if (nextHasCredentials) {
        throw new VideoToolDataRecoveryError(
          this.dataPath,
          'credential_migration_failed',
          new Error('Credential storage is unavailable.'),
        )
      }
      return { persisted: toPersistedVideoToolData(nextData), rollback: async () => undefined }
    }

    const secureMutation = nextData.settings.objectStorageConnections
      ? { persisted: nextData.settings.objectStorage, rollback: async () => undefined }
      : await this.credentialVault.prepareMutation(
          currentData.settings.objectStorage,
          nextData.settings.objectStorage,
        )
    const connectionMutations: Awaited<ReturnType<ObjectStorageCredentialVault['prepareMutation']>>[] = []
    try {
      for (const config of nextData.settings.objectStorageConnections ?? []) {
        if (!config.connectionId) throw new Error('object_storage_connection_id_missing')
        const vault = new ObjectStorageCredentialVault(this.objectStorageCredentialStore!, config.connectionId)
        const previous =
          currentData.settings.objectStorageConnections?.find((item) => item.connectionId === config.connectionId) ??
          (config.connectionId === 'legacy-oss'
            ? currentData.settings.objectStorage
            : {
                ...config,
                accessKeyId: undefined,
                accessKeySecret: undefined,
                secretId: undefined,
                secretKey: undefined,
                securityToken: undefined,
                stsToken: undefined,
                stsRequestHeaders: '',
              })
        connectionMutations.push(await vault.prepareMutation(previous, config))
      }
    } catch (error) {
      for (const item of connectionMutations.reverse()) await item.rollback()
      await secureMutation.rollback()
      throw error
    }
    return {
      persisted: {
        ...toPersistedVideoToolData(nextData),
        settings: {
          ...nextData.settings,
          objectStorage:
            connectionMutations.find(
              (item) => item.persisted.connectionId === nextData.settings.defaultObjectStorageConnectionId,
            )?.persisted ?? secureMutation.persisted,
          ...(nextData.settings.objectStorageConnections
            ? { objectStorageConnections: connectionMutations.map((item) => item.persisted) }
            : {}),
        },
      },
      rollback: async () => {
        for (const item of [...connectionMutations].reverse()) await item.rollback()
        await secureMutation.rollback()
      },
    }
  }

  private async publishLegacyBackup(version: 1 | 2, rawBytes: Uint8Array): Promise<void> {
    const backupPath = join(dirname(this.dataPath), `data.v${version}.backup.json`)
    const publication = await atomicPublishFileIfAbsent(backupPath, rawBytes)
    if (publication === 'exists') {
      const backupBytes = await this.readValidLegacyBackup(version, backupPath)
      if (!backupBytes.equals(Buffer.from(rawBytes))) {
        throw new VideoToolDataRecoveryError(
          backupPath,
          'backup_source_mismatch',
          new Error('Existing backup bytes differ from the migration source bytes.'),
        )
      }
    }
  }

  private async readValidLegacyBackup(version: 1 | 2, backupPath: string): Promise<Buffer> {
    try {
      const backupBytes = await readFile(backupPath)
      const persisted = JSON.parse(backupBytes.toString('utf8')) as unknown
      if (version === 1) {
        parseLegacyVideoToolDataV1(persisted)
      } else {
        parseLegacyVideoToolDataV2(persisted)
      }
      return backupBytes
    } catch (error) {
      throw new VideoToolDataRecoveryError(backupPath, version === 1 ? 'invalid_v1_backup' : 'invalid_v2_backup', error)
    }
  }

  private async assertMigrationSourceUnchanged(rawBytes: Uint8Array): Promise<void> {
    let currentBytes: Buffer
    try {
      currentBytes = await readFile(this.dataPath)
    } catch (error) {
      throw new VideoToolDataRecoveryError(this.dataPath, 'source_changed_during_migration', error)
    }

    if (!currentBytes.equals(Buffer.from(rawBytes))) {
      throw new VideoToolDataRecoveryError(
        this.dataPath,
        'source_changed_during_migration',
        new Error('Migration source bytes changed after the initial read.'),
      )
    }
  }
}
