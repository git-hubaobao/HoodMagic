import type { GenerationRun } from '@hoodmagic/generation-core'
import { IMAGE_TASK_OUTPUT_CONTRACT_VERSION, type ImageArtifact, type ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'

import type { ImageArtifactMaterializer } from '../features/generation/image/ImageArtifactMaterializer'
import { projectImageTaskArtifacts } from '../features/generation/image/ImageGenerationExecutor'
import type { ImageOutputContract } from './imageOutputContract'

const run = {
  id: 'legacy-image-run',
  workflowId: 'legacy-workflow',
  nodeId: 'legacy-image-node',
  mediaKind: 'image',
} as GenerationRun

const task = {
  id: 'legacy-image-task',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: 'legacy-profile',
    modelConfigId: 'legacy-image2',
    upstreamModelSnapshot: 'image2-compatible',
    configurationFingerprint: 'legacy-image-configuration',
    prompt: 'A historical portrait image',
    size: '1536x2048',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    origin: {
      kind: 'workflow',
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      runId: run.id,
    },
  },
  result: { artifactIds: ['legacy-image-artifact'] },
  createdAt: '2026-09-07T18:03:00.000Z',
  updatedAt: '2026-09-07T18:04:00.000Z',
} as ImageTask

const artifact = {
  id: 'legacy-image-artifact',
  taskId: task.id,
  outputId: 'legacy-image-output',
  outputIndex: 0,
  filePath: 'C:\\private\\legacy-image.png',
  fileUrl: 'file:///C:/private/legacy-image.png',
  mimeType: 'image/png',
  width: 1536,
  height: 1024,
  sizeBytes: 12,
  source: 'provider_base64',
  contentHash: 'a'.repeat(64),
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  promotions: [],
  createdAt: '2026-09-07T18:04:00.000Z',
} as ImageArtifact

describe('historical image output materialization', () => {
  it('keeps an already-succeeded pre-repair mismatch as historical while preserving its actual dimensions', async () => {
    const materialize = vi.fn<Pick<ImageArtifactMaterializer, 'materialize'>['materialize']>(
      async (_run, candidates, _context, outputContract) => {
        expect(outputContract).toEqual({
          kind: 'historical',
          mode: 'generation',
        } satisfies ImageOutputContract)
        expect(candidates).toMatchObject([
          {
            outputIndex: 0,
            content: {
              width: 1536,
              height: 1024,
            },
          },
        ])
        return []
      },
    )

    await expect(
      projectImageTaskArtifacts(
        run,
        task,
        {
          getArtifact: vi.fn(async () => artifact),
          readArtifact: vi.fn(async () => new Uint8Array([1, 2, 3])),
        },
        { materialize },
        {
          clock: { now: () => '2026-09-08T00:00:00.000Z' },
          ids: { nextId: () => 'unused' },
          cancellation: { aborted: false, throwIfAborted: vi.fn() },
        },
      ),
    ).resolves.toEqual([])

    expect(materialize).toHaveBeenCalledOnce()
  })

  it('passes a marked success through the fixed output contract during materialization', async () => {
    const taskResult = task.result
    if (!taskResult) throw new Error('Expected image task result fixture.')
    const materialize = vi.fn<Pick<ImageArtifactMaterializer, 'materialize'>['materialize']>(
      async (_run, _candidates, _context, outputContract) => {
        expect(outputContract).toEqual({
          kind: 'fixed',
          mode: 'generation',
          expected: { width: 1536, height: 2048 },
        } satisfies ImageOutputContract)
        return []
      },
    )
    const markedTask: ImageTask = {
      ...task,
      result: {
        ...taskResult,
        outputContractVersion: IMAGE_TASK_OUTPUT_CONTRACT_VERSION,
      },
    }

    await expect(
      projectImageTaskArtifacts(
        run,
        markedTask,
        {
          getArtifact: vi.fn(async () => artifact),
          readArtifact: vi.fn(async () => new Uint8Array([1, 2, 3])),
        },
        { materialize },
        {
          clock: { now: () => '2026-09-08T00:00:00.000Z' },
          ids: { nextId: () => 'unused' },
          cancellation: { aborted: false, throwIfAborted: vi.fn() },
        },
      ),
    ).resolves.toEqual([])

    expect(materialize).toHaveBeenCalledOnce()
  })
})
