import {
  type CanvasGenerationFailureCode,
  readCanvasGenerationFailureCode,
} from '../../../shared/ipc/canvasGenerationFailure'

const messages = {
  originalMissing: [
    '文本参考素材的原件不可用。请重新导入原文件或重新选择可用素材后运行。',
    'An original text reference material is unavailable. Import the original file again or select an available material, then run.',
  ],
  download: [
    '文本参考素材下载失败。请检查网络和素材链接是否仍可访问，或导入本地原文件后重试。',
    'A text reference material could not be downloaded. Check connectivity and whether its link is still accessible, or import the original local file and retry.',
  ],
  identity: [
    '文本参考素材的内容或身份已变化，无法继续使用原引用。请重新选择该素材后运行。',
    'The content or identity of a text reference material has changed. Select that material again before running.',
  ],
  hash: [
    '文本参考素材缺少可验证的内容指纹。请重新导入原文件或重新选择已有结果后运行。',
    'A text reference material has no verifiable content fingerprint. Import the original file again or select an existing result again before running.',
  ],
  selection: [
    '上游节点尚未选中可用结果。请先在来源节点选择要引用的结果，再运行文本节点。',
    'An upstream node has no available result selected. Select the result to reference on the source node, then run the text node.',
  ],
  capability: [
    '当前文本模型或连接端口不接受这类素材。请改选支持该输入的模型、调整连接端口或移除该引用。',
    'The current text model or connected port does not accept this material type. Select a model that supports the input, adjust the connection, or remove the reference.',
  ],
  limits: [
    '文本上下文超出当前模型的大小、数量或视频采样范围限制。请缩短正文、减少素材或调整采样区间与帧数。',
    'The text context exceeds the selected model’s size, count or video sampling limits. Shorten the text, reduce materials, or adjust the sampling range and frame count.',
  ],
  audio: [
    '当前文本模型不接受音频原件。请选择支持原生音频的模型，或明确配置转写服务后生成。转写只处理讲话内容，不能替代音乐、音色或环境声分析。',
    'The selected text model does not accept audio originals. Select a model with native audio support or explicitly configure a transcription service before generating. Transcription handles speech only and cannot replace analysis of music, timbre or environmental sounds.',
  ],
  audioUnderstanding: [
    '转写只处理讲话内容。分析音乐、音色或环境声时，请选择支持原生音频理解的模型。',
    'Transcription handles speech only. Select a model with native audio understanding to analyze music, timbre or environmental sounds.',
  ],
  transcriptionBinding: [
    '转写服务的连接配置不可用。请重新选择明确的转写服务，等待画板保存完成后重试。',
    'The transcription service connection is unavailable. Select an explicit transcription service again, wait for the canvas to save, then retry.',
  ],
  transcriptionModel: [
    '所选转写模型不接受此音频原件。请检查型号、音频格式和大小限制，或选择支持该原件的服务。',
    'The selected transcription model does not accept this audio original. Check its model, audio format and size limits, or select a service that supports the original.',
  ],
  transcriptionNoSpeech: [
    '音频中未找到可用的讲话内容。分析音乐、音色或环境声时，请选择支持原生音频理解的模型。',
    'No usable speech was found in the audio. Select a model with native audio understanding to analyze music, timbre or environmental sounds.',
  ],
  transcriptionUnknown: [
    '转写任务的结果尚未确认。请先检查原转写任务，避免重复提交。',
    'The transcription outcome is unconfirmed. Check the original transcription task before submitting again.',
  ],
  parameters: [
    '文本生成参数超出当前模型或连接限制。请检查输出 tokens 和随机度后重试。',
    'The text generation parameters exceed the selected model or connection limits. Check the output tokens and temperature, then retry.',
  ],
  configuration: [
    '文本模型未配置或当前不可用。请在供应商设置中检查连接并重新选择文本模型。',
    'The text model is not configured or is unavailable. Check its connection in provider settings and select the text model again.',
  ],
  configurationChanged: [
    '文本模型的服务连接或配置已变化。请重新选择模型，等待画板保存完成后重试。',
    'The text model’s service connection or configuration has changed. Select the model again, wait for the canvas to save, then retry.',
  ],
  protocol: [
    '当前文本模型协议不受支持或已停用。请在供应商设置中选择已接入的文本协议和模型。',
    'The text model’s protocol is unsupported or retired. Select a supported text protocol and model in provider settings.',
  ],
  prompt: [
    '请填写文本生成指令，并确认连接的提示词或上游文本结果不为空。',
    'Enter a text generation instruction and check that the connected prompt or upstream text result is not empty.',
  ],
  promptLength: [
    '文本生成指令超过当前模型限制。请缩短指令后重试。',
    'The text generation instruction exceeds the selected model’s limit. Shorten it and retry.',
  ],
  mention: [
    '文本指令中的素材引用未正确绑定到当前节点。请移除失效引用，再从当前节点重新选择素材。',
    'A material reference in the text instruction is not correctly bound to this node. Remove the invalid reference and select the material again from this node.',
  ],
  source: [
    '文本参考素材缺少受支持的来源身份。请重新导入素材或重新选择来源结果后运行。',
    'A text reference material has no supported source identity. Import the material again or select its source result again before running.',
  ],
  storage: [
    '文本参考素材无法保存到本机。请检查可用磁盘空间和目录权限后重试。',
    'A text reference material could not be saved locally. Check available disk space and folder permissions, then retry.',
  ],
  cycle: [
    '文本节点的输入连接形成循环。请断开循环连接后运行。',
    'The text node’s input connections form a cycle. Disconnect the cycle before running.',
  ],
  graph: [
    '文本节点的输入连接或配置无效。请检查生成指令、来源节点和素材连接后重试。',
    'The text node’s input connections or configuration are invalid. Check its instruction, source nodes and material connections, then retry.',
  ],
  snapshot: [
    '文本生成的输入快照与当前节点或素材不一致。请重新选择引用，等待画板保存完成后重试。',
    'The text generation input snapshot no longer matches the current node or materials. Select the references again, wait for the canvas to save, then retry.',
  ],
  conflict: [
    '画板或本次运行请求已变化。请等待画板保存完成，再重新运行文本节点。',
    'The canvas or run request has changed. Wait for the canvas to save, then run the text node again.',
  ],
  unknown: [
    '文本请求是否受理尚未确认。请先检查任务状态，避免重复提交。',
    'Acceptance of the text request is unconfirmed. Check task status before submitting again.',
  ],
  failed: [
    '文本生成未能启动。请检查所选模型、生成指令和参考素材后重试。',
    'Text generation could not start. Check the selected model, instruction and reference materials, then retry.',
  ],
} as const

