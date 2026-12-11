import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import type { CreativeProjectService } from '../CreativeProjectService'
import { managedContentPreviewUrl } from '../../../shared/workbench/managedContentLocator'
import { createProductionNativeMediaObservation } from './createProductionNativeMediaObservation'
import type { NativeMediaObservationRequest } from './NativeMediaObservation'

async function fixture(kind: 'image' | 'video' | 'audio') {
  const root = resolve(import.meta.dirname, '../../../../../..', 'tmp/native-observation-production-reader', randomUUID())
  const blobs = join(root, 'workbench', 'blobs'); await mkdir(blobs, { recursive: true })
  let bytes: Buffer, mimeType: string, extension: string
  if (kind === 'image') { bytes = await sharp({ create: { width: 16, height: 12, channels: 4, background: '#579abc' } }).png().toBuffer(); mimeType = 'image/png'; extension = 'png' }
  else if (kind === 'video') {
    const path = join(root, 'fixture.mp4')
    await promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=16x16:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path], { windowsHide: true })
    bytes = await readFile(path); mimeType = 'video/mp4'; extension = 'mp4'
  } else {
    bytes = Buffer.alloc(44 + 1600)
    bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(1600, 40)
    mimeType = 'audio/wav'; extension = 'wav'
  }
  const hash = createHash('sha256').update(bytes).digest('hex'), contentId = `${hash}.${extension}`, path = join(blobs, contentId)
  await writeFile(path, bytes)
  const run = { id: 'run', revision: 3, workflowId: 'workflow', nodeId: 'native-source', status: 'succeeded', mediaKind: kind, artifactIds: ['artifact'], owner: { kind: 'chat', workspaceItemId: 'chat', messageId: 'message' } } as unknown as GenerationRun
  const artifact: GenerationArtifact = { id: 'artifact', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, mediaKind: kind, role: 'output', outputIndex: 0, isPrimary: true, availability: 'available', contentIdentity: `sha256:${hash}`, origin: 'transferred_generation', locator: { kind: 'controlled_local', url: managedContentPreviewUrl(contentId) }, metadata: { contentId, sha256: hash, mimeType, sizeBytes: bytes.length }, createdAt: '2026-11-12T00:00:00Z' }
  const assertTask = vi.fn(async () => {}), projects = { requireProject: async () => ({}), session: async () => ({ projectId: 'project' }), assertTask } as unknown as CreativeProjectService
  const core = { getVideoToolDataDir: () => root } as MainCoreRuntime
  const workflows = { getGenerationRuntimeHost: () => ({ queries: { requireRun: async () => run, getArtifacts: async () => [artifact] } }) } as unknown as MainWorkflowRuntime
  const input: NativeMediaObservationRequest = { source: { kind: 'generation_run', id: run.id, revision: run.revision }, artifactId: artifact.id, expectedContentHash: hash, method: kind === 'video' ? 'video_frames' : 'original', ...(kind === 'video' ? { frameTimesSeconds: [0, 0.4] } : {}), scope: { projectId: 'project', sessionId: 'session', operationId: 'observe' } }
  return { service: createProductionNativeMediaObservation({ core, workflows, projects }), input, path, bytes, assertTask, artifact }
}
describe('production Main native observation reader with real local media', () => {
  it.each(['image', 'audio'] as const)('reads the exact managed %s original bytes without supplier calls', async kind => {
    const f = await fixture(kind), result = await f.service.observe(f.input)
    expect(Buffer.from(result.media[0]!.data, 'base64')).toEqual(f.bytes)
    expect(result.media[0]!.sourceHash).toBe(f.input.expectedContentHash)
    expect(f.assertTask).toHaveBeenCalledWith('project', 'chat')
  })
  it('extracts actual timestamped PNG frames from the exact local video using the native ffmpeg path', async () => {
    const f = await fixture('video'), result = await f.service.observe(f.input)
    expect(result.media).toHaveLength(2)
    expect(result.media[1]).toMatchObject({ type: 'image', mimeType: 'image/png', requestedFrameTimeSeconds: 0.4, frameTimeSeconds: 0.4, method: 'sampled_video_frame' })
    expect(await sharp(Buffer.from(result.media[1]!.data, 'base64')).metadata()).toMatchObject({ width: 16, height: 16 })
  })
  it('refuses an actual corrupt original rather than observing a stale title or regenerated replacement', async () => {
    const f = await fixture('image'); await writeFile(f.path, Buffer.alloc(f.bytes.length))
    await expect(f.service.observe(f.input)).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
  })
  it('refuses a forged artifact locator outside managed storage', async () => {
    const f = await fixture('image'); Object.assign(f.artifact, { locator: { kind: 'controlled_local', url: 'file:///C:/private/secret.png' } })
    await expect(f.service.observe(f.input)).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
  })
})
