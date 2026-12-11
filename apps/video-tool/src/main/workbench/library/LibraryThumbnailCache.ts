import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { LibraryEntry } from '../../../shared/workbench/libraryContracts'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { managedContentUrl, type ManagedContentStore } from './ManagedContentStore'

/** Small local derivatives only. Never fetches URLs or copies full videos during listing. */
export class LibraryThumbnailCache {
  private static readonly tasks = new WeakMap<ManagedContentStore, Map<string, Promise<string>>>()
  private readonly pending: Map<string, Promise<string>>
  constructor(private readonly managed: ManagedContentStore, private readonly store: WorkbenchStorePort) {
    this.pending = LibraryThumbnailCache.tasks.get(managed) ?? new Map()
    LibraryThumbnailCache.tasks.set(managed, this.pending)
  }

  async thumbnail(entry: LibraryEntry, filePath: string): Promise<string> {
    if (entry.source.kind === 'director_export') {
      const existing = await this.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'scene', ownerId: `director-preview:${workbenchFingerprint(entry.source.exportId)}`, referenceId: 'thumbnail' } })
      if (existing) {
        try {
          const verified = await this.managed.resolve(existing.id)
          if (verified.content.contentKind === 'image') return managedContentUrl(existing.id)
        } catch { /* A deleted derivative is recoverable from the original. */ }
      }
    }
    const signature = await this.signature(filePath), canonical = await realpath(filePath)
    const ownerId = `thumbnail-cache:${createHash('sha256').update(`${entry.contentKind}:${canonical}`).digest('hex')}`
    const referenceId = `v2:${createHash('sha256').update(signature).digest('hex')}`
    const key = `${ownerId}:${referenceId}`
    const previous = this.pending.get(key)
    if (previous) return previous
    const task = (async () => {
      const existing = await this.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'library', ownerId, referenceId } })
      if (existing) {
        try {
          const verified = await this.managed.resolve(existing.id)
          if (verified.content.contentKind === 'image') return managedContentUrl(existing.id)
        } catch { /* Regenerate only the derived cache. */ }
      }
      return this.generate(entry, canonical, ownerId, referenceId, signature)
    })()
    this.pending.set(key, task)
    try { return await task } finally { this.pending.delete(key) }
  }

  private async signature(filePath: string): Promise<string> {
    const info = await lstat(filePath)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('unsafe_thumbnail_original')
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
  }

  private async generate(entry: LibraryEntry, filePath: string, ownerId: string, referenceId: string, signature: string): Promise<string> {
    const directory = join(this.managed.directory, 'staging')
    await mkdir(directory, { recursive: true })
    // The generated filename is Main-only, and neither the cache root nor staging may be symlinks.
    for (const path of [this.managed.directory, directory]) {
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(path) !== path) throw new Error('unsafe_thumbnail_directory')
    }
    const temporary = join(directory, `thumbnail-${randomUUID()}.png`)
    try {
      if (entry.contentKind === 'image') {
        await sharp(filePath, { limitInputPixels: 100_000_000, failOn: 'error' }).rotate().resize({ width: 320, height: 240, fit: 'inside', withoutEnlargement: true }).png().toFile(temporary)
      } else {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', filePath, '-map', '0:v:0', '-an', '-frames:v', '1', '-vf', 'scale=320:240:force_original_aspect_ratio=decrease', '-threads', '1', '-n', temporary], { windowsHide: true, stdio: 'ignore', shell: false })
          const timeout = setTimeout(() => { child.kill(); reject(new Error('thumbnail_timeout')) }, 8000)
          child.once('error', () => { clearTimeout(timeout); reject(new Error('thumbnail_failed')) })
          child.once('exit', (code) => { clearTimeout(timeout); code === 0 ? resolve() : reject(new Error('thumbnail_failed')) })
        })
      }
      if (await this.signature(filePath) !== signature) throw new Error('thumbnail_source_changed')
      const imported = await this.managed.importFile(temporary, { originalName: 'thumbnail.png' })
      if (await this.signature(filePath) !== signature) throw new Error('thumbnail_source_changed')
      // This owner contains derivatives only; replacing it never releases an original/library root.
      await this.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'library', ownerId, roots: [{ referenceId, contentId: imported.content.id }] } })
      return managedContentUrl(imported.content.id)
    } finally { await unlink(temporary).catch(() => undefined) }
  }
}
