import { describe, expect, it, vi } from 'vitest'
import { ProviderPreviewWindowOwnership } from './ProviderPreviewWindowOwnership'

const windowEvent = (id: number) => {
  let destroyed = () => {}
  return {
    event: {
      sender: {
        id,
        once: (_event: string, callback: () => void) => {
          destroyed = callback
        },
      },
    },
    destroy: () => destroyed(),
  }
}
describe('preview window ownership', () => {
  it('rejects foreign windows and tokens, cancels loads, and cleans up destroyed windows', () => {
    const cancel = vi.fn()
    const sessions = new ProviderPreviewWindowOwnership(cancel)
    const first = windowEvent(1)
    const second = windowEvent(2)
    const revision = sessions.begin(first.event, 'provider')
    expect(() => sessions.begin(second.event, 'provider')).toThrow('another_window')
    sessions.complete('provider', revision, 'token')
    expect(() => sessions.assert(second.event, 'provider', 'token')).toThrow('expired')
    expect(() => sessions.assert(first.event, 'provider', 'foreign-token')).toThrow('expired')
    sessions.assert(first.event, 'provider', 'token')
    sessions.release(first.event, 'provider')
    expect(cancel).toHaveBeenCalledWith('provider')
    expect(() => sessions.complete('provider', revision, 'late-token')).toThrow('cancelled')
    sessions.begin(first.event, 'other-provider')
    first.destroy()
    expect(cancel).toHaveBeenCalledWith('other-provider')
    expect(() => sessions.assert(first.event, 'other-provider')).toThrow('expired')
  })
  it('rejects stale results after a second pull and bounds cached owners', () => {
    const sessions = new ProviderPreviewWindowOwnership(vi.fn())
    const first = windowEvent(1)
    const previous = sessions.begin(first.event, 'provider')
    const next = sessions.begin(first.event, 'provider')
    expect(() => sessions.complete('provider', previous, 'old')).toThrow('cancelled')
    sessions.complete('provider', next, 'new')
    for (let index = 0; index < 31; index++) sessions.begin(first.event, `provider-${index}`)
    expect(() => sessions.begin(first.event, 'overflow')).toThrow('limit')
  })
})
