import { describe, expect, it } from 'vitest'
import { getMediaCatalogCopy } from './mediaCatalogSettingsCopy'
import { isNetworkSettingsError, providerSettingsErrorMessage } from './providerSettingsErrors'

describe('safe provider settings errors', () => {
  const copy = getMediaCatalogCopy('zh')
  it.each(['zh', 'en'] as const)('explains distinct profile/model capacity and keeps network/storage errors separate in %s', language => {
    const localized = getMediaCatalogCopy(language)
    const profiles = providerSettingsErrorMessage(new Error("Error invoking remote method: provider_profile_capacity_exceeded"), localized)
    const models = providerSettingsErrorMessage({ reasonCode: 'media_model_capacity_exceeded' }, localized)
    expect(profiles).toMatch(/100/u)
    expect(profiles).toMatch(language === 'zh' ? /供应商.*上限/ : /provider.*limit/i)
    expect(models).toMatch(/1,?000/u)
    expect(models).toMatch(language === 'zh' ? /模型.*上限/ : /model.*limit/i)
    expect(profiles).not.toBe(models)
    for (const code of ['media_configuration_storage_failed', 'network_capacity', 'network_timeout', 'model_runtime_unavailable']) {
      const message = providerSettingsErrorMessage(code, localized)
      expect(message).not.toBe(profiles)
      expect(message).not.toBe(models)
    }
    expect(providerSettingsErrorMessage('prefix_provider_profile_capacity_exceeded_suffix', localized)).toBe(localized.operationFailed)
  })
  it('explains unsupported remote preview rows in both languages without reporting an operation failure', () => {
    for (const language of ['zh', 'en'] as const) {
      const localized = getMediaCatalogCopy(language)
      const message = providerSettingsErrorMessage('model_support_descriptor_missing', localized)
      expect(message).toBe(providerSettingsErrorMessage('manual_model_not_supported', localized))
      expect(message).not.toBe(localized.operationFailed)
      expect(message).toMatch(language === 'zh' ? /目录可见不代表/ : /Catalog visibility does not establish/)
    }
  })
  it('explains missing video protocols without directing third-party users to official services', () => {
    for (const language of ['zh', 'en'] as const) {
      const localized = getMediaCatalogCopy(language)
      for (const code of ['official_video_service_required', 'third_party_video_protocol_required']) {
        const message = providerSettingsErrorMessage(code, localized)
        expect(message).toMatch(language === 'zh' ? /视频协议/ : /video protocol/)
        expect(message).not.toMatch(/官方|official/)
      }
    }
  })
  it('distinguishes an empty catalog and unavailable upstream channel from local adapter support', () => {
    expect(providerSettingsErrorMessage('provider_model_catalog_empty', copy)).toContain('未返回')
    expect(providerSettingsErrorMessage('gemini_image_channel_unavailable', copy)).toContain('渠道')
    expect(providerSettingsErrorMessage('manual_model_not_supported', copy)).not.toContain('官方线路')
  })
  it('gives actionable stale-preview and manual-template guidance without forwarding secrets', () => {
    const message = providerSettingsErrorMessage(
      new Error('preview_token_expired secret-private-key https://private.invalid'),
      copy,
    )
    expect(message).toContain('重新拉取')
    expect(message).not.toContain('secret-private-key')
    expect(message).not.toContain('private.invalid')
    expect(providerSettingsErrorMessage(new Error('manual_model_not_supported'), copy)).toContain('完整模型 ID')
  })
  it('distinguishes missing capability evidence from conflicting evidence', () => {
    for (const language of ['zh', 'en'] as const) {
      const localized = getMediaCatalogCopy(language)
      const missing = providerSettingsErrorMessage('model_capability_evidence_missing', localized)
      const conflict = providerSettingsErrorMessage('model_capability_evidence_conflict', localized)
      expect(missing).not.toBe(localized.operationFailed)
      expect(conflict).not.toBe(missing)
      expect(missing).toMatch(language === 'zh' ? /待核实/ : /verification/)
      expect(conflict).toMatch(language === 'zh' ? /冲突/ : /conflict/)
    }
  })
  it('separates task inspection, recovery, and unrelated busy failures in both languages', () => {
    for (const language of ['zh', 'en'] as const) {
      const localized = getMediaCatalogCopy(language)
      expect(providerSettingsErrorMessage('provider_configuration_inspection_failed', localized)).toMatch(
        language === 'zh' ? /无法确认任务状态/ : /Unable to verify task state/,
      )
      expect(providerSettingsErrorMessage('provider_configuration_recovering', localized)).toMatch(
        language === 'zh' ? /正在恢复/ : /recovering/,
      )
      expect(providerSettingsErrorMessage('provider_configuration_recoverable_remote', localized)).toMatch(
        language === 'zh' ? /远端/ : /remote/i,
      )
      expect(providerSettingsErrorMessage('provider_configuration_state_changed', localized)).toMatch(
        language === 'zh' ? /重新检查/ : /Check again/,
      )
      expect(providerSettingsErrorMessage('database_busy', localized)).not.toMatch(/仍有任务运行|running tasks/)
    }
  })
  it('does not expose arbitrary upstream messages', () => {
    expect(providerSettingsErrorMessage(new Error('raw upstream message private-key'), copy)).toBe(copy.operationFailed)
  })
  it.each(['zh', 'en'] as const)('preserves route failure distinctions and recovery in %s', (language) => {
    const localized = getMediaCatalogCopy(language)
    const reasons = [
      'network_proxy_unreachable',
      'network_connection',
      'network_proxy_authentication',
      'network_dns',
      'network_fake_ip',
      'network_tls',
      'network_timeout',
      'network_cancelled',
      'provider_transport_target_forbidden',
      'provider_transport_target_invalid',
      'network_unsupported_proxy',
      'network_capacity',
    ]
    const messages = reasons.map((messageKey) => {
      const error = { messageKey, details: { requestId: 'private-request', networkStage: 'dns', networkRevision: 4 } }
      expect(isNetworkSettingsError(error)).toBe(true)
      const message = providerSettingsErrorMessage(error, localized)
      expect(message).not.toBe(localized.operationFailed)
      expect(message).not.toMatch(/private-request|networkStage|供应商暂不可用|provider is unavailable/u)
      return message
    })
    expect(new Set(messages).size).toBe(reasons.length)
  })
  it.each(['zh', 'en'] as const)('distinguishes 401 and 403 in %s without blaming the route', (language) => {
    const localized = getMediaCatalogCopy(language)
    const authentication = providerSettingsErrorMessage('network_provider_authentication', localized)
    const permission = providerSettingsErrorMessage('network_provider_forbidden', localized)
    expect(authentication).not.toBe(permission)
    expect(authentication).toMatch(/401/u)
    expect(permission).toMatch(/403/u)
    expect(providerSettingsErrorMessage(new Error('HTTP 401 unauthorized'), localized)).toBe(authentication)
    expect(providerSettingsErrorMessage(new Error('HTTP 403 forbidden'), localized)).toBe(permission)
    expect(isNetworkSettingsError('network_provider_authentication')).toBe(false)
    expect(isNetworkSettingsError('network_provider_forbidden')).toBe(false)
  })
  it('classifies safe discovery reason codes and selection conflicts', () => {
    expect(providerSettingsErrorMessage(new Error('provider_model_discovery_request_incompatible'), copy)).toContain(
      '模型目录请求',
    )
    expect(providerSettingsErrorMessage(new Error('provider_model_discovery_rate_limited'), copy)).toContain('过于频繁')
    expect(providerSettingsErrorMessage(new Error('provider_model_preview_target_changed'), copy)).toContain('重新拉取')
    expect(providerSettingsErrorMessage(new Error('provider_model_selection_conflict'), copy)).toContain('重新拉取')
    expect(providerSettingsErrorMessage(new Error('provider_model_discovery_authentication_failed'), copy)).toContain(
      'API Key',
    )
  })
})
