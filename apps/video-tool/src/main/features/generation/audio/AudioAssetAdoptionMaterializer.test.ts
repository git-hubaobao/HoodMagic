import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { AssetItem } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AudioArtifactStore } from './AudioArtifactStore'
import {
  AudioAssetAdoptionMaterializerError,
  createMainAudioAssetAdoptionMaterializer,
} from './AudioAssetAdoptionMaterializer'

const directories: string[] = []
const root = resolve(process.cwd(), '..', '..', 'tmp')

const temporaryDirectory = async (): Promise<string> => {
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'audio-asset-adoption-materializer-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })))
})

const wav = (durationMs: number): Buffer => {
  const sampleRate = 8_000
  const dataBytes = (sampleRate * durationMs) / 1_000
  const bytes = Buffer.alloc(44 + dataBytes)
  bytes.write('RIFF', 0, 'ascii')
  bytes.writeUInt32LE(bytes.byteLength - 8, 4)
  bytes.write('WAVEfmt ', 8, 'ascii')
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(sampleRate, 24)
  bytes.writeUInt32LE(sampleRate, 28)
  bytes.writeUInt16LE(1, 32)
  bytes.writeUInt16LE(8, 34)
  bytes.write('data', 36, 'ascii')
  bytes.writeUInt32LE(dataBytes, 40)
  return bytes
}

const MP3 = Buffer.from('49443304000000000000fffb9064', 'hex')

const asset = (
  bytes: Uint8Array,
  overrides: Readonly<Partial<Pick<AssetItem, 'assetUrl' | 'mimeType' | 'name'>>> = {},
): AssetItem =>
  ({
    id: 'asset-audio-1',
    name: 'uploaded.wav',
    assetUrl: 'https://assets.example.test/isolated/uploaded.wav',
    assetType: 'Audio',
    status: 'Active',
    sourceType: 'remote',
    libraryKind: 'public_url',
    objectStorageVendor: 'aliyun-oss',
    objectStorageBucket: 'private-bucket',
    objectStorageKey: 'isolated/uploaded.wav',
    mimeType: 'audio/wav',
    sizeBytes: bytes.byteLength,
    contentHash: createHash('sha256').update(bytes).digest('hex'),
    ...overrides,
  }) as AssetItem

describe('MainAudioAssetAdoptionMaterializer', () => {
  it('materializes a verified remote audio asset into the controlled Audio Artifact Store', async () => {
    const directory = await temporaryDirectory()
    const bytes = wav(1_000)
    const source = asset(bytes)
    const downloadRemoteAudio = vi.fn(async () => ({ bytes, finalUrl: source.assetUrl }))
    const store = new AudioArtifactStore(join(directory, 'audio'), directory)
    const materializer = createMainAudioAssetAdoptionMaterializer({
      audioArtifactStore: store,
      downloadRemoteAudio,
      now: () => '2026-09-03T00:00:00.000Z',
    })

    const result = await materializer.materialize(source)
    const stored = await materializer.getMaterialized(source)

    if (!stored) throw new Error('Expected the controlled audio artifact to be materialized.')
    expect(result.url).toMatch(/^hoodmagic-media:\/\/artifact\/audio-adoption-/u)
    expect(stored).toMatchObject({
      contentHash: source.contentHash,
      sizeBytes: bytes.byteLength,
      mimeType: 'audio/wav',
      metadata: { format: 'wav', durationMs: 1_000 },
    })
    expect(await readFile(stored.filePath)).toEqual(bytes)
    expect(JSON.stringify(stored)).not.toContain(source.assetUrl)
    expect(downloadRemoteAudio).toHaveBeenCalledTimes(1)
  })

  it('rejects changed remote bytes before a controlled artifact can be published', async () => {
    const directory = await temporaryDirectory()
    const bytes = wav(1_000)
    const source = asset(bytes)
    const store = new AudioArtifactStore(join(directory, 'audio'), directory)
    const materializer = createMainAudioAssetAdoptionMaterializer({
      audioArtifactStore: store,
      downloadRemoteAudio: async () => ({ bytes: wav(2_000), finalUrl: source.assetUrl }),
    })

    await expect(materializer.materialize(source)).rejects.toEqual(
      new AudioAssetAdoptionMaterializerError('audio_materialization_invalid'),
    )
    await expect(materializer.getMaterialized(source)).resolves.toBeUndefined()
  })

  it('persists a compressed-audio duration derived from the verified controlled bytes', async () => {
    const directory = await temporaryDirectory()
    const source = asset(MP3, {
      name: 'uploaded.mp3',
      assetUrl: 'https://assets.example.test/isolated/uploaded.mp3',
      mimeType: 'audio/mpeg',
    })
    const parseAudioMetadata = vi.fn(async () => ({ durationSeconds: 1.25 }))
    const store = new AudioArtifactStore(join(directory, 'audio'), directory)
    const materializer = createMainAudioAssetAdoptionMaterializer({
      audioArtifactStore: store,
      downloadRemoteAudio: async () => ({ bytes: MP3, finalUrl: source.assetUrl }),
      parseAudioMetadata,
    })

    await materializer.materialize(source)
    const stored = await materializer.getMaterialized(source)

    expect(parseAudioMetadata).toHaveBeenCalledWith(MP3, 'audio/mpeg')
    expect(stored?.metadata).toMatchObject({ format: 'mp3', durationMs: 1_250 })
  })

  it('rejects a compressed remote audio asset whose verified bytes have no duration', async () => {
    const directory = await temporaryDirectory()
    const source = asset(MP3, {
      name: 'uploaded.mp3',
      assetUrl: 'https://assets.example.test/isolated/uploaded.mp3',
      mimeType: 'audio/mpeg',
    })
    const store = new AudioArtifactStore(join(directory, 'audio'), directory)
    const materializer = createMainAudioAssetAdoptionMaterializer({
      audioArtifactStore: store,
      downloadRemoteAudio: async () => ({ bytes: MP3, finalUrl: source.assetUrl }),
      parseAudioMetadata: async () => ({}),
    })

    await expect(materializer.materialize(source)).rejects.toEqual(
      new AudioAssetAdoptionMaterializerError('audio_materialization_invalid'),
    )
    await expect(materializer.getMaterialized(source)).resolves.toBeUndefined()
  })
})
