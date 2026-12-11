import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { IMAGE_IPC_CHANNELS } from '../../shared/video'
import { registerImageDomainIpcHandlers } from './registerImageIpcImageHandlers'
import type { ImageIpcDependencies, ImageIpcHandler } from './registerImageIpcContracts'

const fixture = () => {
  const bytes = new Uint8Array([1, 2, 3]), contentHash = createHash('sha256').update(bytes).digest('hex')
  const original = { id: 'native-artifact', filePath: 'C:/controlled/native.png', mimeType: 'image/png', sizeBytes: 3, contentHash, bytes }
  const dependencies = { readArtifacts: vi.fn(async () => []), resolveNativeArtifact: vi.fn(async () => original),
    stagingService: { stageBytes: vi.fn(async () => ({ source: 'staged_file', referenceId: 'staged', name: 'native.png', mimeType: 'image/png', size: 3, width: 1, height: 1, expiresAt: '' })) },
    showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: 'C:/export/native.png' })), writeDownloadFile: vi.fn(), showItemInFolder: vi.fn(), fetchControlledArtifact: vi.fn(),
  }
  const handlers = new Map<string, ImageIpcHandler>()
  registerImageDomainIpcHandlers({ handle: (key, handler) => { handlers.set(key, handler) } }, dependencies as unknown as ImageIpcDependencies)
  return { dependencies, original, invoke: (channel: string, arg: unknown) => handlers.get(channel)!(undefined, arg) }
}

describe('native Canvas image original actions', () => {
  it('downloads the selected native original instead of requiring a legacy image task', async () => {
    const f = fixture()
    await expect(f.invoke(IMAGE_IPC_CHANNELS.downloadArtifact, 'native-artifact')).resolves.toEqual({ cancelled: false })
    expect(f.dependencies.writeDownloadFile).toHaveBeenCalledWith('C:/export/native.png', f.original.bytes)
    expect(f.dependencies.fetchControlledArtifact).not.toHaveBeenCalled()
  })
  it('stages and reveals that same verified native original', async () => {
    const f = fixture()
    await expect(f.invoke(IMAGE_IPC_CHANNELS.stageArtifactReference, { artifactId: 'native-artifact' })).resolves.toMatchObject({ referenceId: 'staged' })
    expect(f.dependencies.stagingService.stageBytes).toHaveBeenCalledWith(expect.objectContaining({ bytes: f.original.bytes, mimeType: 'image/png' }))
    await f.invoke(IMAGE_IPC_CHANNELS.revealArtifact, 'native-artifact')
    expect(f.dependencies.showItemInFolder).toHaveBeenCalledWith(f.original.filePath)
  })
  it('rejects a mismatched native hash before offering or writing a download', async () => {
    const f = fixture()
    f.original.contentHash = '0'.repeat(64)
    await expect(f.invoke(IMAGE_IPC_CHANNELS.downloadArtifact, 'native-artifact')).rejects.toThrow()
    expect(f.dependencies.showSaveDialog).not.toHaveBeenCalled()
    expect(f.dependencies.writeDownloadFile).not.toHaveBeenCalled()
  })
})
