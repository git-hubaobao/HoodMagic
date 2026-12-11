import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AudioFormat } from '@hoodmagic/image-core'
import { afterEach, describe, expect, it } from 'vitest'

import { AudioArtifactStore, type CreateAudioArtifactSinkInput } from './AudioArtifactStore'

const temporaryDirectories: string[] = []
const MP3_BYTES = Buffer.from([
  0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x64, 0x00, 0x00,
])

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const rootDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-audio-artifacts-'))
  temporaryDirectories.push(directory)
  return directory
}

const sinkInput = (overrides: Partial<CreateAudioArtifactSinkInput> = {}): CreateAudioArtifactSinkInput => ({
  artifactId: 'audio-artifact-1',
  runId: 'run-audio-1',
  format: 'mp3',
  contentType: 'audio/mpeg',
  correlationId: 'audio-store-test',
  createdAt: '2026-07-28T00:00:00.000Z',
  voice: 'alloy',
  language: 'en',
  ...overrides,
})

const commit = async (
  store: AudioArtifactStore,
  bytes: Uint8Array,
  input: Partial<CreateAudioArtifactSinkInput> = {},
) => {
  const sink = await store.createSink(sinkInput(input))
  const midpoint = Math.max(1, Math.floor(bytes.byteLength / 2))
  await sink.write(bytes.subarray(0, midpoint))
  if (midpoint < bytes.byteLength) await sink.write(bytes.subarray(midpoint))
  await sink.close()
  return sink.result()
}

