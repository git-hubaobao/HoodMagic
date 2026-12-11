import { describe, expect, it } from 'vitest'

import { toSafeRunError } from './GenerationRuntimeHostSupport'
import { VideoReferencePreparationError } from '../../videos/VideoReferencePreparationError'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'

describe('toSafeRunError', () => {
  it('preserves video reference stages while discarding raw storage and storyboard error text', () => {
    const error = new VideoReferencePreparationError('video_reference_upload_failed')
    error.message = 'file:///private/reference.png?secret=credential'
    expect(toSafeRunError(error, 'prepare')).toEqual({ code: 'video_reference_upload_failed', message: '参考素材上传失败，请检查对象存储配置。', retryable: false })
    const ownership = new StoryboardInputError('storyboard_owner_invalid', 'private workflow details')
    expect(toSafeRunError(ownership, 'prepare')).toEqual({ code: 'storyboard_owner_invalid', message: '分镜参考不属于当前生成任务。', retryable: false })
  })
  it('preserves only safe top-level text diagnostics and uses a fixed durable message', () => {
    const error = Object.assign(new Error('private prompt and credential response'), { code: 'private-provider-code', textDiagnostic: { stage: 'stream_idle', protocol: 'responses', sawResponse: true, receivedBytes: 32, rawBody: 'private', providerRequestId: 'req-safe' } })
    expect(toSafeRunError(error, 'reconcile')).toEqual({ code: 'text_execution_failed', message: 'Text generation could not be completed.', retryable: false, textDiagnostic: { stage: 'stream_idle', protocol: 'responses', sawResponse: true, receivedBytes: 32, providerRequestId: 'req-safe' } })
    expect(JSON.stringify(toSafeRunError(error, 'reconcile'))).not.toContain('private')
  })

  it('closes text checkpoint parse failures without exposing their raw error cause', () => {
    const error = Object.assign(new Error('Unexpected token in private checkpoint payload'), { textRunError: { code: 'text_output_checkpoint_invalid', message: 'private', retryable: true } })
    expect(toSafeRunError(error, 'reconcile')).toEqual({ code: 'text_output_checkpoint_invalid', message: 'The local text output checkpoint is invalid or unavailable.', retryable: false })
  })

  it.each([
    ['text_transcription_no_speech', 'No usable spoken words'],
    ['text_transcription_outcome_unknown', 'outcome is unknown'],
    ['text_transcription_binding_missing', 'frozen binding'],
    ['text_transcription_model_unavailable', 'does not admit'],
    ['text_audio_transcription_required', 'explicit transcription model'],
    ['text_audio_understanding_required', 'spoken words only'],
    ['text_material_identity_mismatch', 'accepted identity'],
    ['text_parameter_invalid', 'model or connection limits'],
  ])('persists the specific safe %s reason instead of replacing it with a generic preparation failure', (code, message) => {
    const error = Object.assign(new Error('private original path and provider payload'), {
      textRunError: { code, message: 'private raw failure', retryable: true, textDiagnostic: { stage: 'preparation', protocol: 'responses', sawResponse: false, receivedBytes: 0 } },
    })
    const saved = toSafeRunError(error, 'prepare')
    expect(saved).toMatchObject({ code, retryable: false, textDiagnostic: { stage: 'preparation' } })
    expect(saved.message).toContain(message)
    expect(JSON.stringify(saved)).not.toContain('private')
  })

  it('retains existing non-text generic error semantics', () => {
    expect(toSafeRunError(Object.assign(new Error('existing media timeout'), { code: 'timeout', status: 408 }), 'reconcile')).toEqual({ code: 'timeout', message: 'existing media timeout', retryable: true, providerCode: 'timeout' })
  })

  it('projects closed image preparation errors without retaining operational details', () => {
    const error = Object.assign(new Error('file:///private/input.png HTTP 503 provider-secret'), {
      code: 'image_input_unavailable',
      providerCode: 'PROVIDER_SECRET',
      status: 503,
    })

    expect(toSafeRunError(error, 'prepare')).toEqual({
      code: 'image_input_unavailable',
      message: 'The image input is unavailable.',
      retryable: false,
    })
  })

  it('does not treat unrecognized preparation codes as closed image diagnostics', () => {
    const error = Object.assign(new Error('untrusted error'), { code: 'untrusted_image_failure' })

    expect(toSafeRunError(error, 'prepare')).toMatchObject({ code: 'invalid_request' })
  })
})
