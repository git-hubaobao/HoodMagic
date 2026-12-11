import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

import {
  createAcceptedGenerationRun,
  type GenerationArtifact,
  type GenerationRun,
  type MediaKind,
} from '@hoodmagic/generation-core'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { JsonGenerationStore } from '../JsonGenerationStore'
import { bootstrapSqliteGenerationStorage, rollbackSqliteGenerationStorage } from './GenerationStorageBootstrap'

const workerBundle = vi.hoisted(() => ({ directory: '' }))

vi.mock('./GenerationStorageBootstrapWorker?nodeWorker', async () => {
  const [{ mkdirSync, mkdtempSync }, { join: joinPath, resolve: resolvePath }, { Worker }, { build }] =
    await Promise.all([import('node:fs'), import('node:path'), import('node:worker_threads'), import('vite')])
  const temporaryDirectory = resolvePath(process.cwd(), '..', '..', 'tmp')
  mkdirSync(temporaryDirectory, { recursive: true })
  workerBundle.directory = mkdtempSync(joinPath(temporaryDirectory, 'hoodmagic-generation-bootstrap-bundle-'))
  // Keep the native loader at its installed package path, even though the
  // temporary worker bundle lives outside this app's node_modules ancestry.
  const sharpModuleUrl = pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      emptyOutDir: true,
      outDir: workerBundle.directory,
      rollupOptions: {
        input: resolve(__dirname, 'GenerationStorageBootstrapWorker.ts'),
        external: ['sharp'],
        output: { entryFileNames: 'worker.mjs', paths: { sharp: sharpModuleUrl } },
      },
      ssr: true,
      target: 'node24',
    },
    ssr: { noExternal: true, target: 'node' },
  })
  const workerUrl = pathToFileURL(joinPath(workerBundle.directory, 'worker.mjs'))
  return {
    default: (options: ConstructorParameters<typeof Worker>[1]) => new Worker(workerUrl, options),
  }
})

const directories: string[] = []
const testTemporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')

afterAll(async () => {
  if (workerBundle.directory) await rm(workerBundle.directory, { recursive: true, force: true })
})

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')
const bytesSha256 = (value: Uint8Array): string => createHash('sha256').update(value).digest('hex')

