import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { NativeMediaObservation, nativeObservationRuntimeFiles, nativeObservationResultSchema, type NativeMediaObservationRequest, type NativeObservationOriginal } from './NativeMediaObservation'
import { validateNativeDomainSchema } from './CreativeDomainToolContract'

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
async function fixture() {
  const bytes = await sharp({ create: { width: 8, height: 12, channels: 4, background: '#123456' } }).png().toBuffer()
  const source = { kind: 'generation_run' as const, id: 'run', revision: 4 }
  const original: NativeObservationOriginal = { ref: source, contentHash: sha(bytes), mediaKind: 'image', mimeType: 'image/png', sizeBytes: bytes.length, readBytes: async () => bytes }
  const authorize = vi.fn(async () => {}), readOriginal = vi.fn(async () => original)
  const input: NativeMediaObservationRequest = { source, artifactId: 'exact-output', expectedContentHash: original.contentHash, method: 'original', scope: { projectId: 'project', sessionId: 'session', operationId: 'observe' } }
  return { bytes, original, input, authorize, readOriginal, service: new NativeMediaObservation({ authorize, readOriginal }) }
}
describe('native bounded media observation', () => {
  it('delivers exact image bytes and immutable source metadata, and validates the complete output schema', async () => {
    const f = await fixture(), result = await f.service.observe(f.input)
    expect(result.media[0]).toMatchObject({ type: 'image', mimeType: 'image/png', data: f.bytes.toString('base64'), sourceHash: f.original.contentHash, sourceRevision: 4, method: 'original_image' })
    expect(() => validateNativeDomainSchema(nativeObservationResultSchema, result)).not.toThrow()
    const runtime = nativeObservationRuntimeFiles(result, true)
    expect(runtime.files[0]).toMatchObject({ type: 'file', mime: 'image/png', url: `data:image/png;base64,${f.bytes.toString('base64')}` })
    expect(nativeObservationRuntimeFiles(result, false)).toMatchObject({ files: [], limitations: [expect.stringContaining('does not support image')] })
  })
  it('requires an exact output choice and never treats a title/metadata object as observed pixels', async () => {
    const f = await fixture()
    await expect(f.service.observe({ ...f.input, artifactId: undefined } as unknown as NativeMediaObservationRequest)).rejects.toMatchObject({ diagnostics: [{ path: '$.artifactId', effect: 'none' }] })
    expect(f.readOriginal).not.toHaveBeenCalled()
  })
  it('refuses changed original version/hash and checks actual bytes independently', async () => {
    const f = await fixture()
    await expect(f.service.observe({ ...f.input, source: { ...f.input.source, revision: 5 } })).rejects.toMatchObject({ code: 'native_observation_rejected' })
    Object.assign(f.original, { readBytes: async () => new Uint8Array(f.bytes.length) })
    await expect(f.service.observe(f.input)).rejects.toMatchObject({ diagnostics: [{ path: '$.expectedContentHash' }] })
  })
  it('authorizes before reading any original bytes', async () => {
    const f = await fixture(), denied = new Error('scope revoked')
    f.authorize.mockRejectedValue(denied)
    await expect(f.service.observe(f.input)).rejects.toBe(denied)
    expect(f.readOriginal).not.toHaveBeenCalled()
  })
  it('rejects arbitrary caller URLs/paths inside the source identity', async () => {
    const f = await fixture()
    await expect(f.service.observe({ ...f.input, source: { ...f.input.source, filePath: 'C:/private/secret.png' } } as unknown as NativeMediaObservationRequest)).rejects.toMatchObject({ diagnostics: [{ path: '$.source.filePath', effect: 'none' }] })
    expect(f.authorize).not.toHaveBeenCalled()
  })
  it('records requested and actual sampled video-frame timestamps and does not claim motion or audio understanding', async () => {
    const f = await fixture(), sampleFrame = vi.fn(async (seconds: number) => ({ bytes: f.bytes, timestamp: seconds + 0.01 }))
    Object.assign(f.original, { mediaKind: 'video', mimeType: 'video/mp4', sampleFrame })
    const result = await f.service.observe({ ...f.input, method: 'video_frames', frameTimesSeconds: [0, 0.5] })
    expect(result.media).toHaveLength(2)
    expect(result.media[1]).toMatchObject({ method: 'sampled_video_frame', requestedFrameTimeSeconds: 0.5, frameTimeSeconds: 0.51 })
    expect(result.observation.limitations[0]).toContain('motion and audio were not observed')
    expect(() => validateNativeDomainSchema(nativeObservationResultSchema, result)).not.toThrow()
    await expect(f.service.observe(f.input)).rejects.toMatchObject({ diagnostics: [{ path: '$.method' }] })
  })
  it('exposes audio bytes only to compatible transports and accurately records embedded agent audio limitations', async () => {
    const f = await fixture(), bytes = Buffer.from('RIFF verified local audio fixture')
    Object.assign(f.original, { mediaKind: 'audio', mimeType: 'audio/wav', readBytes: async () => bytes, contentHash: sha(bytes), sizeBytes: bytes.length })
    const result = await f.service.observe({ ...f.input, expectedContentHash: sha(bytes) })
    expect(result.media[0]).toMatchObject({ type: 'audio', data: bytes.toString('base64'), method: 'original_audio' })
    expect(nativeObservationRuntimeFiles(result, true)).toMatchObject({ files: [], limitations: expect.arrayContaining([expect.stringContaining('has not heard')]) })
  })
  it('requires both exact library revisions and a real placement identity', async () => {
    const f = await fixture()
    await expect(f.service.observe({ ...f.input, source: { kind: 'library_entry', id: 'entry' } })).rejects.toMatchObject({ diagnostics: [{ path: '$.source.parentId' }] })
    expect(f.readOriginal).not.toHaveBeenCalled()
  })
  it('does not silently truncate an oversized original or accept forged runtime attachments', async () => {
    const f = await fixture()
    Object.assign(f.original, { sizeBytes: 9 * 1024 * 1024 })
    await expect(f.service.observe(f.input)).rejects.toMatchObject({ diagnostics: [{ path: '$.method' }] })
    Object.assign(f.original, { sizeBytes: f.bytes.length })
    const result = await f.service.observe(f.input)
    expect(() => nativeObservationRuntimeFiles({ ...result, media: result.media.map(item => ({ ...item, data: Buffer.from('forged').toString('base64') })) }, true)).toThrow('native_observation_runtime_media_invalid')
  })
})
