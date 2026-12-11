import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createDefaultLegacyVideoToolSettings,
  createDefaultVideoToolData,
  createVideoProject,
} from '@hoodmagic/storage'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { CredentialStore } from './credentials/credentialStore'
import { OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID } from './credentials/objectStorageCredentialVault'
import * as atomicJson from './persistence/atomicJson'
import {
  VideoToolDataRecoveryError,
  VideoToolDataStore,
  type VideoToolDataRecoveryReason,
} from './videoToolDataStore'

const temporaryDirectories: string[] = []

const createCredentialStore = () => {
  const values = new Map<string, string>()
  return {
    values,
    get: vi.fn(async (credentialId: string) => values.get(credentialId)),
    set: vi.fn(async (credentialId: string, value: string) => {
      values.set(credentialId, value)
    }),
    delete: vi.fn(async (credentialId: string) => {
      values.delete(credentialId)
    }),
  }
}

const objectStorageCredentialDocument = (
  credentials: {
    accessKeyId?: string
    accessKeySecret?: string
    secretId?: string
    secretKey?: string
    securityToken?: string
    stsToken?: string
    stsRequestHeaders?: string
  } = {},
): string =>
  JSON.stringify({
    version: 1,
    ...(credentials.accessKeyId ? { accessKeyId: credentials.accessKeyId } : {}),
    ...(credentials.accessKeySecret ? { accessKeySecret: credentials.accessKeySecret } : {}),
    ...(credentials.secretId ? { secretId: credentials.secretId } : {}),
    ...(credentials.secretKey ? { secretKey: credentials.secretKey } : {}),
    ...(credentials.securityToken ? { securityToken: credentials.securityToken } : {}),
    ...(credentials.stsToken ? { stsToken: credentials.stsToken } : {}),
    ...(credentials.stsRequestHeaders ? { stsRequestHeaders: credentials.stsRequestHeaders } : {}),
  })

const createLegacyV1Data = () => ({
  version: 1,
  settings: createDefaultLegacyVideoToolSettings(),
  projects: [
    {
      id: 'project-legacy',
      name: 'Legacy project',
      createdAt: '2026-07-12T09:00:00.000Z',
      updatedAt: '2026-07-12T09:00:00.000Z',
      sortOrder: 0,
    },
  ],
  conversations: [],
  activeProjectId: 'project-legacy',
  tasks: [],
  assetCache: { groups: [], items: [] },
  pendingProjectCleanups: [],
})

const createPublishedLegacyV1Data = () => {
  const { pendingProjectCleanups: _pendingProjectCleanups, ...data } = createLegacyV1Data()
  return data
}

const createLegacyV2Data = () => {
  const defaults = createDefaultVideoToolData()
  return {
    version: 2 as const,
    settings: createDefaultLegacyVideoToolSettings(),
    folders: [
      {
        id: 'folder-v2',
        name: 'V2 folder',
        createdAt: '2026-07-15T09:00:00.000Z',
        updatedAt: '2026-07-15T09:00:00.000Z',
        sortOrder: 0,
      },
    ],
    workspaceItems: [
      {
        id: 'chat-v2',
        kind: 'chat' as const,
        title: 'V2 chat',
        folderId: 'folder-v2',
        createdAt: '2026-07-15T09:00:00.000Z',
        updatedAt: '2026-07-15T09:00:00.000Z',
        sortOrder: 0,
        taskIds: [],
      },
    ],
    activeWorkspaceItem: { id: 'chat-v2', kind: 'chat' as const },
    tasks: [],
    assetCache: { groups: [], items: [], updatedAt: '2026-07-15T09:00:00.000Z' },
    pendingProjectCleanups: [],
  }
}

const createLegacyV3Data = () => {
  const { mediaProviderProfiles: _mediaProviderProfiles, ...defaults } = createDefaultVideoToolData()
  return {
    ...defaults,
    version: 3 as const,
    settings: createDefaultLegacyVideoToolSettings(),
  }
}