const completedRun = (
  mediaKind: MediaKind,
  runId: string,
  artifactId: string,
  submissionSequence: number,
): GenerationRun => {
  const accepted = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${runId}`,
      workflowId: 'workflow-controlled-media',
      nodeId: `node-${mediaKind}`,
      mediaKind,
      inputSnapshot: { prompt: `bootstrap ${mediaKind}` },
      configurationSnapshot: { model: `${mediaKind}-model` },
      submittedBy: 'recovery',
      expectedNodeRevision: 1,
    },
    submissionSequence,
    {
      clock: { now: () => '2026-07-30T01:00:00.000Z' },
      ids: { nextId: () => runId },
    },
  )
  return Object.freeze({
    ...accepted,
    status: 'succeeded',
    revision: 1,
    artifactIds: Object.freeze([artifactId]),
    updatedAt: '2026-07-30T01:00:01.000Z',
    completedAt: '2026-07-30T01:00:01.000Z',
  })
}

const controlledArtifact = (input: {
  run: GenerationRun
  id: string
  url: string
  contentHash: string
  sizeBytes: number
}): GenerationArtifact =>
  Object.freeze({
    id: input.id,
    runId: input.run.id,
    workflowId: input.run.workflowId,
    nodeId: input.run.nodeId,
    mediaKind: input.run.mediaKind,
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: Object.freeze({ kind: 'controlled_local' as const, url: input.url }),
    contentIdentity: input.run.mediaKind === 'text' ? input.contentHash : `sha256:${input.contentHash}`,
    metadata: Object.freeze({ sizeBytes: input.sizeBytes, sha256: input.contentHash }),
    createdAt: '2026-07-30T01:00:01.000Z',
    remoteAssetLinks: Object.freeze([]),
  })

describe('bootstrapSqliteGenerationStorage', () => {
  it('activates an empty legacy directory with one durable empty backup and a valid SQLite pointer', async () => {
    await mkdir(testTemporaryRoot, { recursive: true })
    const root = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-generation-bootstrap-empty-'))
    directories.push(root)

    const first = await bootstrapSqliteGenerationStorage(root)
    const second = await bootstrapSqliteGenerationStorage(root)
    const manifest = JSON.parse(await readFile(join(first.backupRoot, 'manifest.json'), 'utf8')) as {
      entries?: unknown
      migrationId?: unknown
    }

    expect(second).toEqual(first)
    expect(manifest).toMatchObject({ migrationId: first.migrationId, entries: [] })
    expect(await readdir(join(root, 'generation-v2'))).toEqual([])
    expect(await readdir(join(root, 'generation-storage', 'legacy-backups'))).toEqual([first.migrationId])
    const database = new DatabaseSync(first.databasePath)
    try {
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 0 })
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'ready' })
      expect(database.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    } finally {
      database.close()
    }
  })

  it('migrates a real legacy JSON store in the worker and makes restart idempotent', async () => {
    await mkdir(testTemporaryRoot, { recursive: true })
    const root = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-generation-bootstrap-'))
    directories.push(root)
    const legacy = new JsonGenerationStore(root)
    const run = createAcceptedGenerationRun(
      {
        type: 'start_generation',
        commandId: 'command-bootstrap',
        workflowId: 'workflow-bootstrap',
        nodeId: 'node-bootstrap',
        mediaKind: 'text',
        inputSnapshot: { prompt: 'bootstrap' },
        configurationSnapshot: { model: 'text-model' },
        submittedBy: 'user',
        expectedNodeRevision: 1,
      },
      1,
      {
        clock: { now: () => '2026-07-30T00:00:00.000Z' },
        ids: { nextId: () => 'run-bootstrap' },
      },
    )
    await legacy.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    const legacyPath = join(root, 'generation-v2', `${encodeURIComponent(run.workflowId)}.json`)
    const before = await readFile(legacyPath, 'utf8')

    const first = await bootstrapSqliteGenerationStorage(root)
    const second = await bootstrapSqliteGenerationStorage(root)
    const rollback = await rollbackSqliteGenerationStorage(root)
    const reactivated = await bootstrapSqliteGenerationStorage(root)

    expect(second).toEqual(first)
    expect(rollback).toMatchObject({
      store: 'legacy_with_sqlite_projection',
      sqliteProjection: { databasePath: first.databasePath, readOnly: true },
    })
    expect(reactivated).toMatchObject({
      store: 'sqlite',
      databasePath: first.databasePath,
    })
    expect(sha256(await readFile(legacyPath, 'utf8'))).toBe(sha256(before))
    const database = new DatabaseSync(first.databasePath)
    try {
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 1 })
      expect(database.prepare('SELECT id, workflow_id FROM generation_runs').get()).toEqual({
        id: run.id,
        workflow_id: run.workflowId,
      })
      expect(database.prepare('SELECT state FROM migration_runs').get()).toEqual({ state: 'ready' })
      expect(database.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    } finally {
      database.close()
    }
  })

  it('migrates real indexed image, video, audio and content-addressed text files without quarantine', async () => {
    await mkdir(testTemporaryRoot, { recursive: true })
    const root = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-generation-bootstrap-media-'))
    directories.push(root)
    const imageId = '22222222-2222-4222-8222-222222222222'
    const videoTaskId = 'video-task-bootstrap'
    const audioId = 'audio-artifact-bootstrap'
    const textBytes = Buffer.from('text content persisted outside the JSON generation document', 'utf8')
    const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const videoBytes = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])
    const audioBytes = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0])
    const imageHash = bytesSha256(imageBytes)
    const videoHash = bytesSha256(videoBytes)
    const audioHash = bytesSha256(audioBytes)
    const textHash = bytesSha256(textBytes)
    const imagePath = join(root, 'generated-results', 'images', `${imageId}.png`)
    const videoPath = join(root, 'generated-results', 'videos', `${videoTaskId}.mp4`)
    const audioFileName = `${audioHash}.mp3`
    const audioPath = join(root, 'generated-results', 'audio', 'content', audioFileName)
    const textPath = join(root, 'generation-v2', 'text-content', `${textHash}.txt`)
    await Promise.all([
      mkdir(join(root, 'generated-results', 'images'), { recursive: true }),
      mkdir(join(root, 'generated-results', 'videos'), { recursive: true }),
      mkdir(join(root, 'generated-results', 'audio', 'content'), { recursive: true }),
      mkdir(join(root, 'generated-results', 'audio', 'manifests'), { recursive: true }),
      mkdir(join(root, 'generation-v2', 'text-content'), { recursive: true }),
    ])
    await Promise.all([
      writeFile(imagePath, imageBytes),
      writeFile(videoPath, videoBytes),
      writeFile(audioPath, audioBytes),
      writeFile(textPath, textBytes),
    ])

    const imageRun = completedRun('image', 'run-image-bootstrap', imageId, 1)
    const videoRun = completedRun('video', 'run-video-bootstrap', 'video-artifact-bootstrap', 2)
    const audioRun = completedRun('audio', 'run-audio-bootstrap', audioId, 3)
    const textRun = completedRun('text', 'run-text-bootstrap', 'text-artifact-bootstrap', 4)
    const projections = [
      [
        imageRun,
        controlledArtifact({
          run: imageRun,
          id: imageId,
          url: `hoodmagic-image://artifact/${imageId}`,
          contentHash: imageHash,
          sizeBytes: imageBytes.byteLength,
        }),
      ],
      [
        videoRun,
        controlledArtifact({
          run: videoRun,
          id: 'video-artifact-bootstrap',
          url: `hoodmagic-media://artifact/${videoTaskId}`,
          contentHash: videoHash,
          sizeBytes: videoBytes.byteLength,
        }),
      ],
      [
        audioRun,
        controlledArtifact({
          run: audioRun,
          id: audioId,
          url: `hoodmagic-media://artifact/${audioId}`,
          contentHash: audioHash,
          sizeBytes: audioBytes.byteLength,
        }),
      ],
      [
        textRun,
        controlledArtifact({
          run: textRun,
          id: 'text-artifact-bootstrap',
          url: `hoodmagic-text://content/${textHash}`,
          contentHash: textHash,
          sizeBytes: textBytes.byteLength,
        }),
      ],
    ] as const
    const legacy = new JsonGenerationStore(root)
    for (const [run, artifact] of projections) await legacy.adoptReadOnlyProjection(run, [artifact])
    await Promise.all([
      writeFile(
        join(root, 'data.json'),
        JSON.stringify({
          imageArtifacts: [
            {
              id: imageId,
              fileUrl: `hoodmagic-image://artifact/${imageId}`,
              filePath: imagePath,
              contentHash: imageHash,
            },
          ],
          tasks: [
            {
              id: videoTaskId,
              localFileUrl: `hoodmagic-media://artifact/${videoTaskId}`,
              localFilePath: videoPath,
            },
          ],
          assetCache: { items: [] },
        }),
      ),
      writeFile(
        join(root, 'generated-results', 'audio', 'manifests', `${audioId}.json`),
        JSON.stringify({
          schemaVersion: 1,
          id: audioId,
          runId: audioRun.id,
          fileName: audioFileName,
          contentHash: audioHash,
        }),
      ),
    ])

    const pointer = await bootstrapSqliteGenerationStorage(root)
    const database = new DatabaseSync(pointer.databasePath)
    try {
      expect(database.prepare('SELECT COUNT(*) AS count FROM generation_runs').get()).toEqual({ count: 4 })
      expect(database.prepare('SELECT COUNT(*) AS count FROM artifacts').get()).toEqual({ count: 4 })
      expect(database.prepare('SELECT COUNT(*) AS count FROM migration_quarantine').get()).toEqual({ count: 0 })
      expect(database.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    } finally {
      database.close()
    }
  })
})
