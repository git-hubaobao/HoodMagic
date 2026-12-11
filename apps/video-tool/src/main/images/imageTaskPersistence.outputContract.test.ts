import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createImageTask, markImageTaskRunning, type ResolvedImageProviderRequest } from '@hoodmagic/image-core'
import { createDefaultVideoToolData, type VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { ImageArtifactStore } from './imageArtifactStore'
import { ImageTaskPersistence } from './imageTaskPersistence'

const projectTemporaryRoot = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))

type ImageOutputFixtureDimensions = Readonly<{
  width: number
  height: number
}>

const returnedLandscapeMismatch: ImageOutputFixtureDimensions = Object.freeze({ width: 1536, height: 1024 })
const returnedPortraitInsufficient: ImageOutputFixtureDimensions = Object.freeze({ width: 768, height: 1024 })

const createDecodablePngFixture = async ({ width, height }: ImageOutputFixtureDimensions): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 14, g: 70, b: 105, alpha: 1 },
    },
  })
    .png()
    .toBuffer()

class MemoryDataStore {
  data: VideoToolData

  constructor(data: VideoToolData) {
    this.data = structuredClone(data)
  }

  async read(): Promise<VideoToolData> {
    return structuredClone(this.data)
  }

  async transact(mutator: (data: VideoToolData) => VideoToolData | Promise<VideoToolData>): Promise<VideoToolData> {
    this.data = structuredClone(await mutator(structuredClone(this.data)))
    return structuredClone(this.data)
  }
}

const reference = {
  source: 'staged_file' as const,
  referenceId: 'reference-portrait',
  name: 'reference-portrait.png',
  mimeType: 'image/png',
  size: 12,
  width: 2,
  height: 2,
  filePath: 'C:\\private\\reference-portrait.png',
}

const mask = {
  source: 'staged_file' as const,
  referenceId: 'mask-portrait',
  name: 'mask-portrait.png',
  mimeType: 'image/png',
  size: 12,
  width: 2,
  height: 2,
  filePath: 'C:\\private\\mask-portrait.png',
}

const createRunningTask = (overrides: Partial<ResolvedImageProviderRequest> = {}) => {
  const request: ResolvedImageProviderRequest = {
    providerProfileId: 'profile-portrait',
    modelConfigId: 'image2-portrait',
    upstreamModel: 'image2-compatible',
    configurationFingerprint: 'frozen-image-output-contract',
    prompt: 'safe test prompt',
    size: '1536x2048',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'workspace-portrait' },
    ...overrides,
  }
  return markImageTaskRunning(createImageTask(request, { taskId: 'task-portrait-2k' }))
}

const createTemporaryArtifactDirectory = async (): Promise<string> => {
  await mkdir(projectTemporaryRoot, { recursive: true })
  return mkdtemp(join(projectTemporaryRoot, 'image-task-output-contract-'))
}

