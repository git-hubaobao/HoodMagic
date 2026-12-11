import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'
import { VideoAnnotationService } from '../../videos/VideoAnnotationService'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { verifiedWorkbenchVideoOriginal } from './CanvasMediaWindowVideoOriginal'

describe('transferred Canvas original through real FFmpeg annotation capture', () => {
  it('uses only the verified workbench original, captures/saves/prepares an editable frame, and rejects corruption', async () => {
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-transferred-annotation', randomUUID())
    await mkdir(directory, { recursive: true })
    const generated = resolve(directory, 'fixture.mp4')
    await promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=128x72:r=6:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', generated], { windowsHide: true })
    const bytes = await readFile(generated), hash = createHash('sha256').update(bytes).digest('hex')
    const id = `${hash}.mp4`, root = resolve(directory, 'workbench/blobs')
    await mkdir(root, { recursive: true }); await writeFile(resolve(root, id), bytes)
    const artifact: GenerationArtifact = { id: 'artifact', runId: 'run', workflowId: 'workflow', nodeId: 'source', mediaKind: 'video', origin: 'transferred_generation', role: 'video_output', outputIndex: 0, isPrimary: true, createdAt: '2026-10-06T00:00:00.000Z', availability: 'available', contentIdentity: `sha256:${hash}`, locator: { kind: 'controlled_local', url: `hoodmagic-media://workbench/${id}` }, metadata: { contentId: id, sha256: hash, mimeType: 'video/mp4', sizeBytes: bytes.length } }
    const source = { kind: 'generation_artifact' as const, runId: 'run', artifactId: 'artifact' }
    const annotations = new VideoAnnotationService({ directory: resolve(directory, 'local-assets/video-annotations'), allowedRoots: [root], resolveSource: async input => input.kind === 'generation_artifact' && input.runId === source.runId && input.artifactId === source.artifactId ? verifiedWorkbenchVideoOriginal(artifact, directory) : undefined })
    const frame = await annotations.capture({ source, timestamp: 1 })
    expect(frame.width).toBe(128); expect(frame.height).toBe(72); expect(frame.sourceRevision).toBe(hash)
    const reference = await annotations.save({ source, keyframes: [{ frameId: frame.id, objects: [{ id: 'mark', type: 'rectangle', color: '#ff0000', width: 0.01, points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }] }] }], editRange: { startSeconds: 0, endSeconds: 3 } })
    expect((await annotations.prepare(reference, source)).frames).toHaveLength(1)
    await writeFile(resolve(root, id), Buffer.alloc(bytes.length))
    expect(await verifiedWorkbenchVideoOriginal(artifact, directory)).toBeUndefined()
    await expect(annotations.capture({ source, timestamp: 2 })).rejects.toThrow()
  }, 20000)
})
