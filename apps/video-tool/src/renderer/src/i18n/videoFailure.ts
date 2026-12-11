import type { InterfaceLanguage } from '@hoodmagic/storage'

export type VideoFailureDisplay = Readonly<{
  code?: unknown
  message?: unknown
  providerCode?: unknown
  upstreamCode?: unknown
  status?: unknown
  providerFailureCategory?: unknown
}>

/** Only classify stable Main-projected fields. Provider-authored text is never parsed or displayed. */
export const localizedVideoFailure = (error: VideoFailureDisplay | undefined, language: InterfaceLanguage): string | undefined => {
  if (!error) return undefined
  const code = typeof error.code === 'string' ? error.code : ''
  const providerCode = typeof error.providerCode === 'string' ? error.providerCode : ''
  const codes = [code, providerCode, typeof error.upstreamCode === 'string' ? error.upstreamCode : '']
  const has = (...values: string[]) => values.some(value => codes.includes(value))
  const text = (zh: string, en: string) => language === 'zh' ? zh : en
  if (has('video_task_route_changed', 'video_task_route_unavailable', 'video_bound_task_credential_unavailable', 'video_bound_task_routing_snapshot_unavailable')) return text('此历史任务的原连接或凭据已变更或不可用。请恢复原连接后查询已有任务；不会使用新连接重新生成。', 'This historical task’s original connection or credentials changed or are unavailable. Restore the original connection to query the existing task; it will not be regenerated through a new connection.')
  if (error.providerFailureCategory === 'authorization' || error.status === 401 || error.status === 403 || has('authentication_error', 'invalid_api_key', 'permission_error')) return text('视频供应商鉴权或模型权限校验失败，请检查此连接的 Key 和账号权限。', 'Video provider authorization failed. Check this connection’s key and model permissions.')
  if (has('model_not_found', 'model_not_available', 'third_party_video_channel_unavailable')) return text('此视频线路当前没有该模型的可用渠道，请联系供应商核实。未自动切换线路或重复提交。', 'This video route currently has no available channel for the selected model. Check with the provider. No automatic route switch or resubmission was sent.')
  if (error.providerFailureCategory === 'quota' || error.status === 402 || error.status === 429 || has('insufficient_quota', 'rate_limit_exceeded')) return text('视频供应商额度不足或请求受限，请检查余额和频率限制。未自动重复提交。', 'Video provider quota or rate limit reached. Check balance and limits. No automatic resubmission was sent.')
  if (has('third_party_video_cancel_unsupported')) return text('此协议未提供已适配的云端取消接口。停止本地等待后，云端任务和计费仍可能继续。', 'This protocol has no supported remote cancellation endpoint. The cloud task and charging may continue after local waiting stops.')
  if (has('video_provider_submission_unknown', 'PROVIDER_TIMEOUT', 'PROVIDER_NETWORK_ERROR')) return text('提交结果不明，上游是否受理及计费尚不确定。请先查看供应商任务记录，不要直接重复生成。', 'Submission outcome is unknown; upstream acceptance and charging are uncertain. Check provider task history before submitting again.')
  if (has('video_provider_reconcile_timeout', 'third_party_video_output_missing', 'video_provider_output_missing')) return text('已有视频任务尚未取得可用结果，请恢复查询或下载原任务，不要重新生成。', 'The existing video task has no available result yet. Resume querying or downloading the original task instead of regenerating.')
  if (has('third_party_video_endpoint_invalid') || error.status === 404 || error.status === 405) return text('视频接口路径或模型不存在，或此协议未开放。请检查连接 URL、协议和精确型号。', 'The video endpoint or model was not found, or this protocol is not enabled. Check the connection URL, protocol and exact model ID.')
  if (has('third_party_video_model_unsupported', 'third_party_video_model_mismatch')) return text('此精确型号尚未适配该第三方协议，或返回的型号与任务不一致。请选择已适配的型号。', 'This exact model is unsupported by the third-party protocol, or the returned model does not match the task. Select an adapted model.')
  if (has('third_party_video_operation_unsupported', 'third_party_video_reference_unsupported', 'third_party_video_parameter_unsupported', 'third_party_video_prompt_required')) return text('此第三方视频协议不支持所选操作、参数或参考素材，或缺少提示词。请检查当前型号的可用选项。', 'This third-party video protocol does not support the selected operation, parameters or references, or requires a prompt. Check the model’s available options.')
  if (typeof error.status === 'number' && error.status >= 500) return text('视频供应商服务当前不可用。已有任务请稍后恢复查询；提交是否受理不明时，先查看供应商记录。', 'The video provider is unavailable. Resume querying existing tasks later; check provider history if submission acceptance is uncertain.')
  if (codes.some(value => value.startsWith('third_party_video_'))) return text('第三方视频请求或返回结果未通过校验。请核实供应商状态和所选协议；已受理任务应恢复查询，未自动重新生成。', 'The third-party video request or result failed validation. Check provider status and the selected protocol. Resume querying accepted tasks; no automatic regeneration was sent.')
  if (code.startsWith('video_provider_')) return text('视频任务未完成，请检查供应商状态。已有任务优先恢复查询或下载，未自动重新生成。', 'The video task did not complete. Check provider status and resume querying or downloading the existing task. No automatic regeneration was sent.')
  return undefined
}
