import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
  AudioReferenceResolutionError,
  createAudioReferenceResolver,
  type LocalAudioReferenceContent,
} from './AudioReferenceResolver'

const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
)
const MP3 = Buffer.from('49443304000000000000fffb9064', 'hex')

const reference = (
  mediaKind: 'audio' | 'image',
  id: string,
  bytes: Uint8Array,
  order: number,
  source: 'asset' | 'generation_artifact' = 'asset',
) =>
  ({
    sourceNodeId: `${mediaKind}-node`,
    sourcePortId: mediaKind,
    targetPortId: mediaKind === 'audio' ? 'referenceAudios' : 'referenceImages',
    source:
      source === 'asset'
        ? { kind: 'asset', assetId: id }
        : { kind: 'generation_artifact', artifactId: id, runId: `${id}-run` },
    origin: source === 'asset' ? 'uploaded_asset' : 'provider_generation',
    mediaKind,
    contentIdentity: `sha256:${hash(bytes)}`,
    contentHash: hash(bytes),
    role: `reference_${mediaKind}`,
    order,
    ...(source === 'asset' ? { assetId: id } : { artifactId: id, runId: `${id}-run` }),
  }) as const

const content = (
  mediaKind: 'audio' | 'image',
  bytes: Uint8Array,
  overrides: Partial<LocalAudioReferenceContent> = {},
): LocalAudioReferenceContent =>
  Object.freeze({
    mediaKind,
    filePath: 'C:\\private\\provider-secret\\reference.bin',
    mimeType: mediaKind === 'audio' ? 'audio/wav' : 'image/png',
    contentHash: hash(bytes),
    sizeBytes: bytes.byteLength,
    ...overrides,
  })

const resolver = (assets: Readonly<Record<string, LocalAudioReferenceContent | undefined>>) => {
  const readBoundedFile = vi.fn(async () => {
    const match = Object.values(assets).find((candidate) => candidate?.filePath)
    if (!match) throw new Error('missing')
    return match.mediaKind === 'audio' ? wav(1_000) : PNG
  })
  const resolveLocalAsset = vi.fn(async (id: string) => assets[id])
  const audioArtifactStore = { get: vi.fn() }
  return {
    resolve: createAudioReferenceResolver({ audioArtifactStore, resolveLocalAsset, readBoundedFile }),
    readBoundedFile,
    resolveLocalAsset,
    audioArtifactStore,
  }
}

