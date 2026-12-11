import { createHash } from 'node:crypto'
import { lstat, mkdir, opendir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { parseCanonicalUsageRecord } from '../../shared/usage/canonicalUsage'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import type { CanonicalUsageObservation, CanonicalUsageStorePort } from './CanonicalUsageStoreContracts'

/** A normalized receipt is durable before output decoding/materialization can fail. */
export class CanonicalUsageReceiptJournal {
  private readonly directory: string
  constructor(dataDirectory: string, private readonly store: CanonicalUsageStorePort) { this.directory = join(dataDirectory, 'canonical-usage', 'receipts') }

  async append(observation: CanonicalUsageObservation): Promise<void> {
    const safe: CanonicalUsageObservation = { record: parseCanonicalUsageRecord(observation.record), aliases: observation.aliases }
    const serialized = JSON.stringify(safe)
    if (Buffer.byteLength(serialized) > 65_536) throw new Error('usage_receipt_too_large')
    const digest = createHash('sha256').update(serialized).digest('hex')
    await serializeJsonPathOperation(this.directory, async () => {
      const path = join(this.directory, `${digest}.json`)
      try {
        await mkdir(this.directory, { recursive: true })
        await atomicWriteJson(path, safe)
      } catch {
        // Either durable store is sufficient. A read-only receipt directory must not
        // discard a response whose normalized usage can still be committed to SQLite.
        await this.store.canonicalUsage({ type: 'observe', input: safe })
        return
      }
      // A durable journal receipt is sufficient to let the result pipeline continue.
      // A transient SQLite error is retried by reconcile, never by re-POSTing to a provider.
      try {
        await this.store.canonicalUsage({ type: 'observe', input: safe })
      } catch { return }
      // A cleanup failure is not a failed generation; replaying this durable file is idempotent.
      await unlink(path).catch(() => undefined)
    })
  }

  async reconcile(onRecordFailure?: (error: unknown, identity: string) => void): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    await serializeJsonPathOperation(this.directory, async () => {
      const directory = await opendir(this.directory)
      for await (const entry of directory) {
        if (!/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue
        const path = join(this.directory, entry.name)
        try {
        const info = await lstat(path)
        if (!info.isFile() || info.isSymbolicLink() || info.size > 65_536) throw new Error('usage_receipt_invalid_file')
        const bytes = await readFile(path)
        const parsed: unknown = JSON.parse(bytes.toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || !('record' in parsed) || !('aliases' in parsed) || !Array.isArray(parsed.aliases) || parsed.aliases.length > 32 || Object.keys(parsed).some((key) => key !== 'record' && key !== 'aliases')) throw new Error('usage_receipt_invalid')
        const observation = { record: parseCanonicalUsageRecord(parsed.record), aliases: parsed.aliases } as CanonicalUsageObservation
        // Verify the normalized receipt identity, not the pretty-printed file bytes.
        if (createHash('sha256').update(JSON.stringify(observation)).digest('hex') !== entry.name.slice(0, -5)) throw new Error('usage_receipt_hash_mismatch')
        await this.store.canonicalUsage({ type: 'observe', input: observation })
        await unlink(path)
        } catch (error) {
          if (!onRecordFailure) throw error
          // Leave the receipt intact for a later repair/retry; other receipts remain independent.
          onRecordFailure(error, entry.name)
        }
      }
    })
  }
}
