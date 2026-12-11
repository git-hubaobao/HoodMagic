import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArkPortraitServiceOptions } from './ArkPortraitService'
import { getArkPortraitService } from './ArkPortraitRuntime'

const mocks = vi.hoisted(() => ({ options: undefined as ArkPortraitServiceOptions | undefined, sha: vi.fn() }))
vi.mock('electron', () => ({ safeStorage: {}, shell: { openExternal: vi.fn() } }))
vi.mock('./ArkPortraitService', () => ({
  ARK_PORTRAIT_MODELS: ['doubao-seedance-2-5-260628'],
  ArkPortraitService: class { constructor(options: ArkPortraitServiceOptions) { mocks.options = options } },
}))
vi.mock('../../assets/VideoInputMediaFacts', () => ({ inspectVideoInputFile: vi.fn(async () => ({ mimeType: 'image/png', sizeBytes: 2048, width: 1024, height: 1024 })) }))
vi.mock('../../assets/LocalAssetUploadByteVerification', () => ({ sha256LocalFile: mocks.sha }))

beforeEach(() => { mocks.options = undefined; mocks.sha.mockReset().mockResolvedValue('a'.repeat(64)) })

function fixture(categories: string[] = []) {
  const resolveLocal = vi.fn(async () => ({ filePath: 'synthetic-original.png', originalName: 'portrait.png' }))
  const library = {
    initialize: vi.fn(async () => {}),
    sources: { requireEntry: vi.fn(async () => ({ entry: { id: 'entry', title: 'Portrait', contentKind: 'image', categories } })), resolveLocal },
    managed: {
      importFile: vi.fn(async () => ({ content: { id: 'content', contentKind: 'image', sha256: 'a'.repeat(64) } })),
      resolve: vi.fn(async () => ({ filePath: 'synthetic-managed.png' })),
    },
  }
  getArkPortraitService({
    getWorkbenchLibraryService: () => library, getVideoToolDataDir: () => 'synthetic-profile', getProviderHttpFetch: () => vi.fn(),
    getMediaConfigurationV5Service: () => ({}),
  } as unknown as Parameters<typeof getArkPortraitService>[0])
  return { inspect: mocks.options!.inspectOriginal, library, resolveLocal }
}

describe('official portrait original classification boundary', () => {
  it('allows an existing reference after category removal while preventing a new upload', async () => {
    const f = fixture()
    await expect(f.inspect('entry', 'upload')).rejects.toMatchObject({ code: 'ark_portrait_local_original_required' })
    expect(f.resolveLocal).not.toHaveBeenCalled()
    await expect(f.inspect('entry', 'reference')).resolves.toMatchObject({ entryId: 'entry', contentIdentity: `sha256:${'a'.repeat(64)}`, mediaKind: 'image' })
    expect(f.library.managed.importFile).toHaveBeenCalledOnce()
  })
  it('still requires a real unchanged original for references and allows classified uploads', async () => {
    const f = fixture(['portrait'])
    await expect(f.inspect('entry', 'upload')).resolves.toMatchObject({ mediaKind: 'image' })
    mocks.sha.mockResolvedValue('b'.repeat(64))
    await expect(f.inspect('entry', 'reference')).rejects.toMatchObject({ code: 'ark_portrait_content_changed' })
    f.resolveLocal.mockResolvedValue({ unavailable: true } as unknown as Awaited<ReturnType<typeof f.resolveLocal>>)
    await expect(f.inspect('entry', 'reference')).rejects.toMatchObject({ code: 'ark_portrait_local_original_required' })
  })
})
