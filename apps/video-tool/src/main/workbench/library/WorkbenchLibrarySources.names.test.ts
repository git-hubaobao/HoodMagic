import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow, type VideoTask, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { libraryName } from '../../../shared/workbench/libraryValidation'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { SqliteGenerationWorkerStore } from '../../features/generation/sqlite/SqliteGenerationWorkerStore'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { ManagedContentStore, managedContentUrl } from './ManagedContentStore'
import { WorkbenchLibrarySources } from './WorkbenchLibrarySources'

const workerBundle = vi.hoisted(() => ({ directory: '' }))

vi.mock('../../features/generation/sqlite/SqliteGenerationWorker?nodeWorker', async () => {
  const [{ mkdirSync, mkdtempSync }, { pathToFileURL }, { Worker }, { build }] = await Promise.all([
    import('node:fs'),
    import('node:url'),
    import('node:worker_threads'),
    import('vite'),
  ])
  const temporary = resolve(process.cwd(), '..', '..', 'tmp')
  mkdirSync(temporary, { recursive: true })
  workerBundle.directory = mkdtempSync(join(temporary, 'library-source-names-worker-'))
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      emptyOutDir: true,
      outDir: workerBundle.directory,
      rollupOptions: {
        input: resolve(__dirname, '../../features/generation/sqlite/SqliteGenerationWorker.ts'),
        // Keep sharp beside its platform-specific native dependencies when the worker runs under tmp.
        external: ['sharp'],
        output: {
          entryFileNames: 'worker.mjs',
          paths: { sharp: pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href },
        },
      },
      ssr: true,
      target: 'node24',
    },
    ssr: { noExternal: true, target: 'node' },
  })
  const workerUrl = pathToFileURL(join(workerBundle.directory, 'worker.mjs'))
  return { default: (options: ConstructorParameters<typeof Worker>[1]) => new Worker(workerUrl, options) }
})

const cleanups: (() => Promise<void>)[] = []
const now = '2026-10-05T11:00:00.000Z'
const local = { kind: 'local' as const }
const kinds = ['sqlite', 'worker'] as const
const prompts = [
  [
    'reference',
    'VIDEO_RECIPE_REFERENCE\n保留原始指令、参数与参考顺序；主视频是第二个视频，不是输出。',
    'VIDEO_RECIPE_REFERENCE 保留原始指令、参数与参考顺序；主视频是第二个视频，不是输出。',
  ],
  [
    'edit',
    'VIDEO_RECIPE_EDIT\n保留原始指令、参数与参考顺序；主视频是第二个视频，不是输出。',
    'VIDEO_RECIPE_EDIT 保留原始指令、参数与参考顺序；主视频是第二个视频，不是输出。',
  ],
  [
    'extend',
    'VIDEO_RECIPE_EXTEND\n保留原始指令、参数与参考顺序；主视频是第二个视频，不是输出。',
    'VIDEO_RECIPE_EXTEND 保留原始指令、参数与参考顺序；主视频是第二个视频，不是输出。',
  ],
  ['controls', ' \u001bHello\u0000\tworld\r\nscene\u007f ', 'Hello world scene'],
  ['long', `${'长'.repeat(130)}\nkeep this exact historical tail`, '长'.repeat(120)],
  ['empty', '\u0000\u001f \n\r\t\u007f', 'Video task-empty'],
  ['unicode', 'Cafe\u0301\u2028scene\u2029next', 'Café scene next'],
] as const

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

afterAll(async () => {
  if (workerBundle.directory) await rm(workerBundle.directory, { recursive: true, force: true })
})

async function fixture(kind: (typeof kinds)[number]) {
  const temporary = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(temporary, { recursive: true })
  const directory = await mkdtemp(join(temporary, 'library-source-names-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const databasePath = join(directory, 'generation-runtime.sqlite')
  const data = createDefaultVideoToolData()
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('source-name-canvas'),
    nodes: [
      {
        id: 'video-1',
        type: 'video_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Video',
          prompt: prompts[0][1],
          model: 'doubao-seedance-2-5-260628',
          provider: 'volcengine',
          resolution: '720p',
          ratio: '16:9',
          duration: -1,
          generateAudio: false,
          enableWebSearch: false,
          watermark: false,
          returnLastFrame: false,
        },
      },
    ],
    edges: [],
  }
  const open = () => {
    const store =
      kind === 'sqlite'
        ? new SqliteGenerationRepository(databasePath, { now: () => now })
        : new SqliteGenerationWorkerStore(databasePath)
    const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow: async () => workflow })
    cleanups.push(async () => {
      await host.dispose()
    })
    const managed = new ManagedContentStore(directory, store)
    const sources = new WorkbenchLibrarySources({
      dataDirectory: directory,
      store,
      managed,
      readData: async () => data,
      listCloudConnections: async () => [],
      listControlledArtifacts: async () => [...(await store.listControlledArtifacts())],
      getTextItem: async (id) => data.textLibraryItems?.find((item) => item.id === id),
    })
    return { store, host, managed, sources }
  }
  return { ...open(), directory, data, workflow, open }
}

