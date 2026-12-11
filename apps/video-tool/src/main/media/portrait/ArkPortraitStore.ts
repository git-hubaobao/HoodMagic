import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArkPortraitConnection, ArkPortraitGroup, ArkPortraitRegistration, ArkPortraitUploadFailure } from '../../../shared/ipc/arkPortraits'
import type { VideoInputMediaFacts } from '../../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'

type Mutable<T> = { -readonly [K in keyof T]: T[K] }
export type PortraitConnectionRow = Mutable<Omit<ArkPortraitConnection, 'credentialsConfigured' | 'callbackConfigured'>> & { encryptedCredentials: string; managementScope: string; callbackUrl?: string }
export type PortraitRegistrationRow = Mutable<Omit<ArkPortraitRegistration, 'executionEligible' | 'restriction'>> & {
  operationId: string; managementScope: string; projectName: string; contentIdentity: string; mediaFacts: VideoInputMediaFacts
  createdAt: string; source: 'own_upload'; attempt: 1
}
export type PortraitCatalog = { version: 1; uploadFailures?: ArkPortraitUploadFailure[]; connections: PortraitConnectionRow[]; groups: ArkPortraitGroup[]; registrations: PortraitRegistrationRow[]; sessions: { sessionId: string; connectionId: string; managementScope: string; token: string; expiresAt: string; status: 'pending' | 'verified' | 'expired' | 'failed' }[] }
const empty = (): PortraitCatalog => ({ version: 1, connections: [], groups: [], registrations: [], sessions: [], uploadFailures: [] })
export class ArkPortraitStore {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private readonly directory: string) {}
  async read(): Promise<PortraitCatalog> {
    try {
      const info = await lstat(join(this.directory, 'ark-portraits.json'))
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('ark_portrait_storage_invalid')
      const value = JSON.parse((await readBoundedRegularFile(join(this.directory, 'ark-portraits.json'), 8 * 1024 * 1024)).toString('utf8')) as PortraitCatalog
      if (value.version !== 1 || !Array.isArray(value.connections) || !Array.isArray(value.groups) || !Array.isArray(value.registrations) || !Array.isArray(value.sessions)) throw new Error('ark_portrait_storage_invalid')
      if (value.connections.length > 100 || value.registrations.length > 10000 || value.groups.length > 10000 || value.sessions.length > 1000) throw new Error('ark_portrait_storage_invalid')
      return value
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty(); throw new Error('ark_portrait_storage_invalid') }
  }
  transact<T>(change: (catalog: PortraitCatalog) => T | Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      const catalog = await this.read(), before = JSON.stringify(catalog)
      const result = await change(catalog), body = JSON.stringify(catalog)
      if (before !== body) {
        if (Buffer.byteLength(body) > 8 * 1024 * 1024) throw new Error('ark_portrait_storage_full')
        await mkdir(this.directory, { recursive: true })
        const temporary = join(this.directory, `ark-portraits.${randomUUID()}.tmp`)
        const handle = await open(temporary, 'wx')
        try { await handle.writeFile(body); await handle.sync() } finally { await handle.close() }
        try { await rename(temporary, join(this.directory, 'ark-portraits.json')) } finally { await unlink(temporary).catch(() => {}) }
      }
      return result
    })
    this.queue = task.catch(() => undefined)
    return task
  }
}