describe('createAudioReferenceResolver', () => {
  it('enforces the cover-specific 6 second minimum separately from Seed references', async () => {
    const audio = wav(5_999)
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get: vi.fn() },
      resolveLocalAsset: vi.fn(async () => content('audio', audio)),
      readBoundedFile: vi.fn(async () => audio),
    })
    const refs = [reference('audio', 'cover-source', audio, 0)]
    const policy = {
      acceptedMedia: ['audio' as const],
      maxByMedia: { audio: 1, image: 0 },
      maxBytesPerReference: 50 * 1024 * 1024,
      minAudioDurationSeconds: 6,
      maxAudioDurationSeconds: 360,
      audioFormats: ['mp3' as const, 'wav' as const, 'flac' as const],
      allowsMixedMedia: false,
    }
    await expect(resolve({ adapterId: 'minimax.music', references: refs, referencePolicy: policy,
      signal: new AbortController().signal })).rejects.toMatchObject({
      code: 'audio_reference_duration_invalid',
    })
    await expect(resolve({ adapterId: 'volcengine.seed-audio', references: refs,
      signal: new AbortController().signal })).resolves.toHaveLength(1)
  })
  it('does not resolve any source for a text-only request', async () => {
    const fixture = resolver({})

    await expect(
      fixture.resolve({
        adapterId: 'volcengine.seed-audio',
        references: [],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual([])

    expect(fixture.resolveLocalAsset).not.toHaveBeenCalled()
    expect(fixture.readBoundedFile).not.toHaveBeenCalled()
  })

  it('materializes canonical audio identities in reference order as Main-owned Base64', async () => {
    const audio = wav(1_000)
    const first = content('audio', audio, { filePath: 'C:\\private\\first.wav' })
    const second = content('audio', audio, { filePath: 'C:\\private\\second.wav' })
    const readBoundedFile = vi.fn(async (filePath: string) => (filePath === first.filePath ? audio : audio))
    const resolveLocalAsset = vi.fn(async (id: string) => (id === 'first' ? first : second))
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get: vi.fn() },
      resolveLocalAsset,
      readBoundedFile,
    })

    const result = await resolve({
      adapterId: 'volcengine.seed-audio',
      references: [reference('audio', 'second', audio, 2), reference('audio', 'first', audio, 1)],
      signal: new AbortController().signal,
    })

    expect(result).toEqual([
      expect.objectContaining({
        id: 'audio-1',
        mediaKind: 'audio',
        format: 'wav',
        mimeType: 'audio/wav',
        durationMs: 1_000,
        transport: { kind: 'base64', data: audio.toString('base64') },
      }),
      expect.objectContaining({
        id: 'audio-2',
        mediaKind: 'audio',
        transport: { kind: 'base64', data: audio.toString('base64') },
      }),
    ])
    expect(resolveLocalAsset.mock.calls.map(([id]) => id)).toEqual(['first', 'second'])
    expect(JSON.stringify(result)).not.toContain('C:\\private')
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(JSON.stringify(result)).not.toContain('http')
  })

  it('materializes a verified image reference as Base64', async () => {
    const image = content('image', PNG)
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get: vi.fn() },
      resolveLocalAsset: vi.fn(async () => image),
      readBoundedFile: vi.fn(async () => PNG),
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        references: [reference('image', 'image-1', PNG, 0)],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'image-1',
        mediaKind: 'image',
        mimeType: 'image/png',
        transport: { kind: 'base64', data: PNG.toString('base64') },
      }),
    ])
  })

  it('materializes a generated audio Artifact through the controlled AudioArtifactStore', async () => {
    const audio = wav(1_000)
    const get = vi.fn(async () =>
      Object.freeze({
        id: 'generated-audio',
        runId: 'generated-audio-run',
        filePath: 'C:\\private\\audio-store\\content.wav',
        fileUrl: 'hoodmagic-media://artifact/generated-audio',
        mimeType: 'audio/wav',
        sizeBytes: audio.byteLength,
        contentHash: hash(audio),
        contentIdentity: `sha256:${hash(audio)}`,
        metadata: { format: 'wav' as const, durationMs: 1_000 },
        createdAt: '2026-09-03T00:00:00.000Z',
      }),
    )
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get },
      resolveLocalAsset: vi.fn(),
      readBoundedFile: vi.fn(async () => audio),
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        references: [reference('audio', 'generated-audio', audio, 0, 'generation_artifact')],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'audio-1',
        mediaKind: 'audio',
        transport: { kind: 'base64', data: audio.toString('base64') },
      }),
    ])
    expect(get).toHaveBeenCalledWith('generated-audio')
  })

  it('resolves an adopted Audio-to-Audio reference only through its exact generation artifact identity', async () => {
    const audio = wav(1_000)
    const artifactId = 'downstream-audio-artifact'
    const runId = `${artifactId}-run`
    const controlledArtifactId = 'audio-adoption-materialized'
    const stored = Object.freeze({
      id: controlledArtifactId,
      runId: 'asset-adoption-remote-audio',
      filePath: 'C:\\private\\audio-store\\materialized.wav',
      fileUrl: `hoodmagic-media://artifact/${controlledArtifactId}`,
      mimeType: 'audio/wav',
      sizeBytes: audio.byteLength,
      contentHash: hash(audio),
      contentIdentity: `sha256:${hash(audio)}`,
      metadata: { format: 'wav' as const, durationMs: 1_000 },
      createdAt: '2026-09-03T00:00:00.000Z',
    })
    const get = vi.fn(async (id: string) => (id === controlledArtifactId ? stored : undefined))
    const resolveGenerationArtifact = vi.fn(
      async ({ workflowId, runId: requestedRunId, artifactId: requestedArtifactId }) =>
        workflowId === 'workflow-audio-1' && requestedRunId === runId && requestedArtifactId === artifactId
          ? ({
              id: artifactId,
              runId,
              workflowId,
              nodeId: 'upstream-audio-1',
              mediaKind: 'audio',
              origin: 'provider_generation',
              role: 'audio',
              outputIndex: 0,
              isPrimary: true,
              availability: 'available',
              locator: { kind: 'controlled_local', url: stored.fileUrl },
              contentIdentity: stored.contentIdentity,
              metadata: {},
              createdAt: stored.createdAt,
            } as never)
          : undefined,
    )
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get },
      resolveLocalAsset: vi.fn(),
      resolveGenerationArtifact,
      readBoundedFile: vi.fn(async () => audio),
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        workflowId: 'workflow-audio-1',
        references: [reference('audio', artifactId, audio, 0, 'generation_artifact')],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'audio-1',
        mediaKind: 'audio',
        transport: { kind: 'base64', data: audio.toString('base64') },
      }),
    ])
    expect(resolveGenerationArtifact).toHaveBeenCalledWith({
      workflowId: 'workflow-audio-1',
      runId,
      artifactId,
    })
    expect(get).toHaveBeenCalledWith(controlledArtifactId)
    expect(get).not.toHaveBeenCalledWith(artifactId)
  })

  it('does not bypass the authoritative generation lookup with a direct artifact-store read', async () => {
    const audio = wav(1_000)
    const get = vi.fn()
    const resolveGenerationArtifact = vi.fn(async () => undefined)
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get },
      resolveLocalAsset: vi.fn(),
      resolveGenerationArtifact,
      readBoundedFile: vi.fn(async () => audio),
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        workflowId: 'other-workflow',
        references: [reference('audio', 'cross-workflow-audio', audio, 0, 'generation_artifact')],
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(new AudioReferenceResolutionError('audio_reference_unavailable'))

    expect(resolveGenerationArtifact).toHaveBeenCalledWith({
      workflowId: 'other-workflow',
      runId: 'cross-workflow-audio-run',
      artifactId: 'cross-workflow-audio',
    })
    expect(get).not.toHaveBeenCalled()
  })

  it('derives compressed-audio duration from the verified bytes rather than persisted asset metadata', async () => {
    const parseAudioMetadata = vi.fn(async () => ({ durationSeconds: 1.25 }))
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get: vi.fn() },
      resolveLocalAsset: vi.fn(async () => content('audio', MP3, { mimeType: 'audio/mpeg', durationMs: 29_999 })),
      readBoundedFile: vi.fn(async () => MP3),
      parseAudioMetadata,
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        references: [reference('audio', 'compressed-audio', MP3, 0)],
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        format: 'mp3',
        mimeType: 'audio/mpeg',
        durationMs: 1_250,
        transport: { kind: 'base64', data: MP3.toString('base64') },
      }),
    ])
    expect(parseAudioMetadata).toHaveBeenCalledWith(MP3, 'audio/mpeg')
  })

  it('rejects mixed references before resolving local files', async () => {
    const audio = wav(1_000)
    const fixture = resolver({
      audio: content('audio', audio),
      image: content('image', PNG),
    })

    await expect(
      fixture.resolve({
        adapterId: 'volcengine.seed-audio',
        references: [reference('audio', 'audio', audio, 0), reference('image', 'image', PNG, 1)],
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(new AudioReferenceResolutionError('audio_reference_invalid'))

    expect(fixture.resolveLocalAsset).not.toHaveBeenCalled()
    expect(fixture.readBoundedFile).not.toHaveBeenCalled()
  })

  it.each([
    ['invalid bytes', Buffer.from('not-audio'), content('audio', Buffer.from('not-audio')), 'audio_reference_invalid'],
    ['overlong duration', wav(30_001), content('audio', wav(30_001)), 'audio_reference_duration_invalid'],
  ] as const)('fails closed for %s', async (_label, bytes, source, code) => {
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get: vi.fn() },
      resolveLocalAsset: vi.fn(async () => source),
      readBoundedFile: vi.fn(async () => bytes),
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        references: [reference('audio', 'asset-1', bytes, 0)],
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(new AudioReferenceResolutionError(code))
  })

  it('fails with a redacted code when a canonical identity cannot materialize', async () => {
    const audio = wav(1_000)
    const resolve = createAudioReferenceResolver({
      audioArtifactStore: { get: vi.fn() },
      resolveLocalAsset: vi.fn(async () => undefined),
      readBoundedFile: vi.fn(),
    })

    await expect(
      resolve({
        adapterId: 'volcengine.seed-audio',
        references: [reference('audio', 'missing-asset', audio, 0)],
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(new AudioReferenceResolutionError('audio_reference_unavailable'))
  })
})