const malformedExistingV1Backups = () => [
  { label: 'a version-only object', value: { version: 1 } },
  {
    label: 'projects with the wrong container type',
    value: { ...createLegacyV1Data(), projects: {} },
  },
  {
    label: 'missing conversations',
    value: (() => {
      const { conversations: _conversations, ...backup } = createLegacyV1Data()
      return backup
    })(),
  },
  {
    label: 'tasks with the wrong container type',
    value: { ...createLegacyV1Data(), tasks: null },
  },
  {
    label: 'missing settings',
    value: (() => {
      const { settings: _settings, ...backup } = createLegacyV1Data()
      return backup
    })(),
  },
  {
    label: 'an asset cache missing items',
    value: { ...createLegacyV1Data(), assetCache: { groups: [] } },
  },
  {
    label: 'an asset cache with a non-array items field',
    value: { ...createLegacyV1Data(), assetCache: { groups: [], items: {} } },
  },
  {
    label: 'null pending cleanup records',
    value: { ...createLegacyV1Data(), pendingProjectCleanups: null },
  },
  {
    label: 'pending cleanup records with a non-array container',
    value: { ...createLegacyV1Data(), pendingProjectCleanups: {} },
  },
  {
    label: 'malformed present pending cleanup records',
    value: {
      ...createLegacyV1Data(),
      pendingProjectCleanups: [{ projectId: 'cleanup-owner', requestedAt: 42 }],
    },
  },
]

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('VideoToolDataStore migrations', () => {
  test.each<readonly [VideoToolDataRecoveryReason, string]>([
    [
      'invalid_v1_source',
      'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
    ],
    [
      'invalid_v1_backup',
      'The recovery backup for the HoodMagic V1 local data structure is incomplete and must be recovered manually',
    ],
    [
      'invalid_v2_source',
      'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
    ],
    [
      'invalid_v2_backup',
      'The recovery backup for the HoodMagic V1 local data structure is incomplete and must be recovered manually',
    ],
    [
      'invalid_v3_source',
      'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
    ],
    [
      'invalid_v4_source',
      'HoodMagic V1 local data structure is incomplete and must be recovered before it can be used',
    ],
  ])('presents %s as HoodMagic V1 local data recovery', (reason, description) => {
    const error = new VideoToolDataRecoveryError('/data.json', reason, new Error('validation failed'))

    expect(error.message).toBe(`${description}: /data.json`)
    expect(error.message).not.toMatch(/\b[vV][1-4]\s+data\b/)
  })

  test('backs up the raw v1 text before atomically persisting the direct v3 migration', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v1-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v1.backup.json')
    const originalV1Text = `${JSON.stringify(createLegacyV1Data(), null, 2)}\n`
    await writeFile(dataPath, originalV1Text, 'utf8')

    const migrated = await new VideoToolDataStore(dataPath).read()

    expect(migrated.version).toBe(4)
    expect(await readFile(backupPath, 'utf8')).toBe(originalV1Text)
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toMatchObject({
      version: 4,
      activeWorkspaceItem: { kind: 'canvas' },
    })
  })

  test('backs up V1 without migrating its legacy credential', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v1-credential-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v1.backup.json')
    const source = createLegacyV1Data()
    source.settings.providers.hoodmagic.apiKey = 'v1-secret'
    const sourceBytes = Buffer.from(`${JSON.stringify(source, null, 2)}\r\n`, 'utf8')
    await writeFile(dataPath, sourceBytes)
    const credentialStore = createCredentialStore()

    const migrated = await new VideoToolDataStore(dataPath, { credentialStore }).read()

    await expect(readFile(backupPath)).resolves.toEqual(sourceBytes)
    expect(credentialStore.set).not.toHaveBeenCalled()
    expect(migrated.version).toBe(4)
    expect(migrated.mediaProviderProfiles).toEqual([])
    expect(JSON.stringify(migrated)).not.toContain('v1-secret')
  })

  test('migrates V2 business data without importing legacy providers or credentials', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v2-credential-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = createLegacyV2Data()
    source.settings.providers.volcengine.apiKey = 'v2-secret'
    await writeFile(dataPath, JSON.stringify(source, null, 2), 'utf8')
    const credentialStore = createCredentialStore()

    const migrated = await new VideoToolDataStore(dataPath, { credentialStore }).read()

    expect(credentialStore.set).not.toHaveBeenCalled()
    expect(migrated.version).toBe(4)
    expect(migrated.mediaProviderProfiles).toEqual([])
    expect(migrated.workspaceItems).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'chat-v2' })]))
    expect(JSON.stringify(migrated)).not.toContain('v2-secret')
  })

  test('backs up and migrates the published v1 shape without pending cleanup records', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-published-v1-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v1.backup.json')
    const sourceBytes = Buffer.from(`${JSON.stringify(createPublishedLegacyV1Data(), null, 2)}\r\n`, 'utf8')
    await writeFile(dataPath, sourceBytes)

    const migrated = await new VideoToolDataStore(dataPath).read()

    expect(migrated).toMatchObject({
      version: 4,
      activeWorkspaceItem: { kind: 'canvas' },
      pendingProjectCleanups: [],
    })
    await expect(readFile(backupPath)).resolves.toEqual(sourceBytes)
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toMatchObject({
      version: 4,
      pendingProjectCleanups: [],
    })
  })

  test('does not overwrite an existing v1 backup during a later migration', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v1-existing-backup-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v1.backup.json')
    const originalBackup = `${JSON.stringify(createLegacyV1Data(), null, 2)}\n`
    await writeFile(backupPath, originalBackup, 'utf8')
    await writeFile(dataPath, originalBackup, 'utf8')

    await expect(new VideoToolDataStore(dataPath).read()).resolves.toMatchObject({ version: 4 })

    await expect(readFile(backupPath, 'utf8')).resolves.toBe(originalBackup)
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toMatchObject({ version: 4 })
  })

  test('rejects an incomplete existing v1 backup without overwriting either file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v1-partial-backup-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v1.backup.json')
    const originalV1Text = JSON.stringify(createLegacyV1Data(), null, 2)
    const partialBackup = '{ "version": 1, "projects": ['
    await writeFile(dataPath, originalV1Text, 'utf8')
    await writeFile(backupPath, partialBackup, 'utf8')

    await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_v1_backup',
    })

    await expect(readFile(dataPath, 'utf8')).resolves.toBe(originalV1Text)
    await expect(readFile(backupPath, 'utf8')).resolves.toBe(partialBackup)
  })

  test.each(malformedExistingV1Backups())(
    'rejects an existing parseable v1 backup containing $label without changing either byte sequence',
    async ({ value }) => {
      const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v1-malformed-backup-'))
      temporaryDirectories.push(directory)
      const dataPath = join(directory, 'data.json')
      const backupPath = join(directory, 'data.v1.backup.json')
      const sourceBytes = Buffer.from(`${JSON.stringify(createLegacyV1Data(), null, 2)}\r\n`, 'utf8')
      const backupBytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
      await writeFile(dataPath, sourceBytes)
      await writeFile(backupPath, backupBytes)

      await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
        name: 'VideoToolDataRecoveryError',
        reason: 'invalid_v1_backup',
      })

      await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
      await expect(readFile(backupPath)).resolves.toEqual(backupBytes)
    },
  )

  test.each(malformedExistingV1Backups())(
    'rejects a current parseable v1 source containing $label before publishing a backup or v2 data',
    async ({ value }) => {
      const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v1-invalid-source-'))
      temporaryDirectories.push(directory)
      const dataPath = join(directory, 'data.json')
      const backupPath = join(directory, 'data.v1.backup.json')
      const sourceBytes = Buffer.from(`${JSON.stringify(value, null, 2)}\r\n`, 'utf8')
      await writeFile(dataPath, sourceBytes)

      await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
        name: 'VideoToolDataRecoveryError',
        reason: 'invalid_v1_source',
        dataPath,
      })

      await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
      await expect(readFile(backupPath)).rejects.toMatchObject({ code: 'ENOENT' })
    },
  )

  test.each([
    {
      label: 'V1',
      source: createLegacyV1Data(),
      backupName: 'data.v1.backup.json',
    },
    {
      label: 'V2',
      source: createLegacyV2Data(),
      backupName: 'data.v2.backup.json',
    },
  ])(
    'fails closed if a $label source changes after backup publication and processes the new source next time',
    async ({ source, backupName }) => {
      const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-source-change-'))
      temporaryDirectories.push(directory)
      const dataPath = join(directory, 'data.json')
      const backupPath = join(directory, backupName)
      const originalBytes = Buffer.from(`${JSON.stringify(source, null, 2)}\r\n`, 'utf8')
      const replacementBytes = Buffer.from(
        JSON.stringify(
          {
            ...createDefaultVideoToolData(),
            settings: {
              ...createDefaultVideoToolData().settings,
              interfaceLanguage: 'en',
            },
          },
          null,
          2,
        ),
        'utf8',
      )
      await writeFile(dataPath, originalBytes)

      type AtomicPublisher = (targetPath: string, contents: Uint8Array) => Promise<'published' | 'exists'>
      const atomicJsonWithPublisher = atomicJson as typeof atomicJson & {
        atomicPublishFileIfAbsent?: AtomicPublisher
      }
      expect(atomicJsonWithPublisher.atomicPublishFileIfAbsent).toBeTypeOf('function')
      const originalPublisher = atomicJsonWithPublisher.atomicPublishFileIfAbsent as AtomicPublisher
      let sourceChanged = false
      const publishSpy = vi
        .spyOn(
          atomicJsonWithPublisher as typeof atomicJsonWithPublisher & {
            atomicPublishFileIfAbsent: AtomicPublisher
          },
          'atomicPublishFileIfAbsent',
        )
        .mockImplementation(async (targetPath, contents) => {
          const publication = await originalPublisher(targetPath, contents)
          if (!sourceChanged) {
            sourceChanged = true
            await writeFile(dataPath, replacementBytes)
          }
          return publication
        })

      const store = new VideoToolDataStore(dataPath)
      await expect(store.read()).rejects.toMatchObject({
        name: 'VideoToolDataRecoveryError',
        reason: 'source_changed_during_migration',
      })

      expect(publishSpy).toHaveBeenCalledOnce()
      expect(Buffer.from(publishSpy.mock.calls[0]![1])).toEqual(originalBytes)
      await expect(readFile(backupPath)).resolves.toEqual(originalBytes)
      await expect(readFile(dataPath)).resolves.toEqual(replacementBytes)
      await expect(store.read()).resolves.toMatchObject({
        version: 4,
        settings: { interfaceLanguage: 'en' },
      })
      await expect(readFile(dataPath)).resolves.toEqual(replacementBytes)
    },
  )

  test('backs up exact V2 bytes once before atomically persisting V3', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v2-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v2.backup.json')
    const sourceBytes = Buffer.from(`${JSON.stringify(createLegacyV2Data(), null, 2)}\r\n`, 'utf8')
    await writeFile(dataPath, sourceBytes)

    const migrated = await new VideoToolDataStore(dataPath).read()

    expect(migrated).toMatchObject({
      version: 4,
      folders: [{ id: 'folder-v2' }],
      workspaceItems: [{ id: 'chat-v2' }],
      imageTasks: [],
      imageArtifacts: [],
    })
    await expect(readFile(backupPath)).resolves.toEqual(sourceBytes)
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toMatchObject({ version: 4 })
    await expect(readFile(join(directory, 'data.v1.backup.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('does not overwrite an existing valid V2 backup', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v2-existing-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v2.backup.json')
    const firstBackup = Buffer.from(`${JSON.stringify(createLegacyV2Data(), null, 2)}\n`, 'utf8')
    const currentSource = Buffer.from(firstBackup)
    await writeFile(backupPath, firstBackup)
    await writeFile(dataPath, currentSource)

    await expect(new VideoToolDataStore(dataPath).read()).resolves.toMatchObject({ version: 4 })

    await expect(readFile(backupPath)).resolves.toEqual(firstBackup)
  })

  test.each([
    {
      label: 'V1',
      source: createLegacyV1Data(),
      backup: { ...createLegacyV1Data(), activeProjectId: undefined, projects: [] },
      backupName: 'data.v1.backup.json',
    },
    {
      label: 'V2',
      source: createLegacyV2Data(),
      backup: { ...createLegacyV2Data(), activeWorkspaceItem: undefined },
      backupName: 'data.v2.backup.json',
    },
  ])(
    'rejects a valid $label backup whose bytes do not match the current source',
    async ({ source, backup, backupName }) => {
      const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-backup-mismatch-'))
      temporaryDirectories.push(directory)
      const dataPath = join(directory, 'data.json')
      const backupPath = join(directory, backupName)
      const sourceBytes = Buffer.from(`${JSON.stringify(source, null, 2)}\r\n`, 'utf8')
      const backupBytes = Buffer.from(`${JSON.stringify(backup, null, 2)}\n`, 'utf8')
      await writeFile(dataPath, sourceBytes)
      await writeFile(backupPath, backupBytes)

      await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
        name: 'VideoToolDataRecoveryError',
        reason: 'backup_source_mismatch',
      })
      await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
      await expect(readFile(backupPath)).resolves.toEqual(backupBytes)
    },
  )

  test('rejects an invalid V2 source before creating a backup or changing source bytes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v2-invalid-source-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v2.backup.json')
    const sourceBytes = Buffer.from(JSON.stringify({ ...createLegacyV2Data(), workspaceItems: undefined }), 'utf8')
    await writeFile(dataPath, sourceBytes)

    await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_v2_source',
    })
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    await expect(readFile(backupPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('rejects an invalid existing V2 backup without changing either byte sequence', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v2-invalid-backup-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v2.backup.json')
    const sourceBytes = Buffer.from(JSON.stringify(createLegacyV2Data(), null, 2), 'utf8')
    const backupBytes = Buffer.from('{"version":2,"folders":[', 'utf8')
    await writeFile(dataPath, sourceBytes)
    await writeFile(backupPath, backupBytes)

    await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_v2_backup',
    })
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    await expect(readFile(backupPath)).resolves.toEqual(backupBytes)
  })

  test('preserves a V2 source when the V3 write fails and completes migration on retry', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v2-write-failure-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const backupPath = join(directory, 'data.v2.backup.json')
    const sourceBytes = Buffer.from(JSON.stringify(createLegacyV2Data(), null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)
    const originalAtomicWrite = atomicJson.atomicWriteJson.bind(atomicJson)
    const migrationFailure = new Error('v3 write failed')
    let failed = false
    vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (targetPath, value) => {
      if (targetPath === dataPath && !failed) {
        failed = true
        throw migrationFailure
      }
      return originalAtomicWrite(targetPath, value)
    })
    const store = new VideoToolDataStore(dataPath)

    await expect(store.read()).rejects.toBe(migrationFailure)
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    await expect(readFile(backupPath)).resolves.toEqual(sourceBytes)
    await expect(store.read()).resolves.toMatchObject({ version: 4 })
  })

  test.each([{}, { version: 0 }, { version: 5 }])(
    'rejects an unsupported or missing version without backup, rewrite, or mutation',
    async (document) => {
      const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-unsupported-'))
      temporaryDirectories.push(directory)
      const dataPath = join(directory, 'data.json')
      const sourceBytes = Buffer.from(JSON.stringify(document), 'utf8')
      await writeFile(dataPath, sourceBytes)
      const store = new VideoToolDataStore(dataPath)
      const mutator = vi.fn((data) => data)

      await expect(store.read()).rejects.toMatchObject({
        name: 'VideoToolDataRecoveryError',
        reason: 'unsupported_version',
      })
      await expect(store.transact(mutator)).rejects.toMatchObject({ reason: 'unsupported_version' })
      expect(mutator).not.toHaveBeenCalled()
      await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
      await expect(readFile(join(directory, 'data.v1.backup.json'))).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(readFile(join(directory, 'data.v2.backup.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    },
  )

  test('rejects a parseable incomplete V3 source without rewriting it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v3-invalid-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const sourceBytes = Buffer.from(JSON.stringify({ version: 3, settings: {} }), 'utf8')
    await writeFile(dataPath, sourceBytes)

    await expect(new VideoToolDataStore(dataPath).read()).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_v3_source',
    })
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
  })

  test('accepts and preserves a complete canonical V4 document', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v4-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = {
      ...createDefaultVideoToolData(),
      settings: { ...createDefaultVideoToolData().settings, interfaceLanguage: 'en' as const },
    }
    const sourceBytes = Buffer.from(`${JSON.stringify(source, null, 2)}\n`, 'utf8')
    await writeFile(dataPath, sourceBytes)
    const credentialStore = createCredentialStore()

    await expect(new VideoToolDataStore(dataPath, { credentialStore }).read()).resolves.toEqual({
      ...source,
      providerModelDiscoveryV1: { version: 1, providers: [], models: [] },
    })
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    expect(credentialStore.set).not.toHaveBeenCalled()
  })

  test('persists non-empty sanitized provider discovery without retaining transport secrets', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-provider-discovery-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const discoveryInput = {
      version: 1,
      providers: [
        {
          providerInstallationId: 'installation-1',
          strategy: 'builtin',
          lastSyncState: 'succeeded',
          completedAt: '2026-09-04T00:00:00.000Z',
          reasonCodes: [],
          endpoint: 'https://provider.example',
        },
      ],
      models: [
        {
          providerInstallationId: 'installation-1',
          providerConnectionId: 'connection-1',
          adapterId: 'adapter-1',
          contractVersion: 1,
          upstreamModel: 'model-1',
          displayLabel: 'Model 1',
          strategy: 'builtin',
          remoteState: 'present',
          missingConfirmationCount: 0,
          supported: true,
          supportDescriptorId: 'support.model-1',
          contractEvidenceRevision: 'revision-1',
          modelConfigId: 'model-config-1',
          apiKey: 'provider-secret',
        },
      ],
    } as const
    const expectedDiscovery = {
      version: 1,
      providers: [
        {
          providerInstallationId: 'installation-1',
          strategy: 'builtin',
          lastSyncState: 'succeeded',
          completedAt: '2026-09-04T00:00:00.000Z',
          reasonCodes: [],
        },
      ],
      models: [
        {
          providerInstallationId: 'installation-1',
          providerConnectionId: 'connection-1',
          adapterId: 'adapter-1',
          contractVersion: 1,
          upstreamModel: 'model-1',
          displayLabel: 'Model 1',
          strategy: 'builtin',
          remoteState: 'present',
          missingConfirmationCount: 0,
          supported: true,
          supportDescriptorId: 'support.model-1',
          contractEvidenceRevision: 'revision-1',
          modelConfigId: 'model-config-1',
        },
      ],
    }

    const store = new VideoToolDataStore(dataPath)
    const updated = await store.transact((data) => ({
      ...data,
      providerModelDiscoveryV1: discoveryInput,
    }))
    const persistedText = await readFile(dataPath, 'utf8')

    expect(updated.providerModelDiscoveryV1).toEqual(expectedDiscovery)
    expect(JSON.parse(persistedText)).toMatchObject({ providerModelDiscoveryV1: expectedDiscovery })
    expect(persistedText).toContain('model-config-1')
    expect(persistedText).not.toContain('https://provider.example')
    expect(persistedText).not.toContain('provider-secret')
    await expect(new VideoToolDataStore(dataPath).read()).resolves.toMatchObject({
      providerModelDiscoveryV1: expectedDiscovery,
    })
  })

  test('recovers a missing safe V4 collection before strict startup reads', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v4-text-library-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const { textLibraryItems: _textLibraryItems, ...source } = createDefaultVideoToolData()
    await writeFile(dataPath, `${JSON.stringify(source, null, 2)}\n`, 'utf8')
    const credentialStore = createCredentialStore()

    const restored = await new VideoToolDataStore(dataPath, { credentialStore }).readStrict()

    expect(restored).toEqual({
      ...source,
      textLibraryItems: [],
      providerModelDiscoveryV1: { version: 1, providers: [], models: [] },
    })
    await expect(readFile(dataPath, 'utf8').then((value) => JSON.parse(value))).resolves.toEqual({
      ...source,
      textLibraryItems: [],
    })
    expect(credentialStore.set).not.toHaveBeenCalled()
  })

  test('preserves a missing safe V4 collection when source validation fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v4-text-library-source-change-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const { textLibraryItems: _textLibraryItems, ...source } = createDefaultVideoToolData()
    const sourceBytes = Buffer.from(JSON.stringify(source, null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)
    const store = new VideoToolDataStore(dataPath)
    const sourceChangeError = new VideoToolDataRecoveryError(
      dataPath,
      'source_changed_during_migration',
      new Error('source changed'),
    )
    const sourceValidation = vi
      .spyOn(
        store as unknown as { assertMigrationSourceUnchanged(sourceBytes: Uint8Array): Promise<void> },
        'assertMigrationSourceUnchanged',
      )
      .mockRejectedValueOnce(sourceChangeError)

    await expect(store.readStrict()).rejects.toBe(sourceChangeError)
    expect(sourceValidation).toHaveBeenCalledOnce()
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
  })

  test.each([null, {}, 'not-an-array'])('fails closed when a V4 text library collection is invalid: %j', async (value) => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v4-text-library-invalid-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = { ...createDefaultVideoToolData(), textLibraryItems: value }
    const sourceBytes = Buffer.from(JSON.stringify(source, null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)

    await expect(new VideoToolDataStore(dataPath).readStrict()).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_v4_source',
    })
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
  })

  test('migrates all object-storage credentials to OS-encrypted storage and hydrates them after restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-credential-migration-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const credentialPath = join(directory, 'credentials.json')
    const headers = '{"Authorization":"Bearer legacy-sts-secret","X-Request-Id":"request-1"}'
    const credentials = {
      accessKeyId: 'legacy-access-key-id',
      accessKeySecret: 'legacy-access-key-secret',
      secretId: 'legacy-secret-id',
      secretKey: 'legacy-secret-key',
      securityToken: 'legacy-security-token',
      stsToken: 'legacy-sts-token',
      stsRequestHeaders: headers,
    }
    const source = createDefaultVideoToolData()
    Object.assign(source.settings.objectStorage, credentials)
    await writeFile(dataPath, JSON.stringify(source, null, 2), 'utf8')
    const credentialStore = new CredentialStore({
      filePath: credentialPath,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
        decryptString: (value) => value.toString('utf8').replace(/^encrypted:/u, ''),
      },
      now: () => '2026-07-28T00:00:00.000Z',
    })

    const migrated = await new VideoToolDataStore(dataPath, { credentialStore }).read()

    expect(migrated.settings.objectStorage).toMatchObject(credentials)
    const persistedData = await readFile(dataPath, 'utf8')
    for (const value of Object.values(credentials)) {
      expect(persistedData).not.toContain(value)
    }
    const persistedObjectStorage = JSON.parse(persistedData).settings.objectStorage
    expect(persistedObjectStorage).not.toHaveProperty('accessKeyId')
    expect(persistedObjectStorage).not.toHaveProperty('accessKeySecret')
    expect(persistedObjectStorage).not.toHaveProperty('secretId')
    expect(persistedObjectStorage).not.toHaveProperty('secretKey')
    expect(persistedObjectStorage).not.toHaveProperty('securityToken')
    expect(persistedObjectStorage).not.toHaveProperty('stsToken')
    expect(persistedObjectStorage.stsRequestHeaders).toBe('')
    const persistedCredentials = await readFile(credentialPath, 'utf8')
    for (const value of Object.values(credentials)) {
      expect(persistedCredentials).not.toContain(value)
    }
    expect(await credentialStore.get(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(
      objectStorageCredentialDocument(credentials),
    )

    const restarted = await new VideoToolDataStore(dataPath, { credentialStore }).read()
    expect(restarted.settings.objectStorage).toMatchObject(credentials)
  })

  test('keeps plaintext credential source bytes recoverable when OS encryption is unavailable', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-credential-failure-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = createDefaultVideoToolData()
    source.settings.objectStorage.accessKeySecret = 'recoverable-access-key-secret'
    source.settings.objectStorage.securityToken = 'recoverable-security-token'
    source.settings.objectStorage.stsRequestHeaders = '{"Authorization":"Bearer recoverable-secret"}'
    const sourceBytes = Buffer.from(JSON.stringify(source, null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)
    const credentialStore = createCredentialStore()
    credentialStore.set.mockRejectedValueOnce(new Error('encryption_unavailable'))

    await expect(new VideoToolDataStore(dataPath, { credentialStore }).read()).rejects.toMatchObject({
      reason: 'credential_migration_failed',
    })
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    expect(credentialStore.values.size).toBe(0)
  })

  test('restores encrypted credentials and does not overwrite a V4 source changed during migration', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-credential-race-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = createDefaultVideoToolData()
    source.settings.objectStorage.accessKeySecret = 'original-access-key-secret'
    source.settings.objectStorage.stsRequestHeaders = '{"Authorization":"Bearer original-secret"}'
    await writeFile(dataPath, JSON.stringify(source), 'utf8')
    const replacement = createDefaultVideoToolData()
    replacement.settings.objectStorage.accessKeySecret = 'replacement-access-key-secret'
    replacement.settings.objectStorage.stsRequestHeaders = '{"Authorization":"Bearer replacement-secret"}'
    const replacementBytes = Buffer.from(JSON.stringify(replacement, null, 2), 'utf8')
    const credentialStore = createCredentialStore()
    credentialStore.set.mockImplementationOnce(async (credentialId: string, value: string) => {
      credentialStore.values.set(credentialId, value)
      await writeFile(dataPath, replacementBytes)
    })

    await expect(new VideoToolDataStore(dataPath, { credentialStore }).read()).rejects.toMatchObject({
      reason: 'source_changed_during_migration',
    })
    await expect(readFile(dataPath)).resolves.toEqual(replacementBytes)
    expect(credentialStore.values.has(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(false)
    expect(credentialStore.delete).toHaveBeenCalledWith(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)
  })

  test('restores the previous encrypted credentials when migration JSON publication fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-credential-migration-rollback-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const previousCredentials = {
      accessKeyId: 'previous-access-key-id',
      accessKeySecret: 'previous-access-key-secret',
    }
    const nextCredentials = {
      accessKeyId: 'next-access-key-id',
      accessKeySecret: 'next-access-key-secret',
      securityToken: 'next-security-token',
    }
    const source = createDefaultVideoToolData()
    Object.assign(source.settings.objectStorage, nextCredentials)
    const sourceBytes = Buffer.from(JSON.stringify(source, null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)
    const credentialStore = createCredentialStore()
    credentialStore.values.set(
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      objectStorageCredentialDocument(previousCredentials),
    )
    const publishFailure = new Error('migration publication failed')
    vi.spyOn(atomicJson, 'atomicWriteJson').mockRejectedValueOnce(publishFailure)

    await expect(new VideoToolDataStore(dataPath, { credentialStore }).read()).rejects.toBe(publishFailure)

    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    expect(credentialStore.set).toHaveBeenNthCalledWith(
      1,
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      objectStorageCredentialDocument(nextCredentials),
    )
    expect(credentialStore.set).toHaveBeenNthCalledWith(
      2,
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      objectStorageCredentialDocument(previousCredentials),
    )
    expect(credentialStore.values.get(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(
      objectStorageCredentialDocument(previousCredentials),
    )
  })

  test('persists credential mutations only in secure storage and supports explicit clearing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-credential-update-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const credentialStore = createCredentialStore()
    const store = new VideoToolDataStore(dataPath, { credentialStore })
    const headers = '{"Authorization":"Bearer current-secret"}'
    const credentials = {
      accessKeyId: 'current-access-key-id',
      accessKeySecret: 'current-access-key-secret',
      securityToken: 'current-security-token',
      stsRequestHeaders: headers,
    }

    const updated = await store.transact((data) => ({
      ...data,
      settings: {
        ...data.settings,
        objectStorage: { ...data.settings.objectStorage, ...credentials },
      },
    }))

    expect(updated.settings.objectStorage).toMatchObject(credentials)
    expect(credentialStore.values.get(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(
      objectStorageCredentialDocument(credentials),
    )
    const persistedData = await readFile(dataPath, 'utf8')
    expect(persistedData).not.toContain('current-secret')
    expect(persistedData).not.toContain('current-access-key-id')
    expect(persistedData).not.toContain('current-access-key-secret')
    expect(persistedData).not.toContain('current-security-token')

    credentialStore.set.mockClear()
    await store.transact((data) => ({
      ...data,
      settings: { ...data.settings, interfaceLanguage: 'en' },
    }))
    expect(credentialStore.set).not.toHaveBeenCalled()

    const cleared = await store.transact((data) => ({
      ...data,
      settings: {
        ...data.settings,
        objectStorage: {
          ...data.settings.objectStorage,
          accessKeyId: undefined,
          accessKeySecret: undefined,
          securityToken: undefined,
          stsRequestHeaders: '',
        },
      },
    }))
    expect(cleared.settings.objectStorage.stsRequestHeaders).toBe('')
    expect(cleared.settings.objectStorage.accessKeySecret).toBeUndefined()
    expect(credentialStore.values.get(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(objectStorageCredentialDocument())
    await expect(store.read()).resolves.toMatchObject({
      settings: { objectStorage: { stsRequestHeaders: '' } },
    })
  })

  test('restores the previous encrypted credentials when the data transaction cannot publish', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-credential-rollback-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    await writeFile(dataPath, JSON.stringify(createDefaultVideoToolData()), 'utf8')
    const credentialStore = createCredentialStore()
    const previousCredentials = {
      accessKeySecret: 'previous-access-key-secret',
      stsRequestHeaders: '{"Authorization":"Bearer previous-secret"}',
    }
    const nextCredentials = {
      accessKeySecret: 'next-access-key-secret',
      stsRequestHeaders: '{"Authorization":"Bearer next-secret"}',
    }
    credentialStore.values.set(
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      objectStorageCredentialDocument(previousCredentials),
    )
    const publishFailure = new Error('data publication failed')
    vi.spyOn(atomicJson, 'atomicWriteJson').mockRejectedValueOnce(publishFailure)

    const store = new VideoToolDataStore(dataPath, { credentialStore })
    await expect(store.read()).resolves.toMatchObject({
      settings: { objectStorage: previousCredentials },
    })
    await expect(
      store.transact((data) => ({
        ...data,
        settings: {
          ...data.settings,
          objectStorage: { ...data.settings.objectStorage, ...nextCredentials },
        },
      })),
    ).rejects.toBe(publishFailure)

    expect(credentialStore.set).toHaveBeenNthCalledWith(
      1,
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      objectStorageCredentialDocument(nextCredentials),
    )
    expect(credentialStore.set).toHaveBeenNthCalledWith(
      2,
      OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID,
      objectStorageCredentialDocument(previousCredentials),
    )
    expect(credentialStore.values.get(OBJECT_STORAGE_CREDENTIALS_CREDENTIAL_ID)).toBe(
      objectStorageCredentialDocument(previousCredentials),
    )
    expect(await readFile(dataPath, 'utf8')).not.toContain('next-secret')
    expect(await readFile(dataPath, 'utf8')).not.toContain('next-access-key-secret')
  })

  test('migrates V3 business data without importing legacy providers or credentials', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v3-credentials-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = createLegacyV3Data()
    source.settings.providers.hoodmagic.apiKey = ' hood-secret '
    source.settings.providers.volcengine.apiKey = '   '
    const sourceBytes = Buffer.from(JSON.stringify(source, null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)
    const credentialStore = createCredentialStore()

    const migrated = await new VideoToolDataStore(dataPath, { credentialStore }).read()

    expect(credentialStore.set).not.toHaveBeenCalled()
    expect(migrated.version).toBe(4)
    expect(migrated.mediaProviderProfiles).toEqual([])
    expect(migrated.settings).not.toHaveProperty('providers')
    expect(JSON.stringify(JSON.parse(await readFile(dataPath, 'utf8')))).not.toContain('hood-secret')
  })

  test('retries idempotently after a V4 JSON publication failure without duplicating catalog entries', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v3-publication-failure-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = createLegacyV3Data()
    source.settings.providers.hoodmagic.apiKey = 'retry-secret'
    const sourceBytes = Buffer.from(JSON.stringify(source, null, 2), 'utf8')
    await writeFile(dataPath, sourceBytes)
    const credentialStore = createCredentialStore()
    const originalAtomicWrite = atomicJson.atomicWriteJson.bind(atomicJson)
    const publishFailure = new Error('catalog publication unavailable')
    let failed = false
    vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (targetPath, value) => {
      if (targetPath === dataPath && !failed) {
        failed = true
        throw publishFailure
      }
      return originalAtomicWrite(targetPath, value)
    })
    const store = new VideoToolDataStore(dataPath, { credentialStore })

    await expect(store.read()).rejects.toBe(publishFailure)
    await expect(readFile(dataPath)).resolves.toEqual(sourceBytes)
    const migrated = await store.read()
    const persistedBytes = await readFile(dataPath)
    const repeated = await store.read()

    expect(credentialStore.set).not.toHaveBeenCalled()
    expect(migrated.mediaProviderProfiles).toEqual([])
    expect(repeated).toEqual(migrated)
    await expect(readFile(dataPath)).resolves.toEqual(persistedBytes)
  })

  test('repairs a complete pre-usage V3 document once and persists deterministic usage', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v3-usage-repair-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = {
      ...createLegacyV3Data(),
      tasks: [
        {
          id: 'legacy-video-task',
          provider: 'volcengine' as const,
          status: 'succeeded' as const,
          model: 'opaque-video-model',
          usage: { completionTokens: 108900, totalTokens: 108900 },
          createdAt: '2026-07-17T00:00:00.000Z',
          updatedAt: '2026-07-17T00:00:05.000Z',
          completedAt: '2026-07-17T00:00:05.000Z',
        },
      ],
      usageRecords: [],
    }
    await writeFile(dataPath, JSON.stringify(source, null, 2), 'utf8')
    const store = new VideoToolDataStore(dataPath)

    const first = await store.read()
    const firstBytes = await readFile(dataPath)
    const second = await store.read()

    expect(first.usageRecords).toEqual([
      expect.objectContaining({
        id: 'usage:video:legacy-video-task',
        completionTokens: 108900,
        tokenAccuracy: 'exact',
      }),
    ])
    expect(second).toEqual(first)
    await expect(readFile(dataPath)).resolves.toEqual(firstBytes)
    expect(JSON.parse(firstBytes.toString('utf8')).usageRecords).toEqual(first.usageRecords)
  })

  test('fails closed when a transaction mutator drops a required V3 collection', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-v3-incomplete-mutation-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const store = new VideoToolDataStore(dataPath)
    const initial = await store.read()
    const beforeBytes = await readFile(dataPath)

    await expect(
      store.transact((data) => {
        const { imageArtifacts: _imageArtifacts, ...incomplete } = data
        return incomplete as typeof data
      }),
    ).rejects.toThrow(TypeError)
    expect(initial.version).toBe(4)
    await expect(readFile(dataPath)).resolves.toEqual(beforeBytes)
  })

  test('keeps damaged JSON untouched while returning a safe default in memory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-damaged-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const damagedText = '{ "version": 1, "projects": ['
    await writeFile(dataPath, damagedText, 'utf8')

    await expect(new VideoToolDataStore(dataPath).read()).resolves.toMatchObject({
      version: 4,
      folders: [],
      workspaceItems: [],
    })

    await expect(readFile(dataPath, 'utf8')).resolves.toBe(damagedText)
    await expect(readFile(join(directory, 'data.v1.backup.json'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  test('rejects the first mutation after reading damaged JSON and preserves the original bytes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-damaged-mutation-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const damagedBytes = Buffer.from('{ "version": 1, "projects": [\r\n', 'utf8')
    await writeFile(dataPath, damagedBytes)
    const store = new VideoToolDataStore(dataPath)
    await expect(store.read()).resolves.toMatchObject({ version: 4 })
    const mutator = vi.fn((data) => ({
      ...data,
      settings: { ...data.settings, interfaceLanguage: 'en' as const },
    }))

    await expect(store.transact(mutator)).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_json',
    })

    expect(mutator).not.toHaveBeenCalled()
    expect(await readFile(dataPath)).toEqual(damagedBytes)
  })

  test('strict recovery reads reject damaged JSON while public reads return the fallback', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-damaged-strict-read-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const damagedBytes = Buffer.from('{ "version": 2, "workspaceItems": [\r\n', 'utf8')
    await writeFile(dataPath, damagedBytes)
    const store = new VideoToolDataStore(dataPath)

    await expect(store.read()).resolves.toMatchObject({ version: 4, workspaceItems: [] })
    await expect(store.readStrict()).rejects.toMatchObject({
      name: 'VideoToolDataRecoveryError',
      reason: 'invalid_json',
    })
    await expect(readFile(dataPath)).resolves.toEqual(damagedBytes)
  })

  test('propagates a v1 migration write failure without pretending the store is empty', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-read-failure-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const legacy = createLegacyV1Data()
    const originalContents = JSON.stringify(legacy, null, 2)
    await writeFile(dataPath, originalContents, 'utf8')
    const migrationFailure = new Error('migration write temporarily unavailable')
    const originalAtomicWrite = atomicJson.atomicWriteJson.bind(atomicJson)
    let failed = false
    vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (targetPath, value) => {
      if (targetPath === dataPath && !failed) {
        failed = true
        throw migrationFailure
      }
      return originalAtomicWrite(targetPath, value)
    })

    await expect(new VideoToolDataStore(dataPath).read()).rejects.toBe(migrationFailure)
    await expect(readFile(dataPath, 'utf8')).resolves.toBe(originalContents)
  })

  test('does not overwrite legacy projects from default state when migration fails inside transact', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-transact-failure-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const legacy = createLegacyV1Data()
    const originalContents = JSON.stringify(legacy, null, 2)
    await writeFile(dataPath, originalContents, 'utf8')
    const migrationFailure = new Error('migration write failed before transaction')
    const originalAtomicWrite = atomicJson.atomicWriteJson.bind(atomicJson)
    let failed = false
    vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (targetPath, value) => {
      if (targetPath === dataPath && !failed) {
        failed = true
        throw migrationFailure
      }
      return originalAtomicWrite(targetPath, value)
    })

    const store = new VideoToolDataStore(dataPath)
    await expect(
      store.transact((data) => ({
        ...data,
        settings: { ...data.settings, interfaceLanguage: 'en' },
      })),
    ).rejects.toBe(migrationFailure)
    await expect(readFile(dataPath, 'utf8')).resolves.toBe(originalContents)
  })

  test('publishes V5 provider configuration only after fan-out preparation, rolls it back on failure, and is idempotent after restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-provider-v5-migration-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const source = createDefaultVideoToolData()
    const { providerConfigurationV5: _providerConfigurationV5, ...v4Source } = source
    const originalContents = JSON.stringify(v4Source, null, 2)
    await writeFile(dataPath, originalContents, 'utf8')

    const events: string[] = []
    const migration = {
      prepare: vi.fn(async (data) => {
        events.push('prepare')
        expect(data.providerConfigurationV5).toBeDefined()
        expect(await readFile(dataPath, 'utf8')).toBe(originalContents)
        return {
          rollback: async () => {
            events.push('rollback')
          },
        }
      }),
    }
    const writeFailure = new Error('provider configuration publication failed')
    const originalAtomicWrite = atomicJson.atomicWriteJson.bind(atomicJson)
    const writeSpy = vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (targetPath, value) => {
      if (targetPath === dataPath) throw writeFailure
      return originalAtomicWrite(targetPath, value)
    })

    await expect(
      new VideoToolDataStore(dataPath, {
        providerConfigurationV5CredentialMigration: migration,
      }).read(),
    ).rejects.toBe(writeFailure)
    expect(events).toEqual(['prepare', 'rollback'])
    await expect(readFile(dataPath, 'utf8')).resolves.toBe(originalContents)

    writeSpy.mockRestore()
    const migrated = await new VideoToolDataStore(dataPath, {
      providerConfigurationV5CredentialMigration: migration,
    }).read()
    expect(migrated.providerConfigurationV5).toBeDefined()
    expect(events).toEqual(['prepare', 'rollback', 'prepare'])
    const persisted = await readFile(dataPath, 'utf8')
    expect(persisted).not.toContain('credentialBindingId')

    await expect(
      new VideoToolDataStore(dataPath, {
        providerConfigurationV5CredentialMigration: migration,
      }).read(),
    ).resolves.toMatchObject({ version: 4 })
    expect(migration.prepare).toHaveBeenCalledTimes(2)
  })
})

