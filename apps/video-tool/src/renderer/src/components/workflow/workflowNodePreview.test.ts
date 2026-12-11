import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  controlledImageUrl,
  resolveEditorSourcePreview,
  resolveWorkflowImagePreview,
  resolveWorkflowImageResultPreview,
  resolveWorkflowVideoPreview,
} from './workflowNodePreview'

const workflowWithNode = (node: WorkflowDocument['nodes'][number]): WorkflowDocument => ({
  id: 'workflow-1',
  projectId: 'project-1',
  name: 'Workflow',
  version: 1,
  revision: 1,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [node],
  edges: [],
  createdAt: '2026-07-27T00:00:00.000Z',
  updatedAt: '2026-07-27T00:00:00.000Z',
})

describe('workflow node preview resolution', () => {
  it.each(['hoodmagic-media://artifact/source', 'hoodmagic-image://artifact/source', 'https://example.com/source.mp4'])('previews an editor source through its appropriate locator: %s', (url) => {
    expect(resolveEditorSourcePreview({kind:'unavailable',reason:'no_output_locator'},url)).toMatchObject({kind:'url',url})
  })
  it('preserves generated output and rejects unsafe editor source schemes', () => {
    const output = {kind:'url',source:'local',url:'hoodmagic-media://artifact/output'} as const
    expect(resolveEditorSourcePreview(output,'https://example.com/source.mp4')).toBe(output)
    expect(resolveEditorSourcePreview({kind:'unavailable',reason:'no_output_locator'},'javascript:alert(1)').kind).toBe('unavailable')
  })
  it('canonicalizes an encoded controlled image locator and rejects query data', () => {
    const artifact = {
      id: 'stable id',
      fileUrl: 'hoodmagic-image://ARTIFACT/stable%20id',
    } as Pick<ImageArtifactPublicDto, 'id' | 'fileUrl'>

    expect(controlledImageUrl(artifact)).toBe('hoodmagic-image://artifact/stable%20id')
    expect(controlledImageUrl({ ...artifact, fileUrl: `${artifact.fileUrl}?token=secret` })).toBeUndefined()
  })

  it('uses an immutable image run snapshot while the live artifact list is empty', () => {
    const workflow = workflowWithNode({
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        selectedRunId: 'run-1',
        selectedOutputId: 'output-1',
      },
    })
    const run = {
      mediaKind: 'image',
      id: 'run-1',
      nodeId: 'image-1',
      status: 'succeeded',
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: 'workflow-1',
              runId: 'run-1',
              outputId: 'output-1',
              artifactId: 'artifact-1',
            },
            snapshot: { id: 'artifact-1', fileUrl: 'hoodmagic-image://artifact/artifact-1' },
          },
        ],
      },
    } as unknown as WorkflowNodeRun

    expect(
      resolveWorkflowImagePreview(
        { workflow, runsByNodeId: new Map([['image-1', [run]]]), imageArtifacts: [] },
        'image-1',
      ),
    ).toEqual({ kind: 'url', source: 'snapshot', url: 'hoodmagic-image://artifact/artifact-1' })
  })

  it('does not use an image input asset as a generated output', () => {
    const workflow = workflowWithNode({
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        sourceAsset: {
          assetId: 'input-1',
          status: 'Active',
          assetUrl: 'https://example.test/input.png',
          previewUrl: 'https://example.test/input.png',
          name: 'Input',
          namespace: 'hoodmagic',
        },
      },
    })

    expect(resolveWorkflowImagePreview({ workflow, runsByNodeId: new Map(), imageArtifacts: [] }, 'image-1')).toEqual({
      kind: 'unavailable',
      reason: 'no_output_locator',
    })
  })

  it('renders a result snapshot without requiring the result node in the loaded workflow', () => {
    const snapshot = {
      id: 'artifact-1',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-1' as const,
      mimeType: 'image/png' as const,
      sizeBytes: 3,
      source: 'provider_base64' as const,
      contentHash: 'a'.repeat(64),
      contentIdentity: 'identity-1',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    }

    expect(resolveWorkflowImageResultPreview(snapshot, [])).toEqual({
      kind: 'url',
      source: 'snapshot',
      url: 'hoodmagic-image://artifact/artifact-1',
    })
  })

  it('prefers a controlled local video even when the remote output expired', () => {
    const workflow = workflowWithNode({
      id: 'video-1',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: { label: 'Video', selectedRunId: 'run-1' },
    } as WorkflowDocument['nodes'][number])
    const run = {
      id: 'run-1',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      status: 'succeeded',
      output: {
        availability: 'remote_expired',
        localFileUrl: 'hoodmagic-media://artifact/task-1',
        videoUrl: 'https://example.test/expired.mp4',
      },
    } as WorkflowNodeRun

    expect(resolveWorkflowVideoPreview(workflow, 'video-1', [run])).toEqual({
      kind: 'url',
      source: 'local',
      url: 'hoodmagic-media://artifact/task-1',
    })
  })
})