async function seedOriginals(f: Awaited<ReturnType<typeof fixture>>) {
  const original = join(f.directory, 'original.mp4')
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=160x90:d=0.2',
        '-pix_fmt',
        'yuv420p',
        '-n',
        original,
      ],
      { windowsHide: true, stdio: 'ignore', shell: false },
    )
    child.once('error', reject)
    child.once('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error('Original video fixture failed.'))))
  })
  const bytes = await readFile(original)
  const { content } = await f.managed.importFile(original)
  f.data.tasks = prompts.map(
    ([mode, prompt]): VideoTask => ({
      id: `task-${mode}`,
      conversationId: 'historical-chat',
      provider: 'volcengine',
      model: 'doubao-seedance-2-5-260628',
      status: 'succeeded',
      createdAt: now,
      updatedAt: now,
      prompt,
      localFilePath: original,
      localFileUrl: `hoodmagic-media://video/task-${mode}.mp4`,
      acceptedRecipe: {
        version: 1,
        inputSnapshot: {
          prompt,
          references: [
            {
              source: { kind: 'asset', assetId: 'chat-input-retained-video' },
              mediaKind: 'video',
              role: 'reference_video',
              order: 1,
              contentHash: content.sha256,
            },
          ],
        },
        configurationSnapshot: {
          generationMode: mode === 'edit' || mode === 'extend' ? mode : 'reference',
          duration: -1,
          generateAudio: false,
          seed: 0,
        },
      },
    }),
  )
  const nativePath = join(f.directory, 'local-assets', 'chat-result-inputs', 'target', 'native-video.mp4')
  await mkdir(join(nativePath, '..'), { recursive: true })
  await copyFile(original, nativePath)
  f.data.assetCache.items = [
    {
      id: 'chat-input-retained-video',
      name: 'Native input',
      assetType: 'Video',
      status: 'Active',
      libraryKind: 'local',
      assetUrl: managedContentUrl(content.id),
      url: managedContentUrl(content.id),
      localFilePath: nativePath,
      mimeType: content.mimeType,
      sizeBytes: content.sizeBytes,
      contentHash: content.sha256,
      localAssetOwner: {
        kind: 'canvas_input',
        workspaceItemId: f.workflow.projectId,
        operationId: 'chat-result-transfer:name-regression',
        dependencyKey: 'video:reference:1',
      },
    },
  ]
  const v1 = await f.host.registerTransferredResult({
    commandId: 'transferred-name-regression',
    workflowId: f.workflow.id,
    nodeId: 'video-1',
    mediaKind: 'video',
    inputSnapshot: f.data.tasks[0]!.acceptedRecipe!.inputSnapshot,
    configurationSnapshot: f.data.tasks[0]!.acceptedRecipe!.configurationSnapshot,
    sourceCreatedAt: now,
    sourceIdentity: { kind: 'video_task', taskId: 'task-reference', workspaceItemId: 'historical-chat' },
    artifact: {
      role: 'video_output',
      locator: { kind: 'controlled_local', url: managedContentUrl(content.id) },
      contentIdentity: `sha256:${content.sha256}`,
      metadata: {
        contentId: content.id,
        mimeType: content.mimeType,
        sizeBytes: content.sizeBytes,
        sha256: content.sha256,
      },
    },
  })
  await f.store.workbench({
    type: 'retainContentRoot',
    input: {
      ownerKind: 'project',
      ownerId: f.workflow.projectId,
      referenceId: 'V1-and-native-input',
      contentId: content.id,
    },
  })
  return { original, bytes, nativePath, content, v1 }
}

