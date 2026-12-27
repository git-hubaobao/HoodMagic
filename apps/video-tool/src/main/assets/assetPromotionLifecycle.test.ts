import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'

import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import {
  type AssetPromotionLifecycle,
  createAssetPromotionLifecycle,
  createAssetPromotionWorkflowTransport,
} from './assetPromotionLifecycle'
import type { AssetPromotionMain } from './assetPromotionMain'

const source = {
  workflowId: 'workflow-1',
  runId: 'run-1',
  nodeId: 'node-1',
  artifactId: 'artifact-1',
  mediaKind: 'image' as const,
  contentIdentity: `sha256:${'a'.repeat(64)}`,
}

describe('asset promotion lifecycle', () => {
  it('does not prewarm private originals and distinguishes a downstream transfer from library publication', async () => {
    const promote = vi.fn<AssetPromotionMain['promote']>(async request => ({ ...source, targetLibrary: request.targetLibrary, status: 'ready' }))
    const canPromoteToPublicUrl = vi.fn(async () => true)
    const main = { promote, canPromoteToPublicUrl } as unknown as AssetPromotionMain
    const host = { registerPreRecoveryHook: vi.fn(), registerRunUpdatedListener: vi.fn() } as unknown as GenerationRuntimeHost
    const lifecycle = createAssetPromotionLifecycle({ enabled: () => true, privateProject: true, create: () => ({ host, main }) })
    lifecycle.initialize()
    lifecycle.scheduleSucceededImageRun({ mediaKind: 'image', status: 'succeeded' } as GenerationRun)
    expect(canPromoteToPublicUrl).not.toHaveBeenCalled()
    const request = { ...source, targetLibrary: 'public_url' as const, name: 'Downstream input' }
    await lifecycle.promote(request)
    expect(promote).toHaveBeenCalledOnce()
    expect(promote).toHaveBeenCalledWith(request, 'transport')
  })

  it('registers promotion recovery before generation startup recovery', async () => {
    let hook: (() => Promise<void>) | undefined
    const recover = vi.fn(async () => ({ recovered: 0, blocked: 0, failed: 0 }))
    const main = {
      service: { recover } as unknown as AssetPromotionMain['service'],
      canPromoteToPublicUrl: vi.fn(async () => true),
      resolveSource: vi.fn<AssetPromotionMain['resolveSource']>(async () => source),
      promote: vi.fn<AssetPromotionMain['promote']>(async (request) => ({
        ...source,
        targetLibrary: request.targetLibrary,
        status: 'ready',
      })),
    } satisfies AssetPromotionMain
    const host = {
      registerPreRecoveryHook: vi.fn((next) => {
        hook = next
      }),
      registerRunUpdatedListener: vi.fn(),
    } as unknown as GenerationRuntimeHost
    const lifecycle = createAssetPromotionLifecycle({
      enabled: () => true,
      create: () => ({ host, main }),
    })

    lifecycle.initialize()
    expect(host.registerPreRecoveryHook).toHaveBeenCalledTimes(1)
    await hook?.()
    expect(recover).toHaveBeenCalledTimes(1)
  })

  it('prewarms each succeeded image run once without propagating promotion failures', async () => {
    let listener: ((run: GenerationRun) => void) | undefined
    const promotionFailure = new Error('object storage temporarily unavailable')
    const artifact = {
      id: source.artifactId,
      workflowId: source.workflowId,
      runId: source.runId,
      nodeId: source.nodeId,
      mediaKind: 'image',
      availability: 'available',
      contentIdentity: source.contentIdentity,
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://content/example' },
    } as unknown as GenerationArtifact
    const run = {
      id: source.runId,
      workflowId: source.workflowId,
      nodeId: source.nodeId,
      mediaKind: 'image',
      status: 'succeeded',
    } as unknown as GenerationRun
    const main = {
      service: {
        recover: vi.fn(async () => ({ recovered: 0, blocked: 0, failed: 0 })),
      } as unknown as AssetPromotionMain['service'],
      canPromoteToPublicUrl: vi.fn(async () => true),
      resolveSource: vi.fn<AssetPromotionMain['resolveSource']>(async () => source),
      promote: vi.fn<AssetPromotionMain['promote']>(async () => Promise.reject(promotionFailure)),
    } satisfies AssetPromotionMain
    const host = {
      queries: { getArtifacts: vi.fn(async () => [artifact]) },
      registerPreRecoveryHook: vi.fn(),
      registerRunUpdatedListener: vi.fn((next) => {
        listener = next
        return () => undefined
      }),
    } as unknown as GenerationRuntimeHost
    const lifecycle = createAssetPromotionLifecycle({
      enabled: () => true,
      create: () => ({ host, main }),
    })

    lifecycle.initialize()
    listener?.(run)
    listener?.(run)

    await vi.waitFor(() => expect(main.promote).toHaveBeenCalledTimes(1))
    expect(main.canPromoteToPublicUrl).toHaveBeenCalledTimes(1)
    expect(host.queries.getArtifacts).toHaveBeenCalledExactlyOnceWith(source.runId)
    expect(main.promote).toHaveBeenCalledWith({
      ...source,
      targetLibrary: 'public_url',
      name: 'Generated image artifact-1',
    })
  })

  it('skips succeeded image prewarming when object storage is not configured', async () => {
    let listener: ((run: GenerationRun) => void) | undefined
    const main = {
      service: {
        recover: vi.fn(async () => ({ recovered: 0, blocked: 0, failed: 0 })),
      } as unknown as AssetPromotionMain['service'],
      canPromoteToPublicUrl: vi.fn(async () => false),
      resolveSource: vi.fn<AssetPromotionMain['resolveSource']>(async () => source),
      promote: vi.fn<AssetPromotionMain['promote']>(),
    } satisfies AssetPromotionMain
    const host = {
      queries: { getArtifacts: vi.fn() },
      registerPreRecoveryHook: vi.fn(),
      registerRunUpdatedListener: vi.fn((next) => {
        listener = next
        return () => undefined
      }),
    } as unknown as GenerationRuntimeHost
    const lifecycle = createAssetPromotionLifecycle({
      enabled: () => true,
      create: () => ({ host, main }),
    })

    lifecycle.initialize()
    listener?.({
      id: source.runId,
      workflowId: source.workflowId,
      nodeId: source.nodeId,
      mediaKind: 'image',
      status: 'succeeded',
    } as unknown as GenerationRun)

    await vi.waitFor(() => expect(main.canPromoteToPublicUrl).toHaveBeenCalledTimes(1))
    expect(host.queries.getArtifacts).not.toHaveBeenCalled()
    expect(main.promote).not.toHaveBeenCalled()
  })

  it('promotes ordinary artifacts to a public URL without registering private provider assets', async () => {
    const promote = vi.fn(async () => ({
      ...source,
      targetLibrary: 'public_url' as const,
      status: 'ready' as const,
      asset: { assetUrl: 'https://public.example.test/generated.png' },
    }))
    const lifecycle = { promote } as unknown as AssetPromotionLifecycle
    const transport = createAssetPromotionWorkflowTransport(lifecycle)

    await expect(transport.promote({ source, target: 'public_url', name: 'Generated.png' })).resolves.toBe(
      'https://public.example.test/generated.png',
    )
    expect(promote).toHaveBeenCalledWith({
      ...source,
      targetLibrary: 'public_url',
      name: 'Generated.png',
    })
  })

  it('rejects the retired provider-asset transport before promotion', async () => {
    const promote = vi.fn()
    const lifecycle = { promote } as unknown as AssetPromotionLifecycle
    const transport = createAssetPromotionWorkflowTransport(lifecycle)

    await expect(transport.promote({ source, target: 'provider_asset', name: 'Generated.png' })).rejects.toThrow(
      'model_protocol_retired',
    )
    expect(promote).not.toHaveBeenCalled()
  })
})
