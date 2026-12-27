import { spawn } from 'node:child_process'
import type { AnimationContent } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'

export function animationAudioArguments(content: AnimationContent, video: string, audioPaths: readonly string[], output: string): string[] {
  if (audioPaths.length !== content.audio.length || !audioPaths.length) throw new AnimationError('animation_audio_invalid', 'The frozen soundtrack does not match its originals.')
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-i', video]
  // FFmpeg input options reset at every -i. Never auto-probe a supplied track
  // as a playlist, and never inherit network-capable protocol defaults.
  const demuxers = new Map([['audio/mpeg', 'mp3'], ['audio/mp4', 'mov'], ['audio/wav', 'wav'], ['audio/x-wav', 'wav'], ['audio/ogg', 'ogg']])
  for (const [i, path] of audioPaths.entries()) {
    const asset = content.assets.find(a => a.id === content.audio[i]!.assetId)
    const format = asset && demuxers.get(asset.mimeType)
    if (!format) throw new AnimationError('animation_audio_invalid', 'Choose a supported managed audio original.')
    args.push('-protocol_whitelist', 'file', '-f', format, '-i', path)
  }
  const filters = content.audio.map((track, index) => {
    const duration = Math.min(track.durationFrames, content.frameCount - track.startFrame) / content.fps
    const delay = Math.round(track.startFrame / content.fps * 1000)
    return `[${index + 1}:a:0]atrim=start=${track.trimStartSeconds}:duration=${duration},asetpts=PTS-STARTPTS,volume=${track.volume},aformat=channel_layouts=stereo,adelay=${delay}|${delay}[a${index}]`
  })
  filters.push(`${content.audio.map((_track, index) => `[a${index}]`).join('')}amix=inputs=${content.audio.length}:duration=longest,volume=${content.audio.length},apad,atrim=duration=${content.frameCount / content.fps}[soundtrack]`)
  return [...args, '-filter_complex', filters.join(';'), '-map', '0:v:0', '-map', '[soundtrack]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-t', String(content.frameCount / content.fps), '-movflags', '+faststart', '-n', output]
}
export async function runAnimationFfmpeg(args: readonly string[], signal?: AbortSignal, executable = bundledVideoTranscoder(), timeoutMs = 120000): Promise<void> {
  signal?.throwIfAborted()
  const child = spawn(executable, [...args], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.resume(); child.stderr.resume()
  let failure: Error | undefined
  const abort = () => { child.kill() }, timer = setTimeout(() => { failure = new AnimationError('animation_encoder_timeout', 'The animation encoder exceeded its time limit.'); child.kill() }, timeoutMs)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const code = await new Promise<number | null>((resolve) => { child.once('error', () => { failure = new AnimationError('animation_encoder_unavailable', 'The bundled encoder could not start.') }); child.once('close', resolve) })
    signal?.throwIfAborted()
    if (failure) throw failure
    if (code !== 0) throw new AnimationError('animation_encoder_failed', 'The animation encoder or audio verifier failed.')
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); if (child.exitCode === null) child.kill() }
}
export async function verifyAnimationAudio(path: string, signal?: AbortSignal): Promise<void> {
  // A mandatory stream map fails when the promised soundtrack is absent. Decode
  // it completely instead of trusting an encoder exit or only an MP4 header.
  await runAnimationFfmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-i', path, '-map', '0:a:0', '-vn', '-f', 'null', '-'], signal)
}
