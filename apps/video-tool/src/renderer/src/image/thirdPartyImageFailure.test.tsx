import { describe, expect, it } from 'vitest'
import { imageFailureMessage } from './imageFailurePresentation'

describe('localized safe third-party image failures', () => {
  it('explains missing upstream channels before generic HTTP 503', () => {
    const error = { code: 'gemini_image_channel_unavailable', status: 503, upstreamCode: 'model_not_found', message: 'SECRET provider details' }
    expect(imageFailureMessage(error, 'zh')).toContain('渠道')
    expect(imageFailureMessage(error, 'en')).toContain('channel')
    expect(imageFailureMessage(error, 'zh')).not.toContain('SECRET')
  })
  it.each([401, 403, 404, 429, 503])('localizes HTTP %s without forwarding provider prose', status => {
    const error = { code: 'gemini_image_http_error', status, message: 'SECRET provider details' }
    expect(imageFailureMessage(error, 'zh')).toMatch(/[\u4e00-\u9fff]/u)
    expect(imageFailureMessage(error, 'en')).not.toContain('SECRET')
  })
  it('preserves unknown acceptance guidance instead of suggesting a blind resubmit', () => {
    expect(imageFailureMessage({ code: 'image2_request_timeout' }, 'zh')).toContain('受理')
    expect(imageFailureMessage({ code: 'image2_transport_error' }, 'en')).toContain('acceptance')
  })
})
