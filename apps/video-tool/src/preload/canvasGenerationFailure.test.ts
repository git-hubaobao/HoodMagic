import { describe, expect, it, vi } from 'vitest'
import { readCanvasGenerationFailureCode } from '../shared/ipc/canvasGenerationFailure'
import { createGenerationV2IpcApi } from './generationV2IpcApi'

describe('Canvas structured failure bridge', () => {
  it.each([
    'audio_parameters_invalid',
    'text_material_original_missing',
    'text_material_download_failed',
    'text_material_identity_changed',
    'text_context_limit_exceeded',
    'text_audio_transcription_required',
    'text_audio_understanding_required',
    'text_transcription_binding_missing',
    'text_transcription_model_unavailable',
    'text_transcription_no_speech',
    'text_transcription_outcome_unknown',
    'text_material_identity_mismatch',
    'text_parameter_invalid',
    'material_hash_missing',
    'upstream_selection_missing',
    'incompatible_media',
    'snapshot_mismatch',
    'text_binding_scope_changed',
    'managed_image_input_missing',
  ])('preserves %s when Electron drops custom Error fields without exposing raw exceptions', async (code) => {
    const api = createGenerationV2IpcApi({
      invoke: vi.fn(async () => ({
        ok: false,
        error: { code, retryable: false, message: 'secret upstream response' },
      })),
    })
    const error = await api
      .startCanvasNodeGeneration({ commandId: 'c', workflowId: 'w', nodeId: 'n', expectedWorkflowRevision: 1 })
      .catch((e) => e)
    const bridged = new Error(error.message)
    expect(readCanvasGenerationFailureCode(bridged)).toBe(code)
    expect(bridged.message).not.toContain('secret')
  })

  it.each(['private-key', 'text_material_download_failed?token=secret', 'constructor'])(
    'rejects unexpected wire code %s without copying any details into Error.message',
    async (code) => {
      const api = createGenerationV2IpcApi({
        invoke: vi.fn(async () => ({
          ok: false,
          error: { code, retryable: false, message: 'Bearer secret https://private.invalid' },
        })),
      })
      const error = await api
        .startCanvasNodeGeneration({ commandId: 'c', workflowId: 'w', nodeId: 'n', expectedWorkflowRevision: 1 })
        .catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toBe('canvas_generation_error:canvas_generation_failed')
      expect(readCanvasGenerationFailureCode(new Error((error as Error).message))).toBe('canvas_generation_failed')
    },
  )
  it('preserves successful run identity', async () => {
    const run = { id: 'run', mediaKind: 'audio' }
    const api = createGenerationV2IpcApi({ invoke: vi.fn(async () => run) })
    expect(
      await api.startCanvasNodeGeneration({
        commandId: 'c',
        workflowId: 'w',
        nodeId: 'n',
        expectedWorkflowRevision: 1,
      }),
    ).toBe(run)
  })
  it('preserves retry diagnostics through the same safe bridge', async () => {
    const api = createGenerationV2IpcApi({
      invoke: vi.fn(async () => ({ ok: false, error: { code: 'submission_unknown', retryable: false } })),
    })
    const error = await api.retryAudioGeneration({ commandId: 'retry', sourceRunId: 'run' }).catch((e) => e)
    expect(readCanvasGenerationFailureCode(new Error(error.message))).toBe('submission_unknown')
  })
})
