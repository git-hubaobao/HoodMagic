import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import { isNetworkSettingsError, networkSettingsErrorCode } from './networkSettingsErrors'

export { isNetworkSettingsError }

// Match only known codes; never render raw upstream or IPC error messages.
export const providerSettingsErrorMessage = (error: unknown, copy: MediaCatalogCopy): string => {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : error && typeof error === 'object' && typeof (error as { messageKey?: unknown }).messageKey === 'string'
          ? (error as { messageKey: string }).messageKey
          : error && typeof error === 'object' && typeof (error as { reasonCode?: unknown }).reasonCode === 'string'
            ? (error as { reasonCode: string }).reasonCode
            : ''
  const candidate = networkSettingsErrorCode(error) || raw
  const code = /(?:http|status(?:code)?|status\s+code)\s*[:=]?\s*401\b/iu.test(candidate)
    ? 'provider_http_401'
    : /(?:http|status(?:code)?|status\s+code)\s*[:=]?\s*403\b/iu.test(candidate)
      ? 'provider_http_403'
      : candidate
  const zh = copy.providers === '供应商'
  // Electron may wrap a safe Main code in an IPC error prefix. Match complete
  // code tokens, never generic words such as busy or unavailable.
  const has = (value: string) => new RegExp(`(?:^|[^a-z0-9_])${value}(?:$|[^a-z0-9_])`).test(code)
  if (/network_configuration_conflict/.test(code))
    return zh
      ? '网络配置已变化，请打开网络设置重新载入后保存。'
      : 'The network configuration changed. Open Network settings, reload it, and save again.'
  const routeMessages: Record<string, [string, string]> = {
    network_proxy_unreachable: [
      '无法连接代理，请检查代理主机和端口，然后重试。',
      'The proxy could not be reached. Check the proxy host and port, then retry.',
    ],
    network_connection: [
      '无法直连供应商，请检查服务地址和网络路线。',
      'A direct connection to the provider could not be established. Check the endpoint and network route.',
    ],
    network_proxy_authentication: [
      '代理认证失败，请检查认证信息或更新代理凭据。',
      'Proxy authentication failed. Check the credentials or update the proxy credentials.',
    ],
    network_proxy_credentials_unavailable: [
      '代理凭据不可用，请重新输入并保存代理认证信息。',
      'Proxy credentials are unavailable. Re-enter and save the proxy credentials.',
    ],
    network_dns: [
      '无法解析供应商地址，请打开网络设置检查 DNS 或代理路线。',
      'The provider address could not be resolved. Open Network settings and check DNS or the proxy route.',
    ],
    network_fake_ip: [
      '检测到 Fake-IP 地址，已阻止直连，请检查网络路线。',
      'A Fake-IP address was detected and direct connection was blocked. Check the network route.',
    ],
    network_tls: [
      '无法建立可信的 TLS 连接，请检查地址、证书和网络路线。',
      'A trusted TLS connection could not be established. Check the endpoint, certificate, and network route.',
    ],
    network_timeout: [
      '网络请求超时，请检查网络设置后重试。',
      'The network request timed out. Check Network settings and retry.',
    ],
    network_cancelled: [
      '网络请求已取消，可以重新检查或重试。',
      'The network request was cancelled. Check again or retry.',
    ],
    network_target_invalid: [
      '供应商目标地址无效，请检查 API 地址。',
      'The provider target is invalid. Check the API endpoint.',
    ],
    network_target_forbidden: [
      '供应商目标地址被安全策略阻止，请检查 API 地址。',
      'The provider target was blocked by the security policy. Check the API endpoint.',
    ],
    provider_transport_target_forbidden: [
      '供应商目标地址被安全策略阻止，请检查 API 地址。',
      'The provider target was blocked by the security policy. Check the API endpoint.',
    ],
    provider_transport_target_invalid: [
      '供应商目标地址无效，请检查 API 地址。',
      'The provider target is invalid. Check the API endpoint.',
    ],
    network_unsupported_proxy: [
      '当前代理类型或系统代理规则不受支持，请打开网络设置调整路线。',
      'This proxy type or system proxy rule is unsupported. Open Network settings and adjust the route.',
    ],
    network_capacity: ['网络请求过多，请稍后重试。', 'Too many network requests are active. Retry later.'],
  }
  const routeMessage = routeMessages[code]
  if (routeMessage) return zh ? routeMessage[0] : routeMessage[1]
  if (code === 'provider_http_401' || code === 'network_provider_authentication')
    return zh
      ? '供应商返回 401：认证失败，请检查 API Key。'
      : 'The provider returned 401: authentication failed. Check the API key.'
  if (code === 'provider_http_403' || code === 'network_provider_forbidden')
    return zh
      ? '供应商返回 403：当前凭据无权访问此资源。'
      : 'The provider returned 403: the current credentials cannot access this resource.'
  if (/network_(?:directory_)/.test(code))
    return zh
      ? '模型目录接口返回无效或不可用，请检查供应商地址后重试。'
      : 'The model directory endpoint was invalid or unavailable. Check the provider endpoint and retry.'
  if (has('provider_model_discovery_permission_denied'))
    return zh
      ? '模型目录已连通，但当前凭据没有访问权限（HTTP 403）。'
      : 'The model directory is reachable, but the current credential is not permitted to access it (HTTP 403).'
  if (has('provider_model_discovery_authentication_failed'))
    return zh
      ? '模型目录认证失败，请检查供应商 API Key 和模型访问权限。'
      : 'Model catalog authentication failed. Check the provider API key and model access.'
  if (/network_provider_rate_limited/.test(code))
    return zh ? '供应商请求受到频率限制，请稍后重试。' : 'The provider rate limited the request. Retry later.'
  if (/network_provider_unavailable/.test(code))
    return zh
      ? '供应商服务暂不可用，请检查供应商状态后重试。'
      : 'The provider service is temporarily unavailable. Check its status and retry.'
  if (/network_request_incompatible/.test(code))
    return zh
      ? '供应商目录请求与当前接口不兼容，请检查 API 地址和接口版本。'
      : 'The provider directory request is incompatible with this endpoint. Check the API URL and interface version.'
  if (has('provider_configuration_inspection_failed'))
    return zh
      ? '暂时无法确认任务状态，尚未移除供应商，请重新检查。'
      : 'Unable to verify task state. The provider was not removed. Check again.'
  if (has('provider_configuration_recovering'))
    return zh ? '正在恢复任务状态，完成后可重新检查。' : 'Task state is recovering. Check again when recovery finishes.'
  if (has('provider_configuration_recoverable_remote'))
    return zh
      ? '仍有远端任务需要此连接查询或恢复，暂时无法移除，请稍后重新检查。'
      : 'Remote tasks still need this connection for recovery or result retrieval. Check again later.'
  if (has('provider_configuration_confirmation_required') || has('provider_configuration_state_changed'))
    return zh
      ? '任务或配置状态已变化，尚未移除供应商，请重新检查并确认。'
      : 'Task or configuration state changed. The provider was not removed. Check again and confirm.'
  if (has('provider_configuration_in_flight'))
    return zh
      ? '此供应商仍有任务运行或取消收尾，请完成后重新检查。'
      : 'This provider has running tasks or cancellation cleanup in progress. Check again after they finish.'
  if (/model_(?:capability|support)_evidence_conflict/.test(code))
    return zh
      ? '此型号的能力证据与已保存配置冲突，已暂停生成。原配置与内容已保留，请重新选择已核实的对应操作模型。'
      : 'Capability evidence conflicts with the saved configuration. Generation is paused; settings and content are retained. Select a verified model for this operation.'
  if (/model_(?:capability|support)_evidence_missing/.test(code))
    return zh
      ? '此型号的输入、输出和操作合同待核实，暂不可生成。原配置已保留，目录可见不代表具备文本能力。'
      : 'This model needs capability and operation verification before generation. Its configuration is retained; catalog visibility does not establish text support.'
  if (has('provider_profile_capacity_exceeded'))
    return zh
      ? '供应商连接数量已达上限（100 个）。现有配置未更改，请编辑现有连接，或移除不再使用的连接后再添加。'
      : 'The provider connection limit (100) has been reached. Existing settings are unchanged. Edit an existing connection or remove an unused one before adding another.'
  if (has('media_model_capacity_exceeded'))
    return zh
      ? '模型配置数量已达上限（1000 个）。现有配置未更改，请移除不再使用的模型后再添加。'
      : 'The model configuration limit (1,000) has been reached. Existing settings are unchanged. Remove an unused model before adding another.'
  if (/storage_failed|provider_installation_compensated/.test(code))
    return zh
      ? '配置未能保存，现有配置未更改。请重试或检查本地存储。'
      : 'The configuration could not be saved. Existing settings are unchanged. Retry or check local storage.'
  if (/official_video_service_required|third_party_video_protocol_required/.test(code))
    return zh
      ? '当前连接未配置此型号支持的视频协议，请在供应商设置中选择已适配的服务协议后重新拉取。'
      : 'This connection has no supported video protocol for this model. Select an integrated service protocol in provider settings, then fetch models again.'
  if (/model_catalog_empty/.test(code))
    return zh
      ? '当前令牌未返回任何模型。内置或手动添加的型号仍需上游开通权限，不能据此确认可生成。'
      : 'The current token returned no models. Built-in or manually added models still require upstream access; generation is unverified.'
  if (/channel_unavailable|model_not_found/.test(code))
    return zh
      ? '此连接当前没有该模型的可用渠道，请向供应商确认精确型号与令牌权限。'
      : 'This connection currently has no available channel for this model. Confirm the exact model and token access with the provider.'
  if (/provider_disabled|installation_disabled|model_disabled/.test(code))
    return zh ? '供应商或模型已停用，请先启用。' : 'The provider or model is disabled. Enable it first.'
  if (/missing_configuration|missing_credentials|credential_missing|configuration_incomplete/.test(code))
    return zh
      ? '连接尚未配置完整，请在供应商设置中保存正确的地址和 API Key。'
      : 'Complete the provider URL and API key in settings.'
  if (/surface|not_applicable/.test(code))
    return zh
      ? '此模型不支持当前入口，请使用模型标注的 Chat 或 Canvas 入口。'
      : 'Use a Chat or Canvas entry supported by this model.'
  if (/retired|contract|adapter/.test(code))
    return zh
      ? '此模型合同尚未适配或已停用，请选择已支持的模型协议。'
      : 'This model contract is unsupported or retired. Select a supported model protocol.'
  if (
    /preview.*(?:expired|stale|invalid|missing)|configuration_revision|registry_fingerprint|target_changed|selection_conflict/.test(
      code,
    )
  )
    return zh
      ? '配置或目录已变化，请关闭窗口并重新拉取模型后再添加。'
      : 'The configuration or catalog changed. Close this window and fetch models again.'
  if (
    /model_support_descriptor_missing|manual_model_not_supported|model_not_supported|template.*(?:invalid|unsupported|mismatch)|unsupported_model/.test(
      code,
    )
  )
    return zh
      ? '此模型尚未适配。请核对完整模型 ID，并选择此连接已支持的协议；目录可见不代表已经支持生成。'
      : 'This model is not supported. Check its full ID and select a protocol supported by this connection. Catalog visibility does not establish generation support.'
  if (/401|403|unauthoriz|authentication|permission/.test(code))
    return zh
      ? '认证或权限检查失败，请确认 API Key 和模型访问权限。'
      : 'Authentication or permission failed. Check the API key and model access.'
  if (/request_incompatible/.test(code))
    return zh
      ? '模型目录请求与此服务不兼容，请检查厂商、API 基础地址和服务支持的模型列表接口；也可使用已适配模型的手动添加入口。'
      : 'The model catalog request is incompatible with this service. Check the provider and API base URL, or manually add a supported model.'
  if (/url|endpoint|address/.test(code))
    return zh
      ? '请检查 API 地址与所选厂商服务是否一致，不要填写具体生成接口路径。'
      : 'Check that the API base URL matches the selected service; do not use a generation operation URL.'
  if (/timeout|timed_out/.test(code)) return copy.operationTimedOut
  if (/429|rate_limit/.test(code))
    return zh
      ? '供应商请求过于频繁，请稍后重新拉取。'
      : 'The provider is rate limiting requests. Try fetching again later.'
  if (/503|unavailable|network|fetch_failed/.test(code))
    return zh
      ? '供应商暂不可用，请检查网络或稍后重试；已有模型未更改。'
      : 'The provider is unavailable. Check your network or retry later; existing models are unchanged.'
  return copy.operationFailed
}
