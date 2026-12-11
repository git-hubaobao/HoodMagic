import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  resolveVideoStaticAssetContentIdentities,
  verifiedVideoStaticAssetMediaKinds,
} from './VideoStaticAssetIdentityGuard'

const embedded = (assetId: string) => ({
  assetId,
  assetUrl: 'hoodmagic-media://workbench/managed-original',
  name: assetId,
  status: 'Active' as const,
  namespace: 'hoodmagic' as const,
})
const fixture = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('canvas')
  const template = workflow.nodes.find((node) => node.type === 'video_generation')
  if (!template || template.type !== 'video_generation') throw new Error('Video template missing')
  return {
    ...workflow,
    edges: [],
    nodes: [
      {
        ...template,
        id: 'target',
        data: {
          ...template.data,
          sourceAsset: embedded('primary'),
          operationReferenceAssets: [
            { ...embedded('image'), mediaType: 'Image', role: 'reference_image', order: 1 },
            { ...embedded('audio'), mediaType: 'Audio', role: 'reference_audio', order: 2 },
          ],
        },
      },
    ],
  }
}

describe('Main static video input identity admission', () => {
  it('resolves embedded primary and ordered image/audio inputs from their catalog identities', async () => {
    const workflow = fixture()
    const resolve = vi.fn(async () => `sha256:${'a'.repeat(64)}`)
    expect(await resolveVideoStaticAssetContentIdentities(workflow, 'target', resolve)).toEqual({
      primary: `sha256:${'a'.repeat(64)}`,
      image: `sha256:${'a'.repeat(64)}`,
      audio: `sha256:${'a'.repeat(64)}`,
    })
    expect(resolve.mock.calls).toEqual([
      [{ workflowId: workflow.id, assetId: 'primary', mediaKind: 'video' }],
      [{ workflowId: workflow.id, assetId: 'image', mediaKind: 'image' }],
      [{ workflowId: workflow.id, assetId: 'audio', mediaKind: 'audio' }],
    ])
  })

  it('fails closed when embedded and connected inputs reuse one asset id for different media', async () => {
    const workflow = fixture()
    workflow.nodes.push({ id: 'conflicting', type: 'audio_asset', position: { x: 0, y: 0 }, data: embedded('primary') })
    workflow.edges.push({
      id: 'conflict',
      sourceNodeId: 'conflicting',
      sourceHandle: 'audio',
      targetNodeId: 'target',
      targetHandle: 'referenceAudios',
      order: 0,
    })
    const resolve = vi.fn(async () => `sha256:${'a'.repeat(64)}`)
    const identities = await resolveVideoStaticAssetContentIdentities(workflow, 'target', resolve)
    expect(identities).not.toHaveProperty('primary')
    expect(identities).toHaveProperty('image')
    expect(resolve).not.toHaveBeenCalledWith(expect.objectContaining({ assetId: 'primary' }))
  })

  it('does not substitute graph URLs when the authoritative catalog cannot resolve an embedded input', async () => {
    expect(await resolveVideoStaticAssetContentIdentities(fixture(), 'target', async () => undefined)).toEqual({})
    expect(verifiedVideoStaticAssetMediaKinds(fixture(), 'target', {})).toEqual({})
    expect(verifiedVideoStaticAssetMediaKinds(fixture(), 'target', { image: `sha256:${'a'.repeat(64)}` })).toEqual({
      image: 'image',
    })
  })
})
