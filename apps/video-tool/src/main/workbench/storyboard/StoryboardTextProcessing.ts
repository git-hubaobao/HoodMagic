import type { WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import type { StoryboardCellDraft } from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'

/** Processing is an acknowledged draft choice, never an implicit conversion. */
export function applyStoryboardTextProcessing(attachment: WorkflowTextGenerationAttachment, parameters: StoryboardCellDraft['parameters']): WorkflowTextGenerationAttachment {
  if (attachment.kind === 'audio') {
    if (parameters.audioProcessing !== 'native' && parameters.audioProcessing !== 'transcription-required') throw new StoryboardInputError('storyboard_processing_required', 'Choose how this model should receive the audio original.')
    return { ...attachment, processing: { mode: parameters.audioProcessing,
      ...(parameters.audioProcessing === 'transcription-required' && typeof parameters.transcriptionModelConfigId === 'string' ? { transcriptionModelConfigId: parameters.transcriptionModelConfigId } : {}) } }
  }
  if (attachment.kind !== 'video') return attachment
  if (parameters.videoProcessing === 'native') return { ...attachment, processing: { mode: 'native', startSeconds: 0, endSeconds: attachment.durationSeconds, maxFrames: 1 } }
  if (parameters.videoProcessing !== 'frame-analysis') throw new StoryboardInputError('storyboard_processing_required', 'Choose native video or explicit frame analysis.')
  const start = parameters.videoStartSeconds ?? 0, end = parameters.videoEndSeconds ?? Math.min(attachment.durationSeconds, 120), frames = parameters.videoMaxFrames ?? 8
  if (typeof start !== 'number' || typeof end !== 'number' || typeof frames !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > attachment.durationSeconds || !Number.isSafeInteger(frames) || frames < 1 || frames > 32) throw new StoryboardInputError('storyboard_parameter_invalid', 'Choose a valid sampling range and frame count.')
  return { ...attachment, processing: { mode: 'frame-analysis', startSeconds: start, endSeconds: end, maxFrames: frames } }
}
