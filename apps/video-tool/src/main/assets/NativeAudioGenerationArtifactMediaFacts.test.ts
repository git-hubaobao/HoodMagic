import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthoritativeVideoReferenceResolver } from '../features/generation/video/authoritativeVideoReferenceResolver'
import { assertVideoModelMediaFacts } from '../features/generation/video/VideoModelMediaFacts'
import { resolveNativeAudioGenerationArtifactMediaFacts } from './NativeAudioGenerationArtifactMediaFacts'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})
const wav = (seconds = 2) => {
  const samples = 16000 * seconds, bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40)
  return bytes
}
async function fixture(recovery = false, bytes = wav()) {
  const directory = resolve(import.meta.dirname, '../../../../../tmp/native-audio-media-facts-tests', randomUUID())
  directories.push(directory)
  const content = join(directory, 'generated-results/audio/content')
  const manifests = join(directory, 'generated-results/audio/manifests')
  await mkdir(content, { recursive: true }); await mkdir(manifests, { recursive: true })
  const hash = createHash('sha256').update(bytes).digest('hex')
  const id = recovery ? 'audio-recovered' : 'audio-generated', runId = recovery ? 'run-recovered' : 'run-generated'
  const filePath = join(content, hash + '.wav'), manifestPath = join(manifests, id + '.json')
  const manifest = { schemaVersion: 1, id, runId, fileName: hash + '.wav', contentHash: hash,
    mimeType: 'audio/wav', sizeBytes: bytes.length, metadata: { format: 'wav', durationMs: 2000 },
    createdAt: '2026-10-17T00:00:00.000Z' }
  await writeFile(filePath, bytes); await writeFile(manifestPath, JSON.stringify(manifest))
  const artifact = { id, runId, workflowId: 'workflow', nodeId: 'soundtrack', mediaKind: 'audio',
    origin: 'provider_generation', availability: 'available', contentIdentity: 'sha256:' + hash,
    locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/' + id },
    // These claims are not measured facts and must not be converted or trusted.
    metadata: { sha256: hash, mimeType: 'audio/wav', sizeBytes: bytes.length, durationMs: 123000 },
  } as unknown as GenerationArtifact
  const run = { id: runId, workflowId: 'workflow', nodeId: 'soundtrack', mediaKind: 'audio',
    status: 'succeeded', artifactIds: [id], ...(recovery ? { submittedBy: 'recovery', retrySourceRunId: 'run-original-failed' } : {}),
  } as unknown as GenerationRun
  const request = { workflowId: 'workflow', providerId: 'provider', modelConfigId: 'avatar',
    reference: { kind: 'generation_artifact' as const, origin: 'provider_generation' as const, runId,
      artifactId: id, ownerNodeId: 'soundtrack', contentIdentity: artifact.contentIdentity, contentHash: hash,
      mediaKind: 'audio' as const, role: 'reference_audio' as const, order: 0 },
  }
  const promoter = vi.fn(async () => 'https://synthetic.invalid/exact-selected-audio.wav')
  const resolver = (measure = true) => createAuthoritativeVideoReferenceResolver({
    queries: { getRun: async () => run, getArtifacts: async () => [artifact] },
    readAsset: vi.fn(), promoteLocalAsset: vi.fn(), resolvePublicAsset: vi.fn(),
    promoteGenerationArtifact: promoter,
    ...(measure ? { resolveGenerationArtifactMediaFacts: (source: GenerationArtifact) => resolveNativeAudioGenerationArtifactMediaFacts(source, directory) } : {}),
  })
  return { directory, artifact, run, request, resolver, promoter, filePath, manifestPath, manifest, bytes }
}

