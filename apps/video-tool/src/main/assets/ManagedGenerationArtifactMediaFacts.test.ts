import { mkdir, writeFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveManagedGenerationArtifactMediaFacts } from './ManagedGenerationArtifactMediaFacts'
import { inspectVideoInputFile } from './VideoInputMediaFacts'
vi.mock('./VideoInputMediaFacts', () => ({ inspectVideoInputFile: vi.fn() }))
const directories: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})
async function fixture() {
  const directory = resolve(import.meta.dirname, '../../../../../tmp/media-facts-tests', randomUUID())
  directories.push(directory)
  await mkdir(directory, { recursive: true })
  const filePath = resolve(directory, 'original.mp4')
  await writeFile(filePath, 'safe fixture')
  const sha256 = 'a'.repeat(64),
    id = sha256 + '.mp4'
  const content = { id, sha256, contentKind: 'video', mimeType: 'video/mp4', sizeBytes: 12 }
  const store = { resolve: vi.fn(async () => ({ content, filePath })) } as any
  const artifact = {
    mediaKind: 'video',
    contentIdentity: `sha256:${sha256}`,
    locator: { kind: 'controlled_local', url: `hoodmagic-media://workbench/${id}` },
    metadata: { contentId: id, sha256, mimeType: 'video/mp4', sizeBytes: 12 },
  } as any
  return { store, artifact }
}
describe('managed retained media facts', () => {
  it('deduplicates concurrent measurements while still verifying each original', async () => {
    const { store, artifact } = await fixture()
    const facts = { mimeType: 'video/mp4', sizeBytes: 12, durationSeconds: 7 }
    vi.mocked(inspectVideoInputFile).mockResolvedValue(facts)
    expect(await Promise.all([1, 2, 3].map(() => resolveManagedGenerationArtifactMediaFacts(artifact, store)))).toEqual(
      [facts, facts, facts],
    )
    expect(inspectVideoInputFile).toHaveBeenCalledTimes(1)
    expect(store.resolve).toHaveBeenCalledTimes(3)
  })
  it('rejects conflicting aliases before accessing original files', async () => {
    const { store, artifact } = await fixture()
    artifact.metadata.contentHash = 'b'.repeat(64)
    expect(await resolveManagedGenerationArtifactMediaFacts(artifact, store)).toBeUndefined()
    expect(store.resolve).not.toHaveBeenCalled()
  })
  it('evicts a failed measurement so an explicit retry can recover', async () => {
    const { store, artifact } = await fixture()
    vi.mocked(inspectVideoInputFile)
      .mockRejectedValueOnce(new Error('probe failed'))
      .mockResolvedValueOnce({ mimeType: 'video/mp4', sizeBytes: 12, durationSeconds: 7 })
    await expect(resolveManagedGenerationArtifactMediaFacts(artifact, store)).rejects.toThrow('probe failed')
    expect(await resolveManagedGenerationArtifactMediaFacts(artifact, store)).toMatchObject({ durationSeconds: 7 })
  })
})
