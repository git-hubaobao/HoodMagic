import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { SafeStorageLike } from '../../../credentials/credentialStoreContracts'
import type { NormalizedAudioProviderResult } from './AudioProviderAdapter'

type AudioResult = Exclude<NormalizedAudioProviderResult, { mode: 'polling' }>
export type AudioResultReceipt = Readonly<{ runId: string; receivedAt: string; result: AudioResult }>
export type AudioTaskReceipt = Readonly<{ runId: string; receivedAt: string; pollToken: string; bindingFingerprint: string }>
export type AudioReceiptCipher = SafeStorageLike
const retentionMs = 7 * 24 * 60 * 60 * 1000
const unavailable = (): Error => Object.assign(new Error('audio_result_receipt_unavailable'), { code: 'audio_result_receipt_unavailable' })

/** Main-private custody. Signed locators are OS-encrypted; never exported with runs or diagnostics. */
export class AudioResultReceiptStore {
  constructor(private readonly directory: string, private readonly options: Readonly<{ cipher?: AudioReceiptCipher; now?: () => number }> = {}) {}
  private withDatabase<T>(operation: (database: DatabaseSync) => T): T {
    mkdirSync(this.directory, { recursive: true })
    const database = new DatabaseSync(join(this.directory, 'audio-result-receipts.sqlite'))
    try {
      database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS audio_result_receipts (run_id TEXT PRIMARY KEY, received_at TEXT NOT NULL, metadata TEXT NOT NULL, audio BLOB); CREATE TABLE IF NOT EXISTS audio_task_receipts (run_id TEXT PRIMARY KEY, received_at TEXT NOT NULL, poll_token TEXT NOT NULL, binding_fingerprint TEXT NOT NULL)')
      return operation(database)
    } finally { database.close() }
  }
  putTask(receipt: AudioTaskReceipt): void {
    if (!/^[A-Za-z0-9._:-]{1,256}$/u.test(receipt.pollToken) || !/^[a-f0-9]{64}$/u.test(receipt.bindingFingerprint)) throw unavailable()
    this.withDatabase(database => {
      const existing = database.prepare('SELECT poll_token, binding_fingerprint FROM audio_task_receipts WHERE run_id=?').get(receipt.runId)
      if (existing && (existing.poll_token !== receipt.pollToken || existing.binding_fingerprint !== receipt.bindingFingerprint)) throw unavailable()
      database.prepare('INSERT OR IGNORE INTO audio_task_receipts VALUES (?, ?, ?, ?)').run(receipt.runId, receipt.receivedAt, receipt.pollToken, receipt.bindingFingerprint)
    })
  }
  getTask(runId: string): AudioTaskReceipt | undefined {
    return this.withDatabase(database => {
      const row = database.prepare('SELECT received_at, poll_token, binding_fingerprint FROM audio_task_receipts WHERE run_id=?').get(runId)
      if (!row) return undefined
      if (typeof row.poll_token !== 'string' || !/^[A-Za-z0-9._:-]{1,256}$/u.test(row.poll_token) ||
          typeof row.binding_fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(row.binding_fingerprint)) throw unavailable()
      return { runId, receivedAt: String(row.received_at), pollToken: row.poll_token, bindingFingerprint: row.binding_fingerprint }
    })
  }
  private encode(result: AudioResult): Readonly<{ metadata: string; audio: Uint8Array | null }> {
    const { associatedVideos, ...plainResult } = result
    let encryptedAssociatedVideos: string | undefined
    if (associatedVideos?.length) {
      const cipher = this.options.cipher
      if (!cipher?.isEncryptionAvailable() || associatedVideos.length > 4) throw unavailable()
      encryptedAssociatedVideos = cipher.encryptString(JSON.stringify(associatedVideos)).toString('base64')
    }
    const safeResult = { ...plainResult, ...(encryptedAssociatedVideos ? { encryptedAssociatedVideos } : {}) }
    if (safeResult.mode === 'immediate') {
      if (safeResult.audio.byteLength > 64 * 1024 * 1024) throw unavailable()
      const { audio, ...metadata } = safeResult
      return { metadata: JSON.stringify({ schemaVersion: 1, ...metadata }), audio }
    }
    const cipher = this.options.cipher
    if (!cipher?.isEncryptionAvailable()) throw unavailable()
    const { url, ...metadata } = safeResult
    try {
      return { metadata: JSON.stringify({ schemaVersion: 1, ...metadata, encryptedLocator: cipher.encryptString(url).toString('base64') }), audio: null }
    } catch { throw unavailable() }
  }
  put(receipt: AudioResultReceipt): void {
    const encoded = this.encode(receipt.result)
    this.withDatabase(database => database.prepare('INSERT OR IGNORE INTO audio_result_receipts VALUES (?, ?, ?, ?)')
      .run(receipt.runId, receipt.receivedAt, encoded.metadata, encoded.audio))
  }
  replaceResult(runId: string, result: AudioResult): void {
    const encoded = this.encode(result)
    this.withDatabase(database => database.prepare('UPDATE audio_result_receipts SET metadata=?, audio=? WHERE run_id=?')
      .run(encoded.metadata, encoded.audio, runId))
  }
  get(runId: string): AudioResultReceipt | undefined {
    return this.withDatabase(database => {
      const row = database.prepare('SELECT received_at, metadata, audio FROM audio_result_receipts WHERE run_id=?').get(runId)
      if (!row) return undefined
      const now = this.options.now?.() ?? Date.now()
      const receivedAt = Date.parse(row.received_at as string)
      if (!Number.isFinite(receivedAt) || now - receivedAt > retentionMs) {
        database.prepare('DELETE FROM audio_result_receipts WHERE run_id=?').run(runId)
        return undefined
      }
      const raw = JSON.parse(row.metadata as string) as Record<string, unknown>
      if (raw.schemaVersion !== 1 || !['immediate', 'remote_audio'].includes(String(raw.mode)) ||
        !['mp3', 'wav', 'opus', 'flac', 'pcm'].includes(String(raw.format)) ||
        typeof raw.subtitleAvailable !== 'boolean' ||
        (raw.contentType !== undefined && (typeof raw.contentType !== 'string' || raw.contentType.length > 128)) ||
        (raw.providerRequestId !== undefined && (typeof raw.providerRequestId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(raw.providerRequestId))) ||
        (raw.expiresAt !== undefined && (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt)))) throw unavailable()
      const { schemaVersion: _version, encryptedLocator, encryptedAssociatedVideos, ...metadata } = raw
      if (encryptedAssociatedVideos !== undefined) {
        const cipher = this.options.cipher
        if (typeof encryptedAssociatedVideos !== 'string' || !cipher?.isEncryptionAvailable()) throw unavailable()
        try {
          const videos: unknown = JSON.parse(cipher.decryptString(Buffer.from(encryptedAssociatedVideos, 'base64')))
          if (!Array.isArray(videos) || videos.length > 4 || videos.some(video => !video || typeof video.id !== 'string' || typeof video.url !== 'string')) throw unavailable()
          metadata.associatedVideos = videos
        } catch { throw unavailable() }
      }
      if (metadata.mode === 'immediate') {
        if (!(row.audio instanceof Uint8Array)) throw unavailable()
        return { runId, receivedAt: row.received_at as string, result: { ...metadata, audio: row.audio } as AudioResult }
      }
      // Keep the expired receipt classification, but erase the now-useless signed locator.
      if (typeof metadata.expiresAt === 'number' && metadata.expiresAt <= now) {
        database.prepare('UPDATE audio_result_receipts SET metadata=? WHERE run_id=?')
          .run(JSON.stringify({ ...raw, encryptedLocator: undefined }), runId)
        return { runId, receivedAt: row.received_at as string, result: { ...metadata, url: '' } as AudioResult }
      }
      const cipher = this.options.cipher
      if (typeof encryptedLocator !== 'string' || !cipher?.isEncryptionAvailable()) throw unavailable()
      try {
        return { runId, receivedAt: row.received_at as string,
          result: { ...metadata, url: cipher.decryptString(Buffer.from(encryptedLocator, 'base64')) } as AudioResult }
      } catch { throw unavailable() }
    })
  }
  listRunIds(): readonly string[] {
    return this.withDatabase(database => database.prepare('SELECT run_id FROM audio_result_receipts UNION SELECT run_id FROM audio_task_receipts').all().map(row => String(row.run_id)))
  }
  delete(runId: string): void {
    this.withDatabase(database => {
      database.prepare('DELETE FROM audio_result_receipts WHERE run_id=?').run(runId)
      database.prepare('DELETE FROM audio_task_receipts WHERE run_id=?').run(runId)
    })
  }
  complete(runId: string): void { this.delete(runId) }
  prune(): void {
    const before = new Date((this.options.now?.() ?? Date.now()) - retentionMs).toISOString()
    this.withDatabase(database => database.prepare('DELETE FROM audio_result_receipts WHERE received_at < ?').run(before))
  }
}