const categories: Readonly<Partial<Record<CanvasGenerationFailureCode, keyof typeof messages>>> = {
  text_material_original_missing: 'originalMissing',
  text_material_download_failed: 'download',
  text_material_identity_changed: 'identity',
  text_context_limit_exceeded: 'limits',
  text_audio_transcription_required: 'audio',
  text_audio_understanding_required: 'audioUnderstanding',
  text_transcription_binding_missing: 'transcriptionBinding',
  text_transcription_model_unavailable: 'transcriptionModel',
  text_transcription_no_speech: 'transcriptionNoSpeech',
  text_transcription_outcome_unknown: 'transcriptionUnknown',
  text_material_identity_mismatch: 'identity',
  text_parameter_invalid: 'parameters',
  text_binding_scope_missing: 'configuration',
  text_binding_scope_changed: 'configurationChanged',
  text_protocol_unsupported: 'protocol',
  model_unconfigured: 'configuration',
  model_runtime_unavailable: 'configuration',
  generation_unavailable: 'configuration',
  model_protocol_retired: 'protocol',
  missing_input: 'prompt',
  prompt_too_long: 'promptLength',
  material_hash_missing: 'hash',
  material_identity_invalid: 'identity',
  material_origin_unsupported: 'source',
  material_source_missing: 'originalMissing',
  material_transport_unavailable: 'originalMissing',
  material_selection_missing: 'selection',
  upstream_selection_missing: 'selection',
  material_mention_selection_missing: 'selection',
  missing_artifact: 'originalMissing',
  upstream_artifact_missing: 'originalMissing',
  upstream_artifact_invalid: 'identity',
  stale_artifact: 'identity',
  material_asset_stale: 'identity',
  material_artifact_stale: 'identity',
  incompatible_media: 'capability',
  material_media_incompatible: 'capability',
  material_mention_media_mismatch: 'capability',
  material_mention_model_unsupported: 'capability',
  material_mention_reference_limit: 'limits',
  material_mention_invalid: 'mention',
  material_mention_unbound: 'mention',
  material_mention_cross_target: 'mention',
  material_mention_mode_conflict: 'mention',
  managed_image_input_invalid: 'identity',
  managed_image_input_descriptor_shape_invalid: 'identity',
  managed_image_input_descriptor_identity_invalid: 'identity',
  managed_image_input_descriptor_metadata_invalid: 'identity',
  managed_image_input_missing: 'originalMissing',
  managed_image_input_tampered: 'identity',
  managed_image_input_write_failed: 'storage',
  managed_markdown_input_invalid: 'identity',
  managed_markdown_input_missing: 'originalMissing',
  managed_markdown_input_tampered: 'identity',
  managed_text_media_input_invalid: 'identity',
  managed_text_media_input_limit: 'limits',
  managed_text_media_input_missing: 'originalMissing',
  managed_text_media_input_tampered: 'identity',
  managed_text_media_input_write_failed: 'storage',
  cycle: 'cycle',
  invalid_graph: 'graph',
  snapshot_mismatch: 'snapshot',
  revision_conflict: 'conflict',
  workflow_revision_conflict: 'conflict',
  command_conflict: 'conflict',
  submission_unknown: 'unknown',
  canvas_generation_failed: 'failed',
}

/** Fixed copy only: never display upstream messages, URLs, keys or material names. */
export const textGenerationErrorMessage = (error: unknown, language: 'en' | 'zh'): string => {
  const code = readCanvasGenerationFailureCode(error)
  const category = code ? categories[code] : undefined
  return messages[category ?? 'failed'][language === 'zh' ? 0 : 1]
}
