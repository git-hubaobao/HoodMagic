import { describe, expect, it } from 'vitest'

import { assetDecodeWarning, compareCodePointStrings } from './assetLibraryViewModel'

describe('asset library view model', () => {
  it('formats quarantined record counts only when records were rejected', () => {
    expect(assetDecodeWarning(0, 'en', '{count} rejected')).toBeUndefined()
    expect(assetDecodeWarning(2, 'en', '{count} rejected')).toBe('2 rejected')
    expect(assetDecodeWarning(2, 'zh', '\u5df2\u9694\u79bb {count} \u6761')).toBe('\u5df2\u9694\u79bb 2 \u6761')
  })

  it('orders identifiers by Unicode code point without locale-dependent collation', () => {
    expect(compareCodePointStrings('asset-2', 'asset-10')).toBeGreaterThan(0)
    expect(compareCodePointStrings('asset-a', 'asset-b')).toBeLessThan(0)
    expect(compareCodePointStrings('asset-\u{1f600}', 'asset-\u{1f601}')).toBeLessThan(0)
  })
})