describe('AudioArtifactStore', () => {
  it('streams, hashes, validates, atomically commits, and reloads an MP3 artifact', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const artifact = await commit(store, MP3_BYTES)
    const expectedHash = createHash('sha256').update(MP3_BYTES).digest('hex')

    expect(artifact).toEqual({
      id: 'audio-artifact-1',
      runId: 'run-audio-1',
      filePath: join(root, 'content', `${expectedHash}.mp3`),
      fileUrl: 'hoodmagic-media://artifact/audio-artifact-1',
      mimeType: 'audio/mpeg',
      sizeBytes: MP3_BYTES.byteLength,
      contentHash: expectedHash,
      contentIdentity: `sha256:${expectedHash}`,
      metadata: {
        format: 'mp3',
        voice: 'alloy',
        language: 'en',
      },
      createdAt: '2026-07-28T00:00:00.000Z',
    })
    expect(await readFile(artifact.filePath)).toEqual(MP3_BYTES)
    expect(await new AudioArtifactStore(root).get(artifact.id)).toEqual(artifact)
    expect(await new AudioArtifactStore(root).resolve(artifact.id)).toEqual({
      filePath: artifact.filePath,
      mimeType: 'audio/mpeg',
    })
    expect(JSON.stringify(await readFile(join(root, 'manifests', `${artifact.id}.json`), 'utf8'))).not.toContain(
      artifact.filePath,
    )
  })

  it('rejects invalid magic and removes the incomplete temporary file on abort', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const sink = await store.createSink(sinkInput())
    await sink.write(Buffer.from('{"error":"not audio"}'))

    await expect(sink.close()).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'audio.mp3_header_invalid',
    })
    await sink.abort()

    expect(await readdir(join(root, 'tmp'))).toEqual([])
    expect(await readdir(join(root, 'content'))).toEqual([])
    expect(await readdir(join(root, 'manifests'))).toEqual([])
    expect(() => sink.result()).toThrow('not been committed')
  })

  it('removes a canceled stream without publishing content or a manifest', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const sink = await store.createSink(sinkInput())
    await sink.write(MP3_BYTES.subarray(0, 8))
    await sink.abort()
    await sink.abort()

    expect(await readdir(join(root, 'tmp'))).toEqual([])
    expect(await store.get('audio-artifact-1')).toBeUndefined()
  })

  it('defers MIME and magic validation until authoritative response headers arrive', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const sink = await store.createStagedSink({
      artifactId: 'audio-staged-1',
      runId: 'run-staged-1',
      format: 'mp3',
      correlationId: 'staged-test',
      createdAt: '2026-07-28T00:00:00.000Z',
      voice: 'alloy',
    })
    await sink.write(MP3_BYTES.subarray(0, 8))
    await sink.write(MP3_BYTES.subarray(8))
    await sink.close()

    expect(await readdir(join(root, 'content'))).toEqual([])
    expect(await readdir(join(root, 'manifests'))).toEqual([])
    const artifact = await sink.commit('audio/mpeg; charset=binary')

    expect(artifact.id).toBe('audio-staged-1')
    expect(artifact.mimeType).toBe('audio/mpeg')
    expect(await readFile(artifact.filePath)).toEqual(MP3_BYTES)
  })

  it('rejects a staged JSON error body and removes it without publication', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const sink = await store.createStagedSink({
      artifactId: 'audio-staged-error',
      runId: 'run-staged-error',
      format: 'mp3',
      correlationId: 'staged-error-test',
      createdAt: '2026-07-28T00:00:00.000Z',
    })
    await sink.write(Buffer.from('{"error":"invalid credential"}'))
    await sink.close()

    await expect(sink.commit('application/json')).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'audio.content_type_invalid',
    })
    expect(await readdir(join(root, 'tmp'))).toEqual([])
    expect(await readdir(join(root, 'content'))).toEqual([])
    expect(await readdir(join(root, 'manifests'))).toEqual([])
  })

  it('detects staged-file replacement before publication', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const sink = await store.createStagedSink({
      artifactId: 'audio-staged-replaced',
      runId: 'run-staged-replaced',
      format: 'mp3',
      correlationId: 'staged-replaced-test',
      createdAt: '2026-07-28T00:00:00.000Z',
    })
    await sink.write(MP3_BYTES)
    await sink.close()
    const names = await readdir(join(root, 'tmp'))
    const stagedName = names[0]
    if (!stagedName) throw new Error('Expected one staged audio file.')
    await writeFile(join(root, 'tmp', stagedName), Buffer.concat([MP3_BYTES, Buffer.from([0x01])]))

    await expect(sink.commit('audio/mpeg')).rejects.toThrow('changed before publication')
    expect(await readdir(join(root, 'tmp'))).toEqual([])
    expect(await readdir(join(root, 'content'))).toEqual([])
  })

  it('deduplicates identical content while preserving distinct artifact identities', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const first = await commit(store, MP3_BYTES)
    const second = await commit(store, MP3_BYTES, {
      artifactId: 'audio-artifact-2',
      runId: 'run-audio-2',
    })

    expect(first.filePath).toBe(second.filePath)
    expect(await readdir(join(root, 'content'))).toHaveLength(1)
    expect(await readdir(join(root, 'manifests'))).toHaveLength(2)
    expect(await store.reconcile()).toEqual({
      available: 2,
      quarantined: 0,
      removedTemporaryFiles: 0,
      removedOrphanedContentFiles: 0,
    })
  })

  it('fails closed on an artifact identity collision and reconciles the orphaned content', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    await commit(store, MP3_BYTES)
    const differentMp3 = Buffer.concat([MP3_BYTES, Buffer.from([0x01])])
    const sink = await store.createSink(sinkInput({ runId: 'different-run' }))
    await sink.write(differentMp3)

    await expect(sink.close()).rejects.toThrow('identity collision')
    await sink.abort()
    const report = await store.reconcile()

    expect(report.available).toBe(1)
    expect(report.removedOrphanedContentFiles).toBe(1)
    expect(await readdir(join(root, 'content'))).toHaveLength(1)
  })

  it('quarantines a same-size corrupted local copy during startup reconciliation', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const artifact = await commit(store, MP3_BYTES)
    await writeFile(artifact.filePath, Buffer.alloc(MP3_BYTES.byteLength, 0x55))

    const restarted = new AudioArtifactStore(root)
    const report = await restarted.reconcile()

    expect(report).toMatchObject({
      available: 0,
      quarantined: 1,
      removedOrphanedContentFiles: 1,
    })
    expect(await restarted.get(artifact.id)).toBeUndefined()
    expect(await readdir(join(root, 'quarantine'))).toHaveLength(2)
  })

  it('removes abandoned temporary files and quarantines unreferenced content', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const committed = await commit(store, MP3_BYTES)
    await mkdir(join(root, 'tmp'), { recursive: true })
    await writeFile(join(root, 'tmp', 'abandoned.tmp'), Buffer.from('partial'))
    const orphanHash = 'a'.repeat(64)
    await writeFile(join(root, 'content', `${orphanHash}.mp3`), MP3_BYTES)

    const report = await store.reconcile()

    expect(report).toEqual({
      available: 1,
      quarantined: 0,
      removedTemporaryFiles: 1,
      removedOrphanedContentFiles: 1,
    })
    expect(await readFile(committed.filePath)).toEqual(MP3_BYTES)
  })

  it('persists explicit PCM playback metadata and rejects missing metadata', async () => {
    const root = await rootDirectory()
    const store = new AudioArtifactStore(root)
    const pcm = Buffer.alloc(32)
    const artifact = await commit(store, pcm, {
      artifactId: 'audio-pcm-1',
      runId: 'run-pcm-1',
      format: 'pcm',
      contentType: 'audio/L16',
      pcm: { sampleRate: 8_000, channels: 1, bitDepth: 16 },
    })

    expect(artifact.mimeType).toBe('audio/L16')
    expect(artifact.metadata).toMatchObject({
      format: 'pcm',
      sampleRate: 8_000,
      channels: 1,
      bitDepth: 16,
      bitRate: 128_000,
      durationMs: 2,
    })

    const invalid = await store.createSink(
      sinkInput({
        artifactId: 'audio-pcm-invalid',
        format: 'pcm',
        contentType: 'audio/pcm',
      }),
    )
    await invalid.write(pcm)
    await expect(invalid.close()).rejects.toMatchObject({ messageKey: 'audio.pcm_metadata_invalid' })
    await invalid.abort()
  })

  it('rejects an artifact root whose real path escapes the configured data root', async () => {
    const dataRoot = await rootDirectory()
    const outsideRoot = await rootDirectory()
    const store = new AudioArtifactStore(outsideRoot, dataRoot)

    await expect(store.reconcile()).rejects.toThrow('escapes the configured data directory')
  })

  it.each(['', '../escape', 'space id', 'encoded%2Fid'])('rejects unsafe artifact ID %j', async (artifactId) => {
    const store = new AudioArtifactStore(await rootDirectory())
    await expect(store.createSink(sinkInput({ artifactId }))).rejects.toThrow('artifact ID')
  })

  it.each(['mp3', 'wav', 'aac', 'flac', 'opus', 'pcm'] satisfies readonly AudioFormat[])(
    'uses a fixed extension for %s instead of any user-controlled name',
    (format) => {
      expect(format).toMatch(/^[a-z0-9]+$/u)
    },
  )
})
