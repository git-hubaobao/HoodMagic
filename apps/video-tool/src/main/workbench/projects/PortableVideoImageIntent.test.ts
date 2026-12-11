import type { JsonObject } from '@hoodmagic/generation-core'
import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import {
  PORTABLE_CANVAS_SCHEMA,
  PORTABLE_PROJECT_DOCUMENTS,
  PORTABLE_PROJECT_FORMAT,
  PORTABLE_PROJECT_VERSION,
  type PortableProjectBundle,
} from '../../../shared/workbench/portableProject'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { parsePortableCanvas } from './PortableProjectValidation'
import { portableHistorySnapshot } from './PortableTransferredHistory'

const receipt = '37f8e64e-0121-43d1-adef-427e912f02ed'
describe('portable video-to-image editable and frozen intent', () => {
  it('round trips an opaque source selection without transporting account credentials or file URLs', () => {
    const node: WorkflowImageGenerationNode = {
      id: 'image',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video-derived image',
        prompt: 'Draw this scene.',
        providerProfileId: '',
        modelConfigId: '',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        advancedOptions: { videoInputReceipt: receipt },
      },
    }
    const bundle: PortableProjectBundle = {
      manifest: {
        format: PORTABLE_PROJECT_FORMAT,
        formatVersion: PORTABLE_PROJECT_VERSION,
        packageId: 'opaque-video-intent',
        title: 'Video-derived image',
        createdAt: '2026-10-16T00:00:00.000Z',
        producerVersion: 'test',
        canvasSchema: PORTABLE_CANVAS_SCHEMA,
        documents: PORTABLE_PROJECT_DOCUMENTS,
        files: [],
        externalDependencies: [],
        runtimeBindingHints: [],
      },
      canvas: {
        schema: PORTABLE_CANVAS_SCHEMA,
        name: 'Video-derived image',
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [node],
        edges: [],
        groups: [],
      },
      results: [],
      materials: [],
      inputs: [],
    }
    const parsed = parsePortableCanvas(JSON.parse(JSON.stringify(bundle.canvas)))
    expect(parsed.nodes[0]).toEqual(node)
    let sequence = 0
    const identities = allocateProjectIdentities(bundle, () => 'copy-' + ++sequence)
    const remapped = remapPortableProject({ ...bundle, canvas: parsed }, identities)
    expect(remapped.canvas.nodes[0]).toMatchObject({
      id: identities.nodes.image,
      data: { advancedOptions: { videoInputReceipt: receipt }, modelConfigId: '', providerProfileId: '' },
    })
    expect(remapped.inputs).toEqual([])
    expect(JSON.stringify(remapped)).not.toMatch(/https:|youtube|apiKey|providerFileId|filePath/)
  })
  it('keeps explicit video operation in frozen portable history without reclassifying it as text-to-image', () => {
    const snapshot: JsonObject = {
      prompt: 'Draw this scene.',
      mode: { type: 'video_to_image', videoInputReceipt: receipt },
      advancedOptions: { videoInputReceipt: receipt },
      providerConnectionId: 'private-connection',
      apiKey: 'not-exported',
      providerFileId: 'files/private',
      resolvedUrl: 'https://generativelanguage.googleapis.com/v1beta/files/private',
    }
    const portable = portableHistorySnapshot(snapshot)
    expect(portable).toEqual({
      prompt: 'Draw this scene.',
      mode: { type: 'video_to_image', videoInputReceipt: receipt },
      advancedOptions: { videoInputReceipt: receipt },
    })
    expect(portableHistorySnapshot(JSON.parse(JSON.stringify(portable)))).toEqual(portable)
  })
})
