import { describe, expect, it } from 'vitest'
import { resolveAuditFocusIsolation } from '../../test-support/runElectronRendererAudit'

describe('test-owned audit page activation options', () => {
  it('activates onscreen WARP pages when the fixture does not opt out', () => {
    expect(resolveAuditFocusIsolation({ graphics: 'warp' })).toBe(true)
  })
  it('preserves explicit WARP inactivity for hidden/native-focus scenarios', () => {
    expect(resolveAuditFocusIsolation({ graphics: 'warp', focusIsolation: false })).toBe(false)
  })
  it('preserves explicit WARP activation', () => {
    expect(resolveAuditFocusIsolation({ graphics: 'warp', focusIsolation: true })).toBe(true)
  })
  it('does not activate offscreen WARP by default', () => {
    expect(resolveAuditFocusIsolation({ graphics: 'warp-offscreen' })).toBe(false)
  })
  it('does not activate software pages by default', () => {
    expect(resolveAuditFocusIsolation({ graphics: 'software' })).toBe(false)
  })
  it('retains the software default when no graphics option is given', () => {
    expect(resolveAuditFocusIsolation({})).toBe(false)
  })
  it('honors explicit software activation', () => {
    expect(resolveAuditFocusIsolation({ graphics: 'software', focusIsolation: true })).toBe(true)
  })
})