describe('native audio reference facts', () => {
  it.each([false, true])('measures exact native audio through avatar resolution, recovery=%s', async recovery => {
    const f = await fixture(recovery), before = structuredClone(f.artifact)
    const result = await f.resolver().resolve(f.request)
    expect(result).toMatchObject({ runId: f.run.id, artifactId: f.artifact.id, contentIdentity: f.artifact.contentIdentity,
      mediaFacts: { mimeType: 'audio/wav', sizeBytes: f.bytes.length, durationSeconds: 2 } })
    expect(() => assertVideoModelMediaFacts(result?.mediaFacts, 'audio', 'kling-avatar')).not.toThrow()
    expect(f.promoter).toHaveBeenCalledWith(expect.objectContaining({
      runId: f.run.id, artifactId: f.artifact.id, nodeId: 'soundtrack', contentIdentity: f.artifact.contentIdentity,
    }))
    expect(f.artifact).toEqual(before)
    // A fresh resolver reloads the durable manifest; no in-memory receipt is needed.
    expect(await f.resolver().resolve(f.request)).toEqual(result)
    expect(JSON.parse(await readFile(f.manifestPath, 'utf8'))).toEqual(f.manifest)
  })
  it('reproduces the former missing-duration path without substituting milliseconds', async () => {
    const f = await fixture(true)
    const old = await f.resolver(false).resolve(f.request)
    expect(old?.mediaFacts?.durationSeconds).toBeUndefined()
    expect(() => assertVideoModelMediaFacts(old?.mediaFacts, 'audio', 'kling-avatar')).toThrow()
    const fixed = await f.resolver().resolve(f.request)
    expect(fixed?.mediaFacts?.durationSeconds).toBe(2)
  })
  it.each(['missing', 'tampered', 'wrong-run', 'wrong-hash', 'mime', 'size', 'companion-locator', 'unavailable'] as const)(
    'rejects %s native originals before promotion', async defect => {
      const f = await fixture(true)
      if (defect === 'missing') await rm(f.filePath)
      if (defect === 'tampered') {
        const altered = Buffer.from(f.bytes); altered[altered.length - 1] = 1
        await writeFile(f.filePath, altered)
      }
      if (defect === 'wrong-run') await writeFile(f.manifestPath, JSON.stringify({ ...f.manifest, runId: 'different-run' }))
      if (defect === 'wrong-hash') await writeFile(f.manifestPath, JSON.stringify({ ...f.manifest, contentHash: 'b'.repeat(64) }))
      const artifact = defect === 'mime' ? { ...f.artifact, metadata: { ...f.artifact.metadata, mimeType: 'audio/mpeg' } }
        : defect === 'size' ? { ...f.artifact, metadata: { ...f.artifact.metadata, sizeBytes: f.bytes.length + 1 } }
        : defect === 'companion-locator' ? { ...f.artifact, locator: { kind: 'controlled_local' as const, url: 'hoodmagic-media://artifact/companion-video' } }
        : defect === 'unavailable' ? { ...f.artifact, availability: 'missing' as const }
        : f.artifact
      await expect(resolveNativeAudioGenerationArtifactMediaFacts(artifact, f.directory)).rejects.toThrow()
      if (['missing', 'tampered', 'wrong-run', 'wrong-hash'].includes(defect)) {
        await expect(f.resolver().resolve(f.request)).rejects.toThrow()
        expect(f.promoter).not.toHaveBeenCalled()
      }
    },
  )
  it.each([Buffer.from('not an audio container'), wav(0)])('rejects incompatible bytes despite matching recorded hash and MIME', async bytes => {
    const f = await fixture(false, bytes)
    await expect(f.resolver().resolve(f.request)).rejects.toThrow()
    expect(f.promoter).not.toHaveBeenCalled()
  })
  it('does not introduce a permissive fallback for other media or locators', async () => {
    const f = await fixture()
    expect(await resolveNativeAudioGenerationArtifactMediaFacts({ ...f.artifact, mediaKind: 'video' }, f.directory)).toBeUndefined()
    expect(await resolveNativeAudioGenerationArtifactMediaFacts({ ...f.artifact,
      locator: { kind: 'remote_reference', url: 'https://synthetic.invalid/audio.wav' } }, f.directory)).toBeUndefined()
    await expect(resolveNativeAudioGenerationArtifactMediaFacts({ ...f.artifact,
      metadata: { ...f.artifact.metadata, sizeBytes: 15 * 1024 * 1024 + 1 } }, f.directory)).rejects.toThrow()
  })
})
