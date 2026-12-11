import { readCanvasGenerationFailureCode } from '../../../shared/ipc/canvasGenerationFailure'

const messages = {
  annotationsUnsaved: ['请先保存高级编辑中的修改，再回到节点生成。', 'Save advanced edits, then return to the node to generate.'],
  musicAccess: [
    '当前账号无法使用该音乐 API，请核对服务开放范围和账号授权。',
    'This account cannot access this music API. Check service availability and account entitlement.',
  ],
  configuration: [
    '所选音频模型不可用，请检查供应商服务或重新选择模型。',
    'The selected audio model is unavailable. Check its provider service or select a model.',
  ],
  parameters: [
    '音频参数或音色不可用，请检查音频设置；输入文字已保留。',
    'Audio parameters or voice are unavailable. Check audio settings; your text has been kept.',
  ],
  preparation: [
    '音频任务准备失败，请重新选择模型后重试；输入文字已保留。',
    'Audio task preparation failed. Select the model again and retry; your text has been kept.',
  ],
  auth: [
    '音频服务认证失败，请检查该服务的 API Key。',
    'Audio service authentication failed. Check the API key for this service.',
  ],
  permission: [
    '该服务、资源或音色未获得使用权限，请检查所选配置与服务授权。',
    'This service, resource or voice is not authorized. Check the selected configuration and service permissions.',
  ],
  timeout: [
    '音频服务连接超时，完成状态未确认，请先检查任务状态再手动重试。',
    'The audio service timed out; completion is unconfirmed. Check task status before retrying.',
  ],
  unavailable: [
    '音频服务或网络暂不可用，请检查网络及服务状态。',
    'The audio service or network is unavailable. Check connectivity and service status.',
  ],
  download: [
    '供应商已生成音频，但下载未完成，请检查网络，避免重复生成。',
    'The provider generated the audio, but downloading failed. Check connectivity before generating again.',
  ],
  rate: ['音频服务请求过于频繁，请稍后手动重试。', 'The audio service rate limit was reached. Retry manually later.'],
  balance: [
    '音频服务余额不足，请检查该服务账户余额。',
    'The audio service has insufficient balance. Check this service account’s balance.',
  ],
  rejected: [
    '音频服务拒绝了请求，请查看诊断中的业务码并核对服务授权。',
    'The audio service rejected the request. Check its diagnostic business code and service permissions.',
  ],
  oversized: [
    '音频响应超过安全处理上限，请调整输出设置后重新生成。',
    'The audio response exceeded the safe processing limit. Adjust output settings before generating again.',
  ],
  stream: [
    '音频流未完整结束或帧格式无效，未保存不完整音频。',
    'The audio stream was incomplete or invalid. Incomplete audio was not saved.',
  ],
  expired: [
    '原音频结果已过期，无法重新下载；如有需要，请单独重新生成。',
    'The original audio result has expired and cannot be downloaded again. Generate a new result separately if needed.',
  ],
  policy: [
    '已生成音频，但结果地址未通过安全校验。请查看诊断。',
    'Audio was generated, but its result address failed security validation. View diagnostics.',
  ],
  recoveryMissing: [
    '此历史任务没有可恢复的原结果。重新生成会发起新的请求。',
    'This historical task has no recoverable original result. Generating again sends a new request.',
  ],
  result: [
    '已收到响应，但音频内容无效或无法解析。',
    'A response was received, but its audio is invalid or could not be decoded.',
  ],
  save: [
    '已收到音频，但保存失败。请检查本地存储空间后手动重试。',
    'Audio was received but could not be saved. Check local disk space before retrying manually.',
  ],
  prompt: [
    '输入文字超过当前语音模型限制，请缩短文字。',
    'The text exceeds this speech model’s limit. Shorten the text.',
  ],
  missing: ['请先填写需要合成的文字。', 'Enter the text to synthesize first.'],
  references: [
    '当前语音模型不接受这些参考素材，请移除生成引用；上传音频可作为现有节点音频使用。',
    'This speech model does not accept these references. Remove generation references; uploaded audio can be used as existing node audio.',
  ],
  unknown: [
    '音频请求未确认完成，供应商可能已受理。请勿重复提交；先检查任务状态。',
    'Audio completion is unconfirmed; the provider may have accepted the request. Check task status before submitting again.',
  ],
  conflict: [
    '画板已发生变化，请等待保存完成后重试。',
    'The canvas has changed. Wait for saving to finish, then retry.',
  ],
  failed: [
    '音频生成失败，请检查模型和音频设置；输入文字已保留。',
    'Audio generation failed. Check the model and audio settings; your text has been kept.',
  ],
} as const

const categories: Readonly<Record<string, keyof typeof messages>> = {
  video_annotation_unsaved: 'annotationsUnsaved',
  model_unconfigured: 'configuration',
  model_protocol_retired: 'configuration',
  generation_unavailable: 'configuration',
  model_runtime_unavailable: 'configuration',
  audio_configuration_invalid: 'configuration',
  audio_parameters_invalid: 'parameters',
  audio_parameter_schema_mismatch: 'parameters',
  audio_preparation_failed: 'preparation',
  snapshot_mismatch: 'preparation',
  audio_provider_auth_invalid: 'auth',
  audio_provider_permission_denied: 'permission',
  audio_model_unavailable: 'configuration',
  audio_provider_timeout: 'timeout',
  audio_provider_unavailable: 'unavailable',
  audio_result_download_failed: 'download',
  audio_provider_rate_limited: 'rate',
  audio_provider_rejected: 'rejected',
  audio_music_access_restricted: 'musicAccess',
  audio_provider_balance_insufficient: 'balance',
  audio_result_invalid: 'result',
  audio_response_too_large: 'oversized',
  audio_stream_invalid: 'stream',
  audio_result_expired: 'expired',
  audio_result_policy_rejected: 'policy',
  audio_result_recovery_unavailable: 'recoveryMissing',
  audio_artifact_identity_invalid: 'result',
  audio_result_save_failed: 'save',
  prompt_too_long: 'prompt',
  missing_input: 'missing',
  audio_reference_media_unsupported: 'references',
  audio_reference_media_mixed: 'references',
  submission_unknown: 'unknown',
  revision_conflict: 'conflict',
  workflow_revision_conflict: 'conflict',
  command_conflict: 'conflict',
  audio_generation_failed: 'failed',
  canvas_generation_failed: 'failed',
}

export const audioErrorMessage = (error: unknown, language: 'en' | 'zh', fallback = false): string | undefined => {
  const code =
    readCanvasGenerationFailureCode(error) ??
    (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined)
  const category = code ? categories[code] : undefined
  return category || fallback ? messages[category ?? 'failed'][language === 'zh' ? 0 : 1] : undefined
}
