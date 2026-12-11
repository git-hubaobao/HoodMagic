import { describe, expect, it } from 'vitest'
import { isControlledMediaRecoveryQuery, withControlledMediaRecoveryUrl } from './ControlledMediaResourceUrl'

const recoveryId = '11111111-1111-4111-8111-111111111111'

describe('Main-owned media recovery resource locator', () => {
  it('changes only an opaque cache key, never the controlled artifact locator', () => {
    for (const scheme of ['hoodmagic-image', 'hoodmagic-media']) {
      const original = `${scheme}://artifact/original-result`
      expect(withControlledMediaRecoveryUrl(original, recoveryId)).toBe(`${original}?recovery=${recoveryId}`)
    }
    expect(isControlledMediaRecoveryQuery('')).toBe(true)
    expect(isControlledMediaRecoveryQuery(`?recovery=${recoveryId}`)).toBe(true)
  })

  it.each([
    '?recovery=',
    '?recovery=arbitrary',
    `?recovery=${recoveryId}&recovery=${recoveryId}`,
    `?recovery=${recoveryId}&url=https://private.invalid`,
    `?recovery=%31${recoveryId.slice(1)}`,
    '?token=secret',
  ])('rejects arbitrary query data: %s', (search) => {
    expect(isControlledMediaRecoveryQuery(search)).toBe(false)
  })

  it.each([
    'https://artifact/result',
    'file:///C:/private/result.mp4',
    'hoodmagic-media://private/result',
    'hoodmagic-media://artifact/result/other',
    'hoodmagic-image://artifact/private%2Ffile',
    'hoodmagic-media://artifact/result#other',
    'hoodmagic-media://artifact/result?url=file',
  ])('does not mint resource locators from unowned URLs: %s', (url) => {
    expect(() => withControlledMediaRecoveryUrl(url, recoveryId)).toThrow(TypeError)
  })
})
