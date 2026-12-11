import { describe, expect, it } from 'vitest'
import { rendererTaskFailureDetail } from './index'

describe('safe localized video task failure details', () => {
  it.each(['zh', 'en'] as const)('explains historical route changes without provider details in %s', language => {
    const message = rendererTaskFailureDetail({ code: 'video_task_route_changed', message: 'SECRET https://private.example/?key=secret' }, language)
    expect(message).toContain(language === 'zh' ? '原连接' : 'original connection')
    expect(message).not.toContain('SECRET')
    expect(message).not.toContain('https:')
  })
  it.each(['third_party_video_model_unsupported', 'third_party_video_parameter_unsupported', 'third_party_video_task_failed', 'third_party_video_cancel_unsupported', 'third_party_video_response_invalid'])('localizes %s and never shows raw messages', code => {
    const error = { code, message: 'SECRET provider response' }
    expect(rendererTaskFailureDetail(error, 'zh')).toMatch(/[\u4e00-\u9fff]/u)
    expect(rendererTaskFailureDetail(error, 'en')).not.toContain('SECRET')
  })
  it('uses Main-projected provider code for Canvas wrapped failures', () => {
    expect(rendererTaskFailureDetail({ code: 'video_provider_reconcile_failed', providerCode: 'video_task_route_unavailable', message: 'SECRET' }, 'zh')).toContain('原连接')
    expect(rendererTaskFailureDetail({ code: 'video_provider_create_rejected', providerFailureCategory: 'authorization', message: 'SECRET' }, 'en')).toContain('permission')
    expect(rendererTaskFailureDetail({ code: 'third_party_video_http_error', status: 503, upstreamCode: 'model_not_found' }, 'zh')).toContain('渠道')
  })
  it('never recommends resubmitting an accepted or uncertain job', () => {
    expect(rendererTaskFailureDetail({ code: 'video_provider_submission_unknown' }, 'zh')).toContain('受理')
    expect(rendererTaskFailureDetail({ code: 'third_party_video_cancel_unsupported' }, 'en')).toContain('continue')
  })
})
