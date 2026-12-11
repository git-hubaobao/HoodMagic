import { join } from 'node:path'
import { lstat, open } from 'node:fs/promises'
import sharp from 'sharp'
import type { DirectorRenderSnapshot } from '../../../shared/workbench/director'
import { DirectorInputError } from '../../../shared/workbench/directorValidation'
import type { DirectorFrameProducer } from './DirectorRenderWindow'
import { DirectorRawVideoEncoder, verifyDirectorVideo, type DirectorFrameSink } from './DirectorEncoder'

export type DirectorRenderProgress = Readonly<{ state: 'rendering' | 'encoding' | 'verifying'; completedFrames: number }>
export type DirectorRenderedOriginal = Readonly<{ originalPath: string; thumbnailPath: string }>
export type DirectorRenderExecution = (snapshot: DirectorRenderSnapshot, stageDirectory: string, signal: AbortSignal, progress: (value: DirectorRenderProgress) => Promise<void>) => Promise<DirectorRenderedOriginal>
export type DirectorPipelineDependencies = Readonly<{
  createFrames(snapshot: DirectorRenderSnapshot, signal: AbortSignal): Promise<DirectorFrameProducer>
  /** Tests may inject a bounded sink; production always uses the bundled encoder. */
  createEncoder?: (snapshot: DirectorRenderSnapshot, output: string, signal: AbortSignal) => DirectorFrameSink
  verifyVideo?: typeof verifyDirectorVideo
}>

/** The clock is frameIndex/sourceFPS, never preview elapsed time. Each requested
 * frame is consumed before another is requested; pressure cannot drop a frame. */
export function createDirectorRenderExecution(dependencies: DirectorPipelineDependencies): DirectorRenderExecution {
  return async (snapshot, stageDirectory, signal, progress) => {
    signal.throwIfAborted()
    const originalPath = join(stageDirectory, snapshot.kind === 'video' ? 'original.mp4' : 'original.png'), thumbnailPath = join(stageDirectory, 'thumbnail.png')
    let frames: DirectorFrameProducer | undefined, encoder: DirectorFrameSink | undefined
    const spec = { width: snapshot.width, height: snapshot.height, fps: snapshot.spec.fps, frameCount: snapshot.frameCount }
    try {
      await progress({ state: 'rendering', completedFrames: 0 })
      frames = await dependencies.createFrames(snapshot, signal)
      signal.throwIfAborted()
      if (snapshot.kind === 'video') encoder = dependencies.createEncoder?.(snapshot, originalPath, signal) ?? new DirectorRawVideoEncoder(spec, originalPath, signal)
      for (let index = 0; index < snapshot.frameCount; index += 1) {
        signal.throwIfAborted()
        const pixels = await frames.requestFrame(index)
        if (pixels.byteLength !== snapshot.width * snapshot.height * 4) throw new DirectorInputError('director_frame_invalid', 'The renderer returned an incomplete frame.')
        const image = () => sharp(pixels, { raw: { width: snapshot.width, height: snapshot.height, channels: 4 } })
        if (index === 0) await image().resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true }).png().toFile(thumbnailPath)
        if (snapshot.kind === 'image') await image().png().toFile(originalPath)
        else await encoder!.writeFrame(index, pixels)
        if ((index + 1) % snapshot.spec.fps === 0 || index === snapshot.frameCount - 1) await progress({ state: 'rendering', completedFrames: index + 1 })
      }
      // The GPU window has no reason to remain alive while the encoder flushes.
      await frames.dispose(); frames = undefined
      if (encoder) { await progress({ state: 'encoding', completedFrames: snapshot.frameCount }); await encoder.finish() }
      signal.throwIfAborted()
      await progress({ state: 'verifying', completedFrames: snapshot.frameCount })
      if (snapshot.kind === 'video') await (dependencies.verifyVideo ?? verifyDirectorVideo)(originalPath, spec, signal)
      else {
        const metadata = await sharp(originalPath, { failOn: 'error', limitInputPixels: 1920 * 1080 }).metadata()
        if (metadata.width !== snapshot.width || metadata.height !== snapshot.height || metadata.format !== 'png') throw new DirectorInputError('director_output_mismatch', 'The still image did not match its frozen output dimensions.')
      }
      for (const filePath of [originalPath, thumbnailPath]) {
        const info = await lstat(filePath)
        if (!info.isFile() || info.isSymbolicLink() || info.size <= 0) throw new DirectorInputError('director_output_invalid', 'A rendered original or thumbnail is missing.')
        const handle = await open(filePath, 'r+'); try { await handle.sync() } finally { await handle.close() }
      }
      return { originalPath, thumbnailPath }
    } finally {
      // Await every owner before the caller is permitted to remove this stage.
      const cleanup = await Promise.allSettled([frames?.dispose(), encoder?.cancel()])
      if (cleanup.some((item) => item.status === 'rejected')) throw new DirectorInputError('director_render_cleanup_failed', 'An export resource could not be closed. Temporary files were preserved.')
    }
  }
}
