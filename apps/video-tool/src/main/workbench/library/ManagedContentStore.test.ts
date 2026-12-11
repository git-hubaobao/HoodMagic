import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from './ManagedContentStore'
import { createWorkbenchContentHandler } from './WorkbenchContentProtocol'

const roots: string[] = []
const databases: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(databases.splice(0).map((database) => database.close())); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-managed-import-')); roots.push(root)
  const database = new SqliteGenerationRepository(join(root, 'generation.sqlite')); databases.push(database)
  return { root, database, store: new ManagedContentStore(root, database) }
}

describe('managed local library content', () => {
  it('recognizes actual ADTS and audio-only M4A without turning video tracks or forged headers into audio', async () => {
    const f = await fixture()
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    for (const extension of ['aac', 'm4a']) {
      const source = join(f.root, 'sound.' + extension)
      const made = spawnSync(ffmpeg, ['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','0.2','-c:a','aac',source], {windowsHide:true})
      expect(made.status, made.stderr.toString()).toBe(0)
      const saved = await f.store.importFile(source)
      expect(saved.content.contentKind).toBe('audio')
      expect(saved.content.mimeType).toBe(extension==='aac'?'audio/aac':'audio/mp4')
      expect(saved.content.id.endsWith('.'+extension)).toBe(true)
    }
    const video = join(f.root, 'video.m4a')
    const made = spawnSync(ffmpeg, ['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=64x64:r=12','-t','0.2','-c:v','libx264','-f','mp4',video],{windowsHide:true})
    expect(made.status, made.stderr.toString()).toBe(0)
    expect((await f.store.importFile(video)).content.contentKind).toBe('video')
    for (const [name, bytes] of [['fake.aac',Buffer.from([255,241,80,128,0,31,252,0])],['fake.m4a',Buffer.from('not an audio container')]] as const) {
      const path = join(f.root,name); await writeFile(path,bytes)
      expect((await f.store.importFile(path)).content.contentKind).toBe('file')
    }
  })

  it('deduplicates actual bytes and preserves Unicode text through a fresh store', async () => {
    const f = await fixture()
    const source = join(f.root, '你好.txt')
    await writeFile(source, '本地创作\nHello 🌏', 'utf8')
    const first = await f.store.importFile(source, { ownerOperationId: 'batch' })
    const second = await f.store.importFile(source, { ownerOperationId: 'batch' })
    expect(first.content.id).toBe(second.content.id)
    expect(first.reused).toBe(false); expect(second.reused).toBe(true)
    const reopened = new ManagedContentStore(f.root, f.database)
    const resolved = await reopened.resolve(first.content.id)
    expect(await readFile(resolved.filePath, 'utf8')).toBe('本地创作\nHello 🌏')
    expect(await f.database.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(1)
    expect(await readdir(join(f.root, 'workbench', 'staging'))).toEqual([])
  })
  it('never promotes active SVG/HTML or an image extension with non-image bytes to a preview', async () => {
    const f = await fixture()
    for (const name of ['active.svg', 'active.html', 'fake.png']) {
      const source = join(f.root, name)
      await writeFile(source, '<svg onload="alert(1)"><script>bad()</script></svg>')
      const { content } = await f.store.importFile(source)
      expect(content.contentKind).toBe('file')
      expect(content.mimeType).toBe('application/octet-stream')
      const response = await createWorkbenchContentHandler(f.store)(new Request(`hoodmagic-workbench://content/${content.id}`))
      expect(response.status).toBe(415)
    }
  })
  it('copies sources before publishing and refuses tampered content on later reads', async () => {
    const f = await fixture()
    const source = join(f.root, 'note.md')
    await writeFile(source, '# Original')
    const { content } = await f.store.importFile(source)
    await rm(source)
    const resolved = await f.store.resolve(content.id)
    expect(await readFile(resolved.filePath, 'utf8')).toBe('# Original')
    await writeFile(resolved.filePath, '# Replaced')
    await expect(f.store.resolve(content.id)).rejects.toThrow('integrity')
  })
  it('cancels before publication, rejects folders and malformed UTF-8, and leaves no staged file', async () => {
    const f = await fixture()
    const source = join(f.root, 'cancel.txt')
    await writeFile(source, 'Content')
    const signal = AbortSignal.abort()
    await expect(f.store.importFile(source, { signal })).rejects.toThrow()
    await expect(f.store.importFile(f.root)).rejects.toThrow('regular file')
    await writeFile(source, Buffer.from([0xff, 0xfe, 0xff]))
    await expect(f.store.importFile(source)).rejects.toThrow()
    expect(await readdir(join(f.root, 'workbench', 'staging'))).toEqual([])
  })
})

describe('controlled workbench media protocol', () => {
  it('supports bounded single ranges and rejects forged locators and active content types', async () => {
    const f = await fixture()
    const source = join(f.root, 'audio.wav')
    const bytes = Buffer.alloc(60)
    bytes.write('RIFF', 0); bytes.writeUInt32LE(52, 4); bytes.write('WAVE', 8)
    await writeFile(source, bytes)
    const { content } = await f.store.importFile(source)
    const handler = createWorkbenchContentHandler(f.store)
    const url = `hoodmagic-workbench://content/${content.id}`
    const response = await handler(new Request(url, { headers: { range: 'bytes=12-20' } }))
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 12-20/60')
    expect((await response.arrayBuffer()).byteLength).toBe(9)
    expect((await handler(new Request(url, { headers: { range: 'bytes=0-2,5-8' } }))).status).toBe(416)
    expect((await handler(new Request(url, { headers: { range: 'bytes=-0' } }))).status).toBe(416)
    expect((await handler(new Request(`${url}?path=C:/private`))).status).toBe(400)
    expect((await handler(new Request('hoodmagic-workbench://content/../../private'))).status).toBe(400)
    expect((await handler(new Request(url, { method: 'POST' }))).status).toBe(405)
  })
})
