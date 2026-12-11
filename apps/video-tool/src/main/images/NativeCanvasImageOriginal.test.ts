import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { AtomicGenerationRuntimeProjection } from '../features/generation/GenerationRuntimeReadModel'
import { resolveNativeCanvasImageOriginal } from './NativeCanvasImageOriginal'

const fixture = () => {
  const bytes = new Uint8Array([1, 2, 3]), hash = createHash('sha256').update(bytes).digest('hex')
  const artifact = { id: 'exact-v1', workflowId: 'canvas', runId: 'run-v1', nodeId: 'source', mediaKind: 'image', availability: 'available',
    contentIdentity: `sha256:${hash}`, locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${hash}` } }
  const run = { id: 'run-v1', workflowId: 'canvas', nodeId: 'source', status: 'succeeded', artifactIds: ['exact-v1'] }
  const projection = { artifacts: [artifact], runs: [run], selections: [{ artifactId: 'newer-v2' }], watermark: 0 }
  const content = vi.fn(async () => ({ descriptor: { inputId: hash, contentHash: hash, contentIdentity: `sha256:${hash}`, mimeType: 'image/png' as const, width: 1, height: 1, sizeBytes: 3 }, filePath: 'C:/controlled.png', bytes }))
  return { artifact, run, content, resolve: () => resolveNativeCanvasImageOriginal('exact-v1', {
    workflowIds: async () => ['canvas'], projection: async () => projection as unknown as AtomicGenerationRuntimeProjection, content,
  }) }
}

describe('native image action authority', () => {
  it('resolves the exact historical artifact without substituting the active newer selection', async () => {
    const f = fixture()
    await expect(f.resolve()).resolves.toMatchObject({ id: 'exact-v1', mimeType: 'image/png', sizeBytes: 3 })
    expect(f.content).toHaveBeenCalledOnce()
  })
  it.each(['owner', 'workflow', 'run', 'availability', 'locator'])('rejects a changed %s before reading any original', async field => {
    const f = fixture()
    if (field === 'owner') f.run.nodeId = 'foreign'
    if (field === 'workflow') f.artifact.workflowId = 'foreign'
    if (field === 'run') f.run.artifactIds = ['other']
    if (field === 'availability') f.artifact.availability = 'missing'
    if (field === 'locator') f.artifact.locator.url = 'https://untrusted.invalid/image.png'
    await expect(f.resolve()).resolves.toBeUndefined()
    expect(f.content).not.toHaveBeenCalled()
  })
})
