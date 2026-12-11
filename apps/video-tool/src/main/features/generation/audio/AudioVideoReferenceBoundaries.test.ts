import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAudioReferenceResolver, type LocalAudioReferenceContent } from './AudioReferenceResolver'
import { inspectMp4Video } from '../../../assets/VideoInputMediaFacts'

// Main resolver integration: actual bounded disk read + actual ISO metadata/hash
// validation. Transport is deliberately an inert URL callback, not an upload or
// provider. Containers only supply metadata; no video playback claim is made.
const directories: string[] = []
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }) })
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const box = (name: string, payload: Buffer) => { const header = Buffer.alloc(8); header.writeUInt32BE(payload.length + 8); header.write(name, 4); return Buffer.concat([header, payload]) }
function mp4(durationMs: number) {
  const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(1280 * 65536, 76); tkhd.writeUInt32BE(720 * 65536, 80)
  const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(1000, 12); mdhd.writeUInt32BE(durationMs, 16)
  const hdlr = Buffer.alloc(20); hdlr.write('vide', 8)
  const stts = Buffer.alloc(16); stts.writeUInt32BE(1, 4); stts.writeUInt32BE(100, 8); stts.writeUInt32BE(40, 12)
  const stsd = Buffer.alloc(8); stsd.writeUInt32BE(1, 4)
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('trak', Buffer.concat([box('tkhd', tkhd), box('mdia', Buffer.concat([box('mdhd', mdhd), box('hdlr', hdlr), box('minf', box('stbl', Buffer.concat([box('stsd', Buffer.concat([stsd, box('avc1', Buffer.alloc(78))])), box('stts', stts)])))]))])))])
}
const policy = { acceptedMedia: ['video' as const], maxByMedia: { video: 1, image: 0, audio: 0 }, maxBytesPerReference: 1024 * 1024, minVideoDurationSeconds: 3, maxVideoDurationSeconds: 20, videoMimeTypes: ['video/mp4', 'video/quicktime'], allowsMixedMedia: false }
async function fixture(durationMs = 4000) {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-audio-video-boundary-')); directories.push(directory)
  const bytes = mp4(durationMs), filePath = join(directory, 'synthetic.mp4'), contentHash = hash(bytes)
  await writeFile(filePath, bytes)
  const candidate: LocalAudioReferenceContent = { mediaKind: 'video', filePath, contentHash, sizeBytes: bytes.length, mimeType: 'video/mp4', durationMs: 999999 }
  const contentId = contentHash + '.mp4'
  const reference = (source: 'asset' | 'workbench_content' | 'generation_artifact' = 'asset') => ({ source: source === 'asset' ? { kind: source, assetId: 'asset-original' } : source === 'workbench_content' ? { kind: source, contentId } : { kind: source, runId: 'run-original', artifactId: 'artifact-original' }, origin: source === 'generation_artifact' ? 'provider_generation' : 'uploaded_asset', mediaKind: 'video', contentIdentity: 'sha256:' + contentHash, contentHash, order: 0 })
  const artifact = { id: 'artifact-original', runId: 'run-original', workflowId: 'workflow-original', nodeId: 'node-original', mediaKind: 'video', role: 'video', origin: 'provider_generation', outputIndex: 0, isPrimary: true, availability: 'available', contentIdentity: 'sha256:' + contentHash, metadata: { contentHash }, locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-original' }, createdAt: '2026-10-18T00:00:00Z' }
  const resolveLocalAsset = vi.fn(async () => candidate)
  const resolveWorkbenchContent = vi.fn(async () => candidate)
  const resolveGenerationArtifact = vi.fn(async () => artifact as never)
  const resolveVideoArtifact = vi.fn(async () => candidate)
  const resolveVideoTransport = vi.fn(async () => 'https://synthetic.invalid/not-requested.mp4')
  const resolve = createAudioReferenceResolver({ audioArtifactStore: { get: vi.fn() }, resolveLocalAsset, resolveWorkbenchContent, resolveGenerationArtifact, resolveVideoArtifact, resolveVideoTransport })
  const invoke = (references = [reference()]) => resolve({ adapterId: 'kling.video-to-audio', workflowId: 'workflow-original', references, referencePolicy: policy, signal: new AbortController().signal })
  return { bytes, candidate, filePath, reference, artifact, invoke, resolveLocalAsset, resolveWorkbenchContent, resolveGenerationArtifact, resolveVideoArtifact, resolveVideoTransport }
}

describe('UX45 real Main video duration and pinned version boundaries (no supplier)', () => {
  it.each([2999, 3000, 20000, 20001])('uses actual ISO duration at %sms rather than persisted metadata', async durationMs => {
    const f = await fixture(durationMs)
    expect(inspectMp4Video(f.bytes).durationSeconds).toBe(durationMs / 1000)
    if (durationMs >= 3000 && durationMs <= 20000) {
      await expect(f.invoke()).resolves.toEqual([expect.objectContaining({ mediaKind: 'video', durationMs })])
      expect(f.resolveVideoTransport).toHaveBeenCalledOnce()
    } else {
      await expect(f.invoke()).rejects.toMatchObject({ code: 'audio_reference_duration_invalid' })
      expect(f.resolveVideoTransport).not.toHaveBeenCalled()
    }
  })
  it.each(['asset', 'workbench_content', 'generation_artifact'] as const)('resolves only the pinned %s original', async source => {
    const f = await fixture()
    await expect(f.invoke([f.reference(source)])).resolves.toEqual([expect.objectContaining({ durationMs: 4000 })])
    if (source === 'asset') expect(f.resolveLocalAsset).toHaveBeenCalledWith('asset-original')
    if (source === 'workbench_content') expect(f.resolveWorkbenchContent).toHaveBeenCalledWith(hash(f.bytes) + '.mp4')
    if (source === 'generation_artifact') expect(f.resolveGenerationArtifact).toHaveBeenCalledWith({ workflowId: 'workflow-original', runId: 'run-original', artifactId: 'artifact-original' })
    expect(f.resolveVideoTransport).toHaveBeenCalledOnce()
  })
  it('rejects same-size original bytes changed after snapshot freezing before transport', async () => {
    const f = await fixture(), changed = Buffer.from(f.bytes); changed[changed.length - 1] = changed[changed.length - 1]! ^ 1
    await writeFile(f.filePath, changed)
    await expect(f.invoke()).rejects.toMatchObject({ code: 'audio_reference_unavailable' })
    expect(f.resolveVideoTransport).not.toHaveBeenCalled()
  })
  it.each(['runId', 'id', 'workflowId', 'contentIdentity'] as const)('rejects changed generated version identity %s before transport', async key => {
    const f = await fixture()
    f.resolveGenerationArtifact.mockResolvedValue({ ...f.artifact, [key]: 'different-version' } as never)
    await expect(f.invoke([f.reference('generation_artifact')])).rejects.toMatchObject({ code: 'audio_reference_unavailable' })
    expect(f.resolveVideoArtifact).not.toHaveBeenCalled(); expect(f.resolveVideoTransport).not.toHaveBeenCalled()
  })
  it('rejects missing original and malformed bytes before transport', async () => {
    const f = await fixture()
    await rm(f.filePath)
    await expect(f.invoke()).rejects.toMatchObject({ code: 'audio_reference_unavailable' })
    expect(f.resolveVideoTransport).not.toHaveBeenCalled()
    const malformed = Buffer.from('not an MP4')
    await writeFile(f.filePath, malformed)
    const contentHash = hash(malformed)
    f.resolveLocalAsset.mockResolvedValue({ ...f.candidate, contentHash, sizeBytes: malformed.length })
    await expect(f.invoke([{ ...f.reference(), contentHash, contentIdentity: 'sha256:' + contentHash }])).rejects.toThrow()
    expect(f.resolveVideoTransport).not.toHaveBeenCalled()
  })
  it('rejects two videos and video/audio mix before reading or transporting any original', async () => {
    const f = await fixture()
    for (const second of [{ ...f.reference(), order: 1 }, { ...f.reference(), mediaKind: 'audio', order: 1 }]) await expect(f.invoke([f.reference(), second])).rejects.toMatchObject({ code: 'audio_reference_invalid' })
    expect(f.resolveLocalAsset).not.toHaveBeenCalled(); expect(f.resolveVideoTransport).not.toHaveBeenCalled()
  })
})
