import { describe, expect, it } from 'vitest'
import { sanitizeGatewayError } from './imageProviderService.errors'
import { providerFailure } from './imageTaskCoordinatorContracts'

describe('safe provider image diagnosis', () => {
  it.each([
    [400, 'Check the model ID, image size and optional parameters'],
    [503, 'temporarily unavailable'],
    [401, 'Check the saved API key'],
    [404, 'generation path'],
    [429, 'retry manually after waiting'],
  ])('projects actionable HTTP %i guidance through the public task boundary', (status, guidance) => {
    const error = sanitizeGatewayError(
      {
        code: 'image2_upstream_error',
        status,
        message: 'secret prompt https://user:password@host/private?key=other-secret',
        upstreamCode: 'other_secret_in_valid_identifier',
        upstreamType: 'invalid_request_error',
      },
      'known-secret',
    )
    const projected = providerFailure(error)
    expect(projected.message).toContain(guidance)
    expect(projected.status).toBe(status)
    expect(projected.upstreamType).toBe('invalid_request_error')
    expect(projected.upstreamCode).toBeUndefined()
    expect(JSON.stringify(projected)).not.toMatch(/secret|password|https:\/\//)
  })

  it('uses only allowlisted model errors and never guesses the bad field from HTTP 400', () => {
    const publicError = providerFailure(
      sanitizeGatewayError(
        {
          code: 'image2_upstream_error',
          status: 400,
          message: 'size is invalid',
        },
        '',
      ),
    )
    expect(publicError.message).toContain('status alone does not identify the invalid field')
    expect(publicError.message).toContain('no automatic retry')
    const unavailable = providerFailure(
      sanitizeGatewayError(
        {
          code: 'image2_upstream_error',
          status: 400,
          upstreamCode: 'model_not_found',
          message: 'private',
        },
        '',
      ),
    )
    expect(unavailable.message).toContain('exact model ID and account access')
  })
})
