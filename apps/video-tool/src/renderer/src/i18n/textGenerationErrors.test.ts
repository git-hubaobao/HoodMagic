import { describe, expect, it } from 'vitest'
import {
  type CanvasGenerationFailureCode,
  canvasGenerationBridgeError,
} from '../../../shared/ipc/canvasGenerationFailure'
import { textGenerationErrorMessage } from './textGenerationErrors'

const privateMessage = 'Bearer sk-private https://private.invalid/original.jpg?token=secret C:\\private\\material.jpg'

describe('safe text generation start diagnostics', () => {
  it.each([
    ['text_material_original_missing', '原件不可用', 'original file'],
    ['text_material_download_failed', '下载失败', 'downloaded'],
    ['text_material_identity_changed', '身份已变化', 'identity'],
    ['text_context_limit_exceeded', '采样范围限制', 'sampling limits'],
    ['text_audio_transcription_required', '明确配置转写服务', 'explicitly configure a transcription service'],
    ['text_audio_understanding_required', '原生音频理解', 'native audio understanding'],
    ['text_transcription_binding_missing', '转写服务的连接配置', 'transcription service connection'],
    ['text_transcription_model_unavailable', '不接受此音频原件', 'does not accept this audio original'],
    ['text_transcription_no_speech', '未找到可用的讲话内容', 'No usable speech'],
    ['text_transcription_outcome_unknown', '避免重复提交', 'before submitting again'],
    ['text_material_identity_mismatch', '身份已变化', 'identity'],
    ['text_parameter_invalid', '输出 tokens', 'output tokens'],
    ['material_hash_missing', '内容指纹', 'content fingerprint'],
    ['material_identity_invalid', '身份已变化', 'identity'],
    ['upstream_selection_missing', '尚未选中', 'selected'],
    ['material_mention_selection_missing', '尚未选中', 'selected'],
    ['incompatible_media', '不接受这类素材', 'does not accept'],
    ['material_mention_model_unsupported', '不接受这类素材', 'does not accept'],
    ['snapshot_mismatch', '输入快照', 'input snapshot'],
    ['revision_conflict', '保存完成', 'canvas to save'],
    ['workflow_revision_conflict', '保存完成', 'canvas to save'],
    ['command_conflict', '运行请求已变化', 'run request has changed'],
    ['text_binding_scope_missing', '未配置', 'not configured'],
    ['text_binding_scope_changed', '服务连接或配置已变化', 'configuration has changed'],
    ['text_protocol_unsupported', '协议不受支持', 'protocol is unsupported'],
    ['model_unconfigured', '未配置', 'not configured'],
    ['missing_input', '生成指令', 'instruction'],
    ['prompt_too_long', '超过当前模型限制', 'model’s limit'],
    ['managed_image_input_missing', '原件不可用', 'original file'],
    ['managed_image_input_tampered', '身份已变化', 'identity'],
    ['managed_markdown_input_missing', '原件不可用', 'original file'],
    ['managed_text_media_input_missing', '原件不可用', 'original file'],
    ['managed_text_media_input_limit', '数量', 'limits'],
    ['material_mention_unbound', '未正确绑定', 'not correctly bound'],
    ['submission_unknown', '避免重复提交', 'before submitting again'],
  ] as const)('explains %s in both languages without exception details', (code, zhHint, enHint) => {
    const error = Object.assign(new Error(privateMessage), { code })
    const zh = textGenerationErrorMessage(error, 'zh')
    const en = textGenerationErrorMessage(error, 'en')
    expect(zh).toContain(zhHint)
    expect(en).toContain(enHint)
    expect(zh).toMatch(/[\u4e00-\u9fff]/u)
    expect(en).not.toMatch(/[\u4e00-\u9fff]/u)
    expect(`${zh} ${en}`).not.toMatch(/Bearer|sk-private|https?:|token=|secret|C:\\|private\.invalid/u)
    // Electron's contextBridge may retain only Error.message.
    const serialized = new Error(canvasGenerationBridgeError(code as CanvasGenerationFailureCode).message)
    expect(textGenerationErrorMessage(serialized, 'zh')).toBe(zh)
    expect(textGenerationErrorMessage(serialized, 'en')).toBe(en)
  })

  it.each([
    null,
    undefined,
    privateMessage,
    new Error(privateMessage),
    { code: privateMessage, message: privateMessage },
    { code: '__proto__', message: privateMessage },
    { code: 'constructor', message: privateMessage },
    { message: 'canvas_generation_error:text_material_download_failed extra private details' },
    { message: 'text_material_download_failed' },
  ])('uses fixed text-specific fallback for an unknown or malformed failure', (error) => {
    for (const language of ['zh', 'en'] as const) {
      expect(textGenerationErrorMessage(error, language)).toBe(
        textGenerationErrorMessage({ code: 'canvas_generation_failed' }, language),
      )
    }
    expect(textGenerationErrorMessage(error, 'zh')).toContain('文本生成未能启动')
    expect(textGenerationErrorMessage(error, 'en')).toContain('Text generation could not start')
  })

  it('points to the explicit service without presenting transcription as sound understanding', () => {
    const error = { code: 'text_audio_transcription_required' }
    expect(textGenerationErrorMessage(error, 'zh')).toContain('不能替代音乐、音色或环境声分析')
    expect(textGenerationErrorMessage(error, 'en')).toContain('cannot replace analysis of music, timbre or environmental sounds')
    expect(textGenerationErrorMessage(error, 'zh')).not.toContain('尚未接入')
    expect(textGenerationErrorMessage(error, 'en')).not.toContain('has no executable')
  })
})