describe('ImageTaskPersistence output contracts', () => {
  it.each(['png', 'jpeg'] as const)(
    'persists per-output evidence across reload for actual %s output',
    async (format) => {
      const directory = await createTemporaryArtifactDirectory()
      try {
        const running = {
          ...createRunningTask(),
          parameterEvidence: {
            version: 1 as const,
            intent: { size: '1536x2048', outputFormat: 'png' },
            frozen: { size: '1536x2048', outputFormat: 'png' },
            sent: { size: '1536x2048', outputFormat: 'png' },
            response: { httpStatus: 200, returnedCount: 1 },
            stage: 'response' as const,
            outputs: [],
          },
        }
        const dataStore = new MemoryDataStore({ ...createDefaultVideoToolData(), imageTasks: [running] })
        const artifactStore = new ImageArtifactStore({ directory })
        const persistence = new ImageTaskPersistence({ dataStore, artifactStore })
        const png = await createDecodablePngFixture({ width: 1536, height: 2048 })
        const bytes = format === 'png' ? png : await sharp(png).jpeg().toBuffer()
        const completed = await persistence.persistOutputs(running, [{ b64Json: bytes.toString('base64') }])
        expect(completed?.status).toBe('succeeded')
        if (format === 'jpeg')
          expect(completed?.result?.warnings?.[0]).toMatchObject({
            code: 'image_output_format_mismatch',
            outputFormat: { expected: 'png', actual: 'jpeg' },
          })
        expect(completed?.parameterEvidence?.stage).toBe('completed')
        expect(completed?.parameterEvidence?.outputs[0]).toMatchObject({
          outputIndex: 0,
          width: 1536,
          height: 2048,
          format,
          status: 'accepted',
        })
        expect(
          (await new ImageTaskPersistence({ dataStore, artifactStore }).getTask(running.id))?.parameterEvidence,
        ).toEqual(completed?.parameterEvidence)
        expect(dataStore.data.imageArtifacts).toHaveLength(1)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )
  it.each([
    ['historical 1370x1148 mismatch', { width: 1370, height: 1148 }],
    ['wrong aspect ratio', returnedLandscapeMismatch],
    ['matching ratio with insufficient pixels', returnedPortraitInsufficient],
  ] as const)('saves %s with advisory dimensions while preserving prior results', async (_name, dimensions) => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const store = new ImageArtifactStore({ directory })
      const previous = await store.persist('previous-task', 0, {
        b64Json: (await createDecodablePngFixture({ width: 640, height: 480 })).toString('base64'),
      })
      const running = createRunningTask()
      const dataStore = new MemoryDataStore({
        ...createDefaultVideoToolData(),
        imageTasks: [running],
        imageArtifacts: [previous],
      })
      const persistence = new ImageTaskPersistence({ dataStore, artifactStore: store })
      const returned = await createDecodablePngFixture(dimensions)

      const completed = await persistence.persistOutputs(running, [{ b64Json: returned.toString('base64') }])

      expect(completed).toMatchObject({
        id: running.id,
        status: 'succeeded',
        result: {
          warnings: [
            {
              code: 'image_output_size_mismatch',
              message: 'Image output dimensions do not match the requested output size.',
              outputSize: {
                expectedWidth: 1536,
                expectedHeight: 2048,
                actualWidth: dimensions.width,
                actualHeight: dimensions.height,
              },
            },
          ],
        },
      })
      expect(dataStore.data.imageArtifacts[0]).toEqual(previous)
      expect(dataStore.data.imageArtifacts).toHaveLength(2)
      expect(await readFile(dataStore.data.imageArtifacts[1]!.filePath)).toEqual(returned)
      expect(dataStore.data.imageArtifacts.some((artifact) => artifact.taskId === running.id)).toBe(true)
      expect(await readdir(directory)).toHaveLength(2)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it('applies the requested fixed size to reference-image generation', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const store = new ImageArtifactStore({ directory })
      const running = createRunningTask({
        editMode: 'reference',
        referenceImages: [reference],
      })
      const dataStore = new MemoryDataStore({
        ...createDefaultVideoToolData(),
        imageTasks: [running],
      })
      const persistence = new ImageTaskPersistence({ dataStore, artifactStore: store })

      const completed = await persistence.persistOutputs(running, [
        { b64Json: (await createDecodablePngFixture(returnedPortraitInsufficient)).toString('base64') },
      ])

      expect(completed).toMatchObject({
        status: 'succeeded',
        result: { warnings: [{ code: 'image_output_size_mismatch' }] },
      })
      expect(dataStore.data.imageArtifacts).toHaveLength(1)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it('uses the explicit masked-edit size override as the only fixed target', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const store = new ImageArtifactStore({ directory })
      const running = createRunningTask({
        editMode: 'masked_edit',
        editSizeOverride: '1024x1536',
        referenceImages: [reference],
        mask,
      })
      const dataStore = new MemoryDataStore({
        ...createDefaultVideoToolData(),
        imageTasks: [running],
      })
      const persistence = new ImageTaskPersistence({ dataStore, artifactStore: store })

      const completed = await persistence.persistOutputs(running, [
        { b64Json: (await createDecodablePngFixture(returnedLandscapeMismatch)).toString('base64') },
      ])

      expect(completed).toMatchObject({
        status: 'succeeded',
        result: { warnings: [{ code: 'image_output_size_mismatch' }] },
      })
      expect(dataStore.data.imageArtifacts).toHaveLength(1)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it('does not apply a general-generation size to a masked edit with no sent size', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const store = new ImageArtifactStore({ directory })
      const running = createRunningTask({
        editMode: 'masked_edit',
        referenceImages: [reference],
        mask,
      })
      const dataStore = new MemoryDataStore({
        ...createDefaultVideoToolData(),
        imageTasks: [running],
      })
      const persistence = new ImageTaskPersistence({ dataStore, artifactStore: store })

      const completed = await persistence.persistOutputs(running, [
        { b64Json: (await createDecodablePngFixture(returnedLandscapeMismatch)).toString('base64') },
      ])

      expect(completed).toMatchObject({
        status: 'succeeded',
        result: { outputCount: 1, failedOutputCount: 0, outputContractVersion: 1 },
      })
      expect(dataStore.data.imageTasks[0]?.result?.outputContractVersion).toBe(1)
      expect(dataStore.data.imageArtifacts).toHaveLength(1)
      expect(dataStore.data.imageArtifacts[0]).toMatchObject({
        taskId: running.id,
        width: 1536,
        height: 1024,
      })
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it('retains compliant outputs when another batch member has a size mismatch', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const store = new ImageArtifactStore({ directory })
      const running = createRunningTask({ count: 2 })
      const dataStore = new MemoryDataStore({
        ...createDefaultVideoToolData(),
        imageTasks: [running],
      })
      const persistence = new ImageTaskPersistence({ dataStore, artifactStore: store })

      const completed = await persistence.persistOutputs(running, [
        { b64Json: (await createDecodablePngFixture({ width: 1536, height: 2048 })).toString('base64') },
        { b64Json: (await createDecodablePngFixture(returnedLandscapeMismatch)).toString('base64') },
      ])

      expect(completed).toMatchObject({
        status: 'succeeded',
        result: {
          outputCount: 2,
          failedOutputCount: 0,
          outputContractVersion: 1,
          warnings: [
            {
              code: 'image_output_size_mismatch',
              outputSize: {
                expectedWidth: 1536,
                expectedHeight: 2048,
                actualWidth: 1536,
                actualHeight: 1024,
              },
            },
          ],
        },
      })
      expect(dataStore.data.imageArtifacts).toHaveLength(2)
      expect(dataStore.data.imageArtifacts[0]).toMatchObject({
        taskId: running.id,
        outputIndex: 0,
        width: 1536,
        height: 2048,
      })
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})
