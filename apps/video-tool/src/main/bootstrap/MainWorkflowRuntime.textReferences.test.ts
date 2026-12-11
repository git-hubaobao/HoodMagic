import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowEdge } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasFrameInputValidationDependencies } from '../workflows/CanvasFrameInputValidation'
import type { MainCoreRuntime } from './MainCoreRuntime'
import { createMainWorkflowRuntime } from './MainWorkflowRuntime'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const controlled = vi.hoisted(() => ({ filePath: '' }))
vi.mock('../features/generation/sqlite/ControlledGenerationArtifactPathResolver', () => ({
  createControlledGenerationArtifactPathResolver: () => async () => controlled.filePath,
}))

describe('production text reference media facts routing', () => {
  it.each(['imported', 'pinned'] as const)(
    'inspects a real %s PNG as an image, never as an MP4 video',
    async (mode) => {
      const root = resolve('../../tmp/main-tests')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'text-png-facts-'))
      const bytes = await sharp({ create: { width: 12, height: 10, channels: 3, background: '#ff0000' } })
        .png()
        .toBuffer()
      const filePath = join(directory, 'original.png')
      await writeFile(filePath, bytes)
      controlled.filePath = filePath
      const identity = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
      const reference = { snapshotId: 'snapshot-1', outputId: 'output-1' }
      const edge = {
        id: 'image-to-text',
        sourceNodeId: 'source',
        sourceHandle: 'image',
        targetNodeId: 'text',
        targetHandle: 'referenceImages',
        order: 0,
        binding:
          mode === 'imported'
            ? { mode, ...reference }
            : {
                mode,
                sourceNodeId: 'source',
                runId: 'run-image',
                artifactId: 'artifact-image',
                contentIdentity: identity,
              },
      } as WorkflowEdge
      const workflow = {
        ...createPrimaryWorkflow('text-png-reference', '2026-10-15T00:00:00.000Z'),
        nodes: [
          mode === 'imported'
            ? {
                id: 'source',
                type: 'imported_result',
                position: { x: 0, y: 0 },
                data: { name: 'Image', mediaKind: 'image', reference },
              }
            : { id: 'source', type: 'image_generation', position: { x: 0, y: 0 }, data: {} },
          {
            id: 'text',
            type: 'text_generation',
            position: { x: 400, y: 0 },
            data: {
              label: 'Text',
              prompt: 'Describe the PNG',
              model: 'gpt-5.5',
              providerId: 'profile',
              modelConfigId: 'gpt',
              temperature: 0.7,
              maxTokens: 256,
            },
          },
        ],
        edges: [edge],
      } as WorkflowDocument
      const artifact = {
        id: 'artifact-image',
        runId: 'run-image',
        workflowId: workflow.id,
        nodeId: 'source',
        mediaKind: 'image',
        contentIdentity: identity,
        availability: 'available',
        locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/fixture-image' },
        metadata: {},
      } as GenerationArtifact
      const catalog = {
        mediaModelConfigs: [
          {
            id: 'gpt',
            enabled: true,
            buildStatus: { state: 'supported' },
            mediaKind: 'text',
            adapterId: 'openai.chat-completions',
            contractVersion: 1,
            upstreamModel: 'gpt-5.5',
            capabilityValues: { textToText: true, supportsImageInput: true },
          },
        ],
      }
      const runtime = createMainWorkflowRuntime(
        () =>
          ({
            getVideoToolDataDir: () => directory,
            getGenerationStorageRuntime: () => ({ mode: 'json' }),
            getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: async () => catalog }),
            getWorkbenchLibraryService: () => ({ initialize: async () => undefined, managed: {} }),
            getWorkbenchProjectRuntime: () => ({
              results: {
                originalFromWorkflow: async () => ({
                  filePath,
                  output: { content: { kind: 'managed', sha256: identity.slice(7) } },
                }),
              },
            }),
          }) as unknown as MainCoreRuntime,
      )
      try {
        const repository = runtime.getWorkflowRepository()
        // Exercise the exact dependency closure installed by production bootstrap,
        // rather than the mocked resolveFacts used by repository-only tests.
        const deps = (repository as unknown as { frameInputValidation: CanvasFrameInputValidationDependencies })
          .frameInputValidation
        if (mode === 'pinned') {
          const host = runtime.getGenerationRuntimeHost()
          vi.spyOn(host.queries, 'getArtifacts').mockResolvedValue([artifact])
        }
        const validateTargetReferences = deps.validateTargetReferences
        if (!validateTargetReferences) throw new Error('Production reference validation is missing')
        await expect(validateTargetReferences(workflow, ['text'])).resolves.toBeUndefined()
      } finally {
        await runtime.disposeGenerationRuntime()
      }
    },
  )
})
