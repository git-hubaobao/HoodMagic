import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { inspectMp4Video } from '../../../assets/VideoInputMediaFacts'
import type { AudioAssociatedVideo } from './AudioProviderAdapter'

type AssociatedArtifact = NonNullable<GenerationArtifact['associatedArtifacts']>[number]
const validId = (id: string) => /^audio-video-[a-f0-9]{48}$/u.test(id)
export class AudioAssociatedVideoStore {
  constructor(readonly rootDirectory: string) {}
  async resolve(id: string): Promise<{ filePath: string; mimeType: string } | undefined> {
    if (!validId(id)) return undefined
    const filePath = join(this.rootDirectory, id + '.mp4')
    const info = await lstat(filePath).catch(() => undefined)
    if (!info?.isFile() || info.isSymbolicLink()) return undefined
    return { filePath, mimeType: 'video/mp4' }
  }
  async materialize(run: GenerationRun, parentArtifactId: string, sources: readonly AudioAssociatedVideo[],
    client: ProviderHttpClient, signal: AbortSignal, createdAt: string): Promise<readonly AssociatedArtifact[]> {
    if (sources.length > 4) throw new TypeError('Too many associated videos.')
    await mkdir(this.rootDirectory, { recursive: true })
    const artifacts: AssociatedArtifact[] = []
    for (const source of sources) {
      signal.throwIfAborted()
      const id = 'audio-video-' + createHash('sha256').update(run.id + ':' + source.id).digest('hex').slice(0,48)
      const filePath = join(this.rootDirectory, id + '.mp4')
      let bytes: Buffer
      const existing = await this.resolve(id)
      if (existing) bytes = await readFile(existing.filePath)
      else {
        const url = new URL(source.url)
        if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('Unsafe associated video locator.')
        // Dedicated download client strips credentials and rejects redirects.
        const response = await client.request({ method: 'GET', url, headers: {}, timeoutMs: 120_000,
          signal, correlationId: run.id, expectedContent: 'binary', maxResponseBytes: 200 * 1024 * 1024 })
        if (response.status !== 200) throw new Error('audio_associated_video_download_failed')
        bytes = Buffer.from(response.body)
        const facts = inspectMp4Video(bytes)
        if (!Number.isFinite(facts.durationSeconds) || !facts.durationSeconds || facts.durationSeconds > 120) throw new TypeError('Invalid associated video.')
        const temporary = filePath + '.partial'
        await writeFile(temporary, bytes)
        signal.throwIfAborted()
        await rename(temporary, filePath)
      }
      const facts = inspectMp4Video(bytes)
      const hash = createHash('sha256').update(bytes).digest('hex')
      artifacts.push({ version: 1, id, parentArtifactId, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId,
        mediaKind: 'video', role: 'soundtrack_video', availability: 'available',
        locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/' + id },
        contentIdentity: 'sha256:' + hash, createdAt,
        metadata: { storage: 'managed_local', mimeType: 'video/mp4', sha256: hash, sizeBytes: bytes.length,
          ...(facts.durationSeconds ? { durationMs: Math.round(facts.durationSeconds * 1000) } : {}) } })
    }
    return artifacts
  }
}
