import type { AudioReferencePolicy } from '@hoodmagic/image-core'
import { normalizeAudioReferencePolicy } from '../../features/generation/audio/AudioReferencePolicy'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'

/** Local original validation only. Never resolve provider transport during preview. */
export async function validateStoryboardAudioOriginals(originals: readonly { filePath: string; content: { contentKind: string; sizeBytes: number; mimeType: string } }[], input: AudioReferencePolicy): Promise<void> {
  if (!originals.length) return
  const fail = (): never => { throw new StoryboardInputError('storyboard_reference_unsupported', 'Audio references exceed the exact model policy.') }
  const policy = normalizeAudioReferencePolicy(input, fail), counts = { image: 0, audio: 0, video: 0 }
  if (originals.length > 16) fail()
  for (const original of originals) {
    const kind = original.content.contentKind
    if (kind !== 'image' && kind !== 'audio' && kind !== 'video') return fail()
    counts[kind]++
    if (!policy.acceptedMedia.has(kind) || counts[kind] > policy.maxByMedia[kind] || original.content.sizeBytes > policy.maxBytesPerReference) fail()
    const facts = await inspectVideoInputFile(original.filePath, kind === 'image' ? 'Image' : kind === 'audio' ? 'Audio' : 'Video')
    if (kind === 'image' && !policy.imageMimeTypes.has(facts.mimeType)) fail()
    if (kind === 'audio') {
      const format = facts.mimeType === 'audio/mpeg' ? 'mp3' : facts.mimeType === 'audio/wav' ? 'wav' : undefined
      const duration = (facts.durationSeconds ?? -1) * 1000
      if (!format || !policy.audioFormats.has(format) || duration < policy.minAudioDurationMs || duration > policy.maxAudioDurationMs) fail()
    }
    if (kind === 'video') {
      const duration = (facts.durationSeconds ?? -1) * 1000
      if (!policy.videoMimeTypes.has(facts.mimeType) || duration < policy.minVideoDurationMs || duration > policy.maxVideoDurationMs) fail()
    }
  }
  if (!policy.allowsMixedMedia && Object.values(counts).filter(Boolean).length > 1) fail()
}
