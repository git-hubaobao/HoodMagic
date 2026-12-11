import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { registerManagedMediaArtifactProtocol } from './registerManagedMediaArtifactProtocol'

const VIDEO_ARTIFACT_ID = 'artifact-video-1'
const AUDIO_ARTIFACT_ID = 'artifact-audio-1'

const captureHandler = () => {
  let handler: ((request: Request) => Promise<Response>) | undefined
  return {
    handle: (_scheme: 'hoodmagic-media', registeredHandler: (request: Request) => Promise<Response>) => {
      handler = registeredHandler
    },
    requireHandler: () => {
      if (!handler) throw new Error('Expected controlled media handler to be registered.')
      return handler
    },
  }
}

describe('registerManagedMediaArtifactProtocol', () => {
  it('serves a V2 video through the controlled protocol before consulting fallback media', async () => {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-managed-media-video-'))
    const videoPath = join(rootDirectory, 'artifact-video-1.mp4')
    await writeFile(videoPath, Buffer.from('video bytes'))
    const registrar = captureHandler()
    const resolveVideoArtifact = vi.fn(async (artifactId: string) =>
      artifactId === VIDEO_ARTIFACT_ID ? { filePath: videoPath, mimeType: 'video/mp4' } : undefined,
    )
    const resolveFallbackArtifact = vi.fn(async () => undefined)

    registerManagedMediaArtifactProtocol({
      allowedRootDirectories: [rootDirectory],
      resolveVideoArtifact,
      resolveFallbackArtifact,
      handle: registrar.handle,
    })

    const response = await registrar.requireHandler()(new Request(`hoodmagic-media://artifact/${VIDEO_ARTIFACT_ID}`))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from('video bytes'))
    expect(resolveVideoArtifact).toHaveBeenCalledWith(VIDEO_ARTIFACT_ID)
    expect(resolveFallbackArtifact).not.toHaveBeenCalled()

    const range = await registrar.requireHandler()(
      new Request(`hoodmagic-media://artifact/${VIDEO_ARTIFACT_ID}`, { headers: { range: 'bytes=1-3' } }),
    )
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe('bytes 1-3/11')
    expect(Buffer.from(await range.arrayBuffer())).toEqual(Buffer.from('ide'))

    const head = await registrar.requireHandler()(
      new Request(`hoodmagic-media://artifact/${VIDEO_ARTIFACT_ID}`, { method: 'HEAD' }),
    )
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('11')
    expect((await head.arrayBuffer()).byteLength).toBe(0)
  })

  it('falls back to managed audio and local media when no V2 video matches', async () => {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-managed-media-audio-'))
    const audioDirectory = join(rootDirectory, 'audio')
    await mkdir(audioDirectory)
    const audioPath = join(audioDirectory, 'artifact-audio-1.mp3')
    await writeFile(audioPath, Buffer.from('audio bytes'))
    const registrar = captureHandler()
    const resolveVideoArtifact = vi.fn(async () => undefined)
    const resolveFallbackArtifact = vi.fn(async (artifactId: string) =>
      artifactId === AUDIO_ARTIFACT_ID ? { filePath: audioPath, mimeType: 'audio/mpeg' } : undefined,
    )

    registerManagedMediaArtifactProtocol({
      allowedRootDirectories: [rootDirectory],
      resolveVideoArtifact,
      resolveFallbackArtifact,
      handle: registrar.handle,
    })

    const response = await registrar.requireHandler()(new Request(`hoodmagic-media://artifact/${AUDIO_ARTIFACT_ID}`))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('audio/mpeg')
    expect(resolveVideoArtifact).toHaveBeenCalledWith(AUDIO_ARTIFACT_ID)
    expect(resolveFallbackArtifact).toHaveBeenCalledWith(AUDIO_ARTIFACT_ID)
  })
})
