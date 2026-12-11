import { sanitizeImageParameterEvidence, sanitizeImageTaskOutputSize } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'

export type ImageFailure = Readonly<{
  code?: string
  message?: string
  outputSize?: unknown
  parameterEvidence?: unknown
  status?: number
  upstreamCode?: string
}>

/** Project facts again at the display/copy boundary; never copy provider prose or raw errors. */
export const safeImageFailureDetails = (error: ImageFailure, evidence?: unknown): string => {
  const code = error.code && /^[a-z][a-z0-9_]{0,79}$/u.test(error.code) ? error.code : 'image_generation_failed'
  const outputSize = sanitizeImageTaskOutputSize(error.outputSize)
  const parameterEvidence = sanitizeImageParameterEvidence(evidence ?? error.parameterEvidence)
  return JSON.stringify(
    { code, ...(outputSize ? { outputSize } : {}), ...(parameterEvidence ? { parameterEvidence } : {}) },
    null,
    2,
  )
}

export const imageFailureMessage = (error: ImageFailure, language: InterfaceLanguage): string => {
  const text = (zh: string, en: string) => language === 'zh' ? zh : en
  if (error.code === 'image_reference_storage_unavailable') return text('此图片协议需要公开参考图链接，请先在设置中启用对象存储。尚未提交生成请求。', 'This image protocol requires public reference URLs. Enable object storage in Settings. No generation request was submitted.')
  if (error.code === 'gemini_image_channel_unavailable') return text('该线路当前没有此模型的可用渠道，请联系供应商确认。未自动切换协议或重复提交。', 'This route currently has no available channel for this model. Check with the provider. No protocol fallback or resubmission was sent.')
  if (error.status === 401 || error.status === 403) return text('供应商鉴权或模型权限校验失败，请检查此连接的 Key 和账号权限。', 'Provider authorization failed. Check this connection’s key and model permissions.')
  if (['model_not_found', 'model_not_available', 'model_not_supported'].includes(error.upstreamCode ?? '')) return text('此连接当前无法使用该精确型号，请核实模型名称、账号权限和供应商渠道。', 'This connection cannot currently use the exact model. Check its ID, account access and provider channel.')
  if (error.status === 404 || error.status === 405) return text('接口路径或模型不存在，或此协议尚未开放。请检查连接 URL、所选协议和精确型号。', 'The endpoint or model was not found, or this protocol is not enabled. Check the connection URL, selected protocol and exact model ID.')
  if (error.status === 402 || error.status === 429 || error.upstreamCode === 'insufficient_quota') return text('供应商额度不足或请求受限，请检查账号余额和频率限制。未自动重复提交。', 'Provider quota or rate limit reached. Check account balance and limits. No automatic resubmission was sent.')
  if (error.status === 400 || error.status === 422) return text('供应商拒绝了图片请求，请核实该型号支持的尺寸、参数和参考图。未自动重复提交。', 'The provider rejected the image request. Check the model’s supported sizes, parameters and references. No automatic resubmission was sent.')
  if (['image2_request_timeout', 'image2_transport_error', 'image2_request_aborted'].includes(error.code ?? '') || error.status === 408) return text('未收到完整响应，上游是否受理及计费尚不确定。请先检查供应商任务记录，再决定是否手动重试。', 'No complete response was received; upstream acceptance and charging are unknown. Check provider task history before retrying manually.')
  if (error.status !== undefined && error.status >= 500) return text('供应商服务当前不可用，请检查线路状态。如受理情况不明，先查看供应商任务记录再手动重试。', 'The provider is currently unavailable. Check the route status and provider task history before retrying if acceptance is unclear.')
  if (error.code?.startsWith('gemini_') || error.code === 'image2_protocol_error' || error.code === 'third_party_endpoint_invalid') return text('该模型的图片协议或返回结果不符合当前连接约定，请检查所选协议和供应商状态。', 'The image protocol or result does not match this connection’s contract. Check the selected protocol and provider status.')
  if (error.code === 'image_output_format_mismatch') {
    return language === 'zh'
      ? '图片生成未完成，请调整格式后重试。'
      : 'Image generation did not complete. Adjust the format and try again.'
  }
  if (error.code === 'image_output_size_mismatch') {
    return language === 'zh'
      ? '图片生成未完成，请调整参数后重试。'
      : 'Image generation did not complete. Adjust the settings and try again.'
  }
  if (error.code === 'image_request_contract_mismatch') {
    return language === 'zh' ? '图片参数已变更，请重新生成。' : 'Image settings changed. Please generate again.'
  }
  return error.message?.trim() || (language === 'zh' ? '图片生成失败。' : 'Image generation failed.')
}