describe('VideoToolDataStore canvas workflow ownership', () => {
  test('resolves only canvas items to their durable workflow owner', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-canvas-owner-'))
    temporaryDirectories.push(directory)
    const store = new VideoToolDataStore(join(directory, 'data.json'))
    await store.transact((data) => ({
      ...data,
      workspaceItems: [
        {
          id: 'canvas-migrated',
          kind: 'canvas' as const,
          title: 'Migrated canvas',
          workflowOwnerId: 'legacy-project',
          createdAt: '2026-07-12T09:00:00.000Z',
          updatedAt: '2026-07-12T09:00:00.000Z',
          sortOrder: 0,
        },
        {
          id: 'chat-1',
          kind: 'chat' as const,
          title: 'Chat',
          createdAt: '2026-07-12T09:01:00.000Z',
          updatedAt: '2026-07-12T09:01:00.000Z',
          sortOrder: 1,
          taskIds: [],
        },
      ],
      activeWorkspaceItem: { id: 'canvas-migrated', kind: 'canvas' as const },
    }))

    await expect(store.getCanvasWorkflowOwner('canvas-migrated')).resolves.toBe('legacy-project')
    await expect(store.getCanvasWorkflowOwner('chat-1')).rejects.toMatchObject({
      name: 'VideoCanvasItemNotFoundError',
      itemId: 'chat-1',
    })
  })

  test('maps a newly created legacy project folder to its default Canvas owner', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-project-owner-'))
    temporaryDirectories.push(directory)
    const store = new VideoToolDataStore(join(directory, 'data.json'))
    const created = await store.transact((data) => createVideoProject(data, 'Compat project').data)
    const folderId = created.folders[0]!.id
    const canvas = created.workspaceItems.find((item) => item.kind === 'canvas')
    expect(canvas?.workflowOwnerId).toBe(canvas?.id)

    await expect(store.getLegacyPrimaryWorkflowOwner(folderId)).resolves.toBe(canvas?.workflowOwnerId)
  })

  test('keeps a migrated project ID as its legacy primary workflow owner', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-store-migrated-owner-'))
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    await writeFile(dataPath, JSON.stringify(createLegacyV1Data(), null, 2), 'utf8')
    const store = new VideoToolDataStore(dataPath)
    await store.read()

    await expect(store.getLegacyPrimaryWorkflowOwner('project-legacy')).resolves.toBe('project-legacy')
  })
})
