import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArkAssetMediaKind } from '../../shared/ipc/arkAssetDrafts'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { arkDraftText, arkDraftUri } from './ArkAssetDraftRequest'

export type ArkAssetDraftRow = {
  draftId: string
  modelConfigId: string
  connectionId: string
  scope: string
  label: string
  assetUri: string
  mediaKind: ArkAssetMediaKind
  stale: boolean
}
export type ArkAssetDraftCatalog = {
  version: 1
  rows: ArkAssetDraftRow[]
  selected: Record<string, string>
}
const empty = (): ArkAssetDraftCatalog => ({ version: 1, rows: [], selected: {} })
const keys = (row: object, names: readonly string[]) =>
  Object.keys(row).length === names.length && names.every(key => Object.hasOwn(row, key))
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Stores declarations, never remote proofs. Reading a copied file cannot grant execution. */
export class ArkAssetDraftStore {
  private catalog: ArkAssetDraftCatalog | undefined
  private tail: Promise<unknown> = Promise.resolve()
  constructor(private readonly directory: string) {}
  private path() { return join(this.directory, 'ark-asset-drafts.json') }
  private async load(): Promise<ArkAssetDraftCatalog> {
    if (this.catalog) return this.catalog
    let value: unknown
    try {
      const info = await lstat(this.path())
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('ark_asset_draft_storage_invalid')
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(
        await readBoundedRegularFile(this.path(), 2 * 1024 * 1024),
      ))
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        this.catalog = empty()
        return this.catalog
      }
      throw new Error('ark_asset_draft_storage_invalid')
    }
    if (!record(value) || !keys(value, ['version', 'rows', 'selected']) || value.version !== 1 ||
        !Array.isArray(value.rows) || value.rows.length > 2000 || !record(value.selected))
      throw new Error('ark_asset_draft_storage_invalid')
    const ids = new Set<string>()
    for (const item of value.rows) {
      if (!record(item) || !keys(item, ['draftId', 'modelConfigId', 'connectionId', 'scope', 'label', 'assetUri', 'mediaKind', 'stale']) ||
          typeof item.draftId !== 'string' || !/^ark-draft-[a-f0-9-]{36}$/u.test(item.draftId) || ids.has(item.draftId) ||
          typeof item.scope !== 'string' || !/^[a-f0-9]{64}$/u.test(item.scope) ||
          !['image', 'video', 'audio'].includes(String(item.mediaKind)) || typeof item.stale !== 'boolean')
        throw new Error('ark_asset_draft_storage_invalid')
      arkDraftText(item.modelConfigId)
      arkDraftText(item.connectionId)
      if (arkDraftText(item.label, 120) !== item.label || arkDraftUri(item.assetUri) !== item.assetUri)
        throw new Error('ark_asset_draft_storage_invalid')
      ids.add(item.draftId)
    }
    for (const [model, id] of Object.entries(value.selected)) {
      arkDraftText(model)
      if (typeof id !== 'string' || !value.rows.some(row => row.draftId === id && row.modelConfigId === model && !row.stale))
        throw new Error('ark_asset_draft_storage_invalid')
    }
    this.catalog = value as ArkAssetDraftCatalog
    return this.catalog
  }
  transact<T>(operation: (catalog: ArkAssetDraftCatalog) => Promise<T>): Promise<T> {
    const task = this.tail.then(async () => {
      const current = await this.load()
      const next = structuredClone(current)
      const result = await operation(next)
      if (JSON.stringify(current) !== JSON.stringify(next)) {
        const serialized = JSON.stringify(next)
        if (Buffer.byteLength(serialized, 'utf8') > 2 * 1024 * 1024)
          throw new Error('ark_asset_draft_catalog_full')
        await mkdir(this.directory, { recursive: true })
        const temporary = this.path() + '.' + randomUUID() + '.tmp'
        let created = false
        try {
          const handle = await open(temporary, 'wx')
          created = true
          try {
            await handle.writeFile(serialized, 'utf8')
            await handle.sync()
          } finally {
            await handle.close()
          }
          await rename(temporary, this.path())
          this.catalog = next
        } finally {
          if (created) await unlink(temporary).catch(error => {
            if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error
          })
        }
      }
      return result
    })
    this.tail = task.catch(() => undefined)
    return task
  }
}