describe('automatic library video names, without rewriting accepted generation history', () => {
  it.each(kinds)(
    '%s projects multiline/control/long prompts through real SQLite sync and preserves V1, inputs and custom names on reopen',
    async (kind) => {
      const f = await fixture(kind)
      const original = await seedOriginals(f)
      const history = await f.store.readAtomicProjection(f.workflow.id)
      const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
      const data = structuredClone(f.data)
      const workflow = structuredClone(f.workflow)
      const refreshed = await Promise.allSettled(Array.from({ length: 205 }, () => f.sources.sync(true)))
      const failures = refreshed.filter((result) => result.status === 'rejected')
      console.log(
        JSON.stringify({
          kind,
          rejected: failures.length,
          firstError:
            failures[0]?.reason instanceof Error
              ? {
                  name: failures[0].reason.name,
                  code: (failures[0].reason as Error & { code?: string }).code,
                  message: failures[0].reason.message,
                  stack: failures[0].reason.stack,
                }
              : undefined,
        }),
      )
      expect(failures).toHaveLength(0)
      for (const [mode, , title] of prompts) {
        const entry = await f.store.workbench({
          type: 'findSource',
          input: { source: { kind: 'legacy_video_task', taskId: `task-${mode}` } },
        })
        expect(entry?.entry.title).toBe(title)
        expect(libraryName(entry?.entry.title)).toBe(title)
        expect(entry?.entry.title.length).toBeLessThanOrEqual(120)
      }
      expect(f.data).toEqual(data)
      expect(f.workflow).toEqual(workflow)
      expect(await f.store.readAtomicProjection(f.workflow.id)).toEqual(history)
      expect(await f.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
      expect(await readFile(original.original)).toEqual(original.bytes)
      expect(await readFile(original.nativePath)).toEqual(original.bytes)
      expect(
        await f.store.workbench({
          type: 'findSource',
          input: { source: { kind: 'legacy_asset', assetId: 'chat-input-retained-video' } },
        }),
      ).toBeUndefined()
      const entry = await f.store.workbench({
        type: 'findSource',
        input: { source: { kind: 'legacy_video_task', taskId: 'task-reference' } },
      })
      if (!entry) throw new Error('The valid projected video entry is required.')
      await f.store.workbench({
        type: 'mutate',
        input: {
          type: 'rename_entry',
          operationId: 'custom-name',
          entryId: entry.entry.id,
          expectedRevision: entry.entry.revision,
          title: 'My saved video name',
        },
      })
      await f.host.dispose()
      const reopened = f.open()
      await reopened.sources.sync(true)
      await reopened.sources.sync(true)
      expect(
        await reopened.store.workbench({
          type: 'findSource',
          input: { source: { kind: 'legacy_video_task', taskId: 'task-reference' } },
        }),
      ).toMatchObject({ entry: { id: entry.entry.id, title: 'My saved video name' } })
      expect((await reopened.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(prompts.length + 1)
      expect(await reopened.store.readAtomicProjection(f.workflow.id)).toEqual(history)
      expect(await reopened.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
      expect(await readFile((await reopened.managed.resolve(original.content.id)).filePath)).toEqual(original.bytes)
      expect(await readFile(original.nativePath)).toEqual(original.bytes)
      expect(f.data).toEqual(data)
      expect(f.workflow).toEqual(workflow)
      console.log(
        JSON.stringify({
          stage: 'source-name-preservation-after-reopen',
          kind,
          runId: original.v1.runId,
          artifactId: original.v1.artifactId,
          contentId: original.content.id,
          sha256: original.content.sha256,
          sourceData: [workbenchFingerprint(data), workbenchFingerprint(f.data)],
          workflow: [workbenchFingerprint(workflow), workbenchFingerprint(f.workflow)],
          history: [
            workbenchFingerprint(history),
            workbenchFingerprint(await reopened.store.readAtomicProjection(f.workflow.id)),
          ],
          roots: [
            workbenchFingerprint(roots),
            workbenchFingerprint(await reopened.store.workbench({ type: 'listManagedRoots', input: {} })),
          ],
          nativeBytesIdentical: (await readFile(original.nativePath)).equals(original.bytes),
        }),
      )
    },
  )

  it.each(kinds)(
    '%s still rejects invalid manual names and rolls back without normalizing or changing the library entry',
    async (kind) => {
      const f = await fixture(kind)
      const [entry] = await f.store.workbench({
        type: 'syncSources',
        input: {
          sources: [
            {
              source: { kind: 'legacy_video_task', taskId: 'manual-control' },
              contentKind: 'video',
              title: 'Original valid name',
              createdAt: now,
              metadata: { availability: 'unknown', mimeType: 'video/mp4' },
              placements: [{ scope: local }],
            },
          ],
        },
      })
      if (!entry) throw new Error('The valid control entry is required.')
      for (const [index, title] of [
        'Manual\nmultiline',
        'Manual\u0000name',
        'Manual\u007fname',
        '',
        'x'.repeat(241),
      ].entries()) {
        expect(() => libraryName(title)).toThrow()
        await expect(
          f.store.workbench({
            type: 'mutate',
            input: {
              type: 'rename_entry',
              operationId: `invalid-manual-${index}`,
              entryId: entry.entry.id,
              expectedRevision: entry.entry.revision,
              title,
            },
          }),
        ).rejects.toMatchObject({ code: 'invalid_name', name: 'WorkbenchInputError' })
        expect(await f.store.workbench({ type: 'getEntry', input: { entryId: entry.entry.id } })).toEqual(entry)
      }
    },
  )
})
