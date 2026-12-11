import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasNodeGenerationStartRequest } from '../../../../../shared/ipc/canvasNodeGeneration'
import { compileImageEditParameterDraft } from '../../../components/workflow/ImageEditorParameterControls'
import { validateCanvasImageEditorPreflight } from '../../../../../main/features/generation/canvas/CanvasImageEditorPreflight'
import { submitCanvasMaskedImageEditV2 } from './canvasMaskedImageEditV2Submission'

const workflow = {
  id: 'workflow-image-edit',
  projectId: 'project-image-edit',
  name: 'Image edit',
  version: 1,
  revision: 4,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        prompt: 'Original prompt',
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 3,
        sourceAsset: {
          assetId: 'asset-1',
          assetUrl: 'hoodmagic-image://artifact/asset-1',
          name: 'Source',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
    },
  ],
  edges: [],
  createdAt: '2026-08-10T00:00:00.000Z',
  updatedAt: '2026-08-10T00:00:00.000Z',
} as WorkflowDocument

const run = {
  id: 'run-1',
  commandId: 'command-1',
  commandFingerprint: 'fingerprint-1',
  workflowId: workflow.id,
  nodeId: 'image-1',
  mediaKind: 'image',
  status: 'accepted',
  revision: 0,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 5,
  artifactIds: [],
  acceptedAt: '2026-08-10T00:00:00.000Z',
  updatedAt: '2026-08-10T00:00:00.000Z',
} as GenerationRun

describe('submitCanvasMaskedImageEditV2', () => {
  it('persists Canvas-owned identities and starts only with the acknowledged command identity', async () => {
    let persistedWorkflow = workflow
    const persistImageGenerationInput = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'managed_input',
        inputId: 'source-input',
        contentHash: 'a'.repeat(64),
        contentIdentity: 'sha256:source',
        mimeType: 'image/png',
        width: 1024,
        height: 1024,
        sizeBytes: 1024,
      })
      .mockResolvedValueOnce({
        kind: 'managed_input',
        inputId: 'mask-input',
        contentHash: 'b'.repeat(64),
        contentIdentity: 'sha256:mask',
        mimeType: 'image/png',
        width: 1024,
        height: 1024,
        sizeBytes: 1024,
      })
    const preflightCanvasNodeGeneration = vi.fn(async () => ({
      ok: true,
      workflowId: workflow.id,
      nodeId: 'image-1',
      workflowRevision: 5,
      mediaKind: 'image' as const,
      diagnostics: [],
    }))
    const startCanvasNodeGeneration = vi.fn<(request: CanvasNodeGenerationStartRequest) => Promise<GenerationRun>>(
      async (_request) => run,
    )
    const commitDocument = vi.fn((next: WorkflowDocument) => {
      persistedWorkflow = next
      return true
    })
    const flushCanvasWorkflow = vi.fn(async () => ({ ...persistedWorkflow, revision: 5 }))

    await expect(
      submitCanvasMaskedImageEditV2({
        api: {
          persistImageGenerationInput,
          preflightCanvasNodeGeneration,
          startCanvasNodeGeneration,
        } as never,
        commitDocument: commitDocument as never,
        flushCanvasWorkflow,
        maskedEditFailed: 'Image edit failed',
        nodeId: 'image-1',
        readWorkflow: () => persistedWorkflow,
        sourceBinding: {
          editorNodeId: 'image-1',
          origin: 'editor_upload',
          sourceNodeId: 'image-1',
          assetId: 'asset-1',
          preview: { kind: 'url', source: 'local', url: 'hoodmagic-image://artifact/asset-1' },
          maskSource: { kind: 'local_asset', assetId: 'asset-1' },
        },
        submission: {
          prompt: 'Replace the sky with a clear sunrise',
          maskBytes: new ArrayBuffer(32),
          width: 1024,
          height: 1024,
          sizeOverride: '2048x1152',
          parameters: compileImageEditParameterDraft(
            {
              providerProfileId: 'provider-final',
              modelConfigId: 'model-final',
              size: '1024x1024',
              quality: 'high',
              outputFormat: 'webp',
            },
            '16:9',
            '2k',
            '2048x1152',
          ),
        },
      }),
    ).resolves.toBe(run)

    const savedNode = persistedWorkflow.nodes[0] as WorkflowImageGenerationNode
    expect(savedNode.data).toMatchObject({
      prompt: 'Replace the sky with a clear sunrise',
      functionMode: 'image_editor',
      count: 1,
      editSizeOverride: '2048x1152',
      size: '2048x1152',
      aspectRatio: '16:9',
      resolutionTier: '2k',
      providerProfileId: 'provider-final',
      modelConfigId: 'model-final',
      quality: 'high',
      outputFormat: 'webp',
      imageEditorSource: { sourceNodeId: 'image-1', assetId: 'asset-1' },
    })
    expect(savedNode.data.invocationInputs).toEqual([
      expect.objectContaining({
        kind: 'asset',
        role: 'image',
        order: 0,
        assetId: 'asset-1',
        contentIdentity: 'sha256:source',
      }),
      expect.objectContaining({ kind: 'managed_input', role: 'mask', order: 1, inputId: 'mask-input' }),
    ])
    expect(validateCanvasImageEditorPreflight({ workflow: persistedWorkflow, node: savedNode })).toBeUndefined()
    expect(flushCanvasWorkflow).toHaveBeenCalledOnce()
    expect(preflightCanvasNodeGeneration).toHaveBeenCalledExactlyOnceWith({
      workflowId: workflow.id,
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })
    expect(startCanvasNodeGeneration).toHaveBeenCalledOnce()
    expect(startCanvasNodeGeneration.mock.calls[0]?.[0]).toEqual({
      commandId: expect.any(String),
      workflowId: workflow.id,
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })
  })
})
