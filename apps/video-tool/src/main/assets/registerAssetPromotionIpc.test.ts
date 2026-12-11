import { describe, expect, it, vi } from 'vitest'

import { ASSET_PROMOTION_IPC_CHANNEL, ASSET_PROMOTION_SOURCE_IPC_CHANNEL } from '../../shared/assetPromotion'
import {
  decodePromoteGenerationArtifactRequest,
  decodeResolveGenerationArtifactPromotionSourceRequest,
  registerAssetPromotionIpc,
} from './registerAssetPromotionIpc'

const request = {
  workflowId: 'workflow-1',
  runId: 'run-1',
  nodeId: 'node-1',
  artifactId: 'artifact-1',
  mediaKind: 'image',
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  targetLibrary: 'virtual_human',
  groupId: 7,
  name: 'Generated image.png',
} as const

describe('asset promotion IPC', () => {
  it('decodes only the complete authoritative identity and target', () => {
    expect(decodePromoteGenerationArtifactRequest(request)).toEqual(request)
    for (const key of [
      'workflowId',
      'runId',
      'nodeId',
      'artifactId',
      'mediaKind',
      'contentIdentity',
      'targetLibrary',
      'name',
    ] as const) {
      const invalid = { ...request }
      delete (invalid as Record<string, unknown>)[key]
      expect(() => decodePromoteGenerationArtifactRequest(invalid)).toThrow(/asset_promotion/u)
    }
  })

  it.each([
    { bytes: [1, 2, 3] },
    { filePath: 'C:\\private\\result.png' },
    { url: 'hoodmagic-image://artifact/artifact-1' },
    { objectKey: 'private/key.png' },
  ])('rejects Renderer transport or storage fields: %o', (extra) => {
    expect(() => decodePromoteGenerationArtifactRequest({ ...request, ...extra })).toThrow(
      'asset_promotion_request_invalid',
    )
  })

  it('requires exact library-specific group identity', () => {
    expect(() => decodePromoteGenerationArtifactRequest({ ...request, groupId: undefined })).toThrow(
      'asset_promotion_groupId_invalid',
    )
    expect(() =>
      decodePromoteGenerationArtifactRequest({
        ...request,
        targetLibrary: 'public_url',
        groupId: 7,
      }),
    ).toThrow('asset_promotion_groupId_invalid')
  })

  it('registers narrow source and promotion handlers', async () => {
    const handlers = new Map<string, (event: unknown, value: unknown) => Promise<unknown>>()
    const promote = vi.fn(async (input) => ({
      ...input,
      status: 'ready' as const,
    }))
    const resolveSource = vi.fn(async (input) => ({
      ...input,
      artifactId: 'artifact-1',
      contentIdentity: `sha256:${'a'.repeat(64)}`,
    }))
    registerAssetPromotionIpc(
      {
        handle: (channel, next) => {
          handlers.set(channel, next)
        },
      },
      { promote, resolveSource },
    )

    await expect(handlers.get(ASSET_PROMOTION_IPC_CHANNEL)?.({}, request)).resolves.toMatchObject({
      artifactId: request.artifactId,
      status: 'ready',
    })
    const sourceRequest = {
      workflowId: request.workflowId,
      runId: request.runId,
      nodeId: request.nodeId,
      mediaKind: request.mediaKind,
    }
    expect(decodeResolveGenerationArtifactPromotionSourceRequest(sourceRequest)).toEqual(sourceRequest)
    await expect(handlers.get(ASSET_PROMOTION_SOURCE_IPC_CHANNEL)?.({}, sourceRequest)).resolves.toMatchObject({
      artifactId: 'artifact-1',
      contentIdentity: request.contentIdentity,
    })
    expect(promote).toHaveBeenCalledWith(request)
    expect(resolveSource).toHaveBeenCalledWith(sourceRequest)
  })
})
