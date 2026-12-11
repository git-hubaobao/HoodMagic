import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportWorkbenchOriginal } from './WorkbenchOriginalExport'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-original-export-')); roots.push(root)
  const dataDirectory = join(root, 'profile'), destination = join(root, 'exports'); await mkdir(dataDirectory); await mkdir(destination)
  const source = join(dataDirectory, 'original.mov'), targetPath = join(destination, 'original.mov')
  const content = Buffer.from('A frozen .mov original, not its .mp4 preview. 原件。', 'utf8')
  await writeFile(source, content)
  const fetchImpl = vi.fn<typeof fetch>(async () => { throw new Error('Unexpected network access') })
  return { root, dataDirectory, destination, source, targetPath, content, fetchImpl }
}
describe('atomic streamed original export', () => {
  it('exports the exact original bytes and digest without using a preview or any network', async () => {
    const f = await fixture(), sha256 = createHash('sha256').update(f.content).digest('hex')
    await expect(exportWorkbenchOriginal({ source: { filePath: f.source, expectedBytes: f.content.length, expectedHash: sha256 }, targetPath: f.targetPath, dataDirectory: f.dataDirectory, fetchImpl: f.fetchImpl })).resolves.toEqual({ bytes: f.content.length, sha256 })
    expect(await readFile(f.targetPath)).toEqual(f.content); expect(await readdir(f.destination)).toEqual(['original.mov']); expect(f.fetchImpl).not.toHaveBeenCalled()
  })
  it('does not replace an existing export when the new original fails its digest check', async () => {
    const f = await fixture(); await writeFile(f.targetPath, 'Existing export')
    await expect(exportWorkbenchOriginal({ source: { filePath: f.source, expectedHash: '0'.repeat(64) }, targetPath: f.targetPath, dataDirectory: f.dataDirectory, fetchImpl: f.fetchImpl })).rejects.toMatchObject({ code: 'content_integrity_failed' })
    expect(await readFile(f.targetPath, 'utf8')).toBe('Existing export'); expect(await readdir(f.destination)).toEqual(['original.mov'])
    expect(await readFile(f.source)).toEqual(f.content)
  })
  it('does not write into application data or replace a source file', async () => {
    const f = await fixture()
    await expect(exportWorkbenchOriginal({ source: { text: 'Overwrite' }, targetPath: f.source, dataDirectory: f.dataDirectory, fetchImpl: f.fetchImpl })).rejects.toMatchObject({ code: 'unsafe_export_target' })
    expect(await readFile(f.source)).toEqual(f.content)
  })
  it('honors cancellation before exporting and preserves both the original and destination', async () => {
    const f = await fixture(), abort = new AbortController(); abort.abort()
    await writeFile(f.targetPath, 'Previous export')
    await expect(exportWorkbenchOriginal({ source: { filePath: f.source }, targetPath: f.targetPath, dataDirectory: f.dataDirectory, fetchImpl: f.fetchImpl, signal: abort.signal })).rejects.toThrow()
    expect(await readdir(f.destination)).toEqual(['original.mov']); expect(await readFile(f.targetPath, 'utf8')).toBe('Previous export')
  })
  it('keeps the old destination when a remote stream fails midway and removes the owned partial', async () => {
    const f = await fixture(); await writeFile(f.targetPath, 'Previous export')
    let reads = 0
    const fetchImpl: typeof fetch = async () => new Response(new ReadableStream<Uint8Array>({ pull(controller) { if (reads++ === 0) controller.enqueue(new TextEncoder().encode('first chunk')); else controller.error(new Error('Injected remote stream failure')) } }))
    await expect(exportWorkbenchOriginal({ source: { remoteUrl: 'https://fixture.invalid/original.mov' }, targetPath: f.targetPath, dataDirectory: f.dataDirectory, fetchImpl })).rejects.toThrow('Injected remote stream failure')
    expect(await readFile(f.targetPath, 'utf8')).toBe('Previous export'); expect(await readdir(f.destination)).toEqual(['original.mov'])
  })
  it('fails closed when a remote response exceeds the recorded byte count', async () => {
    const f = await fixture(), fetchImpl: typeof fetch = async () => new Response('Too many bytes')
    await expect(exportWorkbenchOriginal({ source: { remoteUrl: 'https://fixture.invalid/original.mov', expectedBytes: 2 }, targetPath: f.targetPath, dataDirectory: f.dataDirectory, fetchImpl })).rejects.toMatchObject({ code: 'content_integrity_failed' })
    expect(await readdir(f.destination)).toEqual([])
  })
})
