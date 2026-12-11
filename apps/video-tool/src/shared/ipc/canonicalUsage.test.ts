import { describe, expect, it } from 'vitest'
import { canonicalUsageErrorCode, CanonicalUsageClientError } from './canonicalUsage'

describe('stable usage errors across Electron context isolation', () => {
  it('preserves a safe code after custom properties and the Error prototype are cloned away', () => {
    const original = new CanonicalUsageClientError('usage_page_changed', 'Refresh history.')
    expect(canonicalUsageErrorCode(original)).toBe('usage_page_changed')
    expect(canonicalUsageErrorCode(new Error(original.message))).toBe('usage_page_changed')
    expect(canonicalUsageErrorCode({ message: original.message })).toBe('usage_page_changed')
  })
  it('does not parse arbitrary private errors as known public error codes', () => {
    expect(canonicalUsageErrorCode(new Error('private storage path'))).toBeUndefined()
    expect(canonicalUsageErrorCode({ code: 'secret-value/full-path' })).toBeUndefined()
    expect(canonicalUsageErrorCode(null)).toBeUndefined()
  })
})
