import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UserPreferenceSaveNotice } from './UserPreferenceSaveNotice'
import { userPreferenceFailureFingerprint } from './UserPreferenceController'
describe('T05 actionable failed fields', () => {
  it('lists only failed fields and exposes retry and dismiss controls', () => {
    const onRetry = async () => {}
    const props = { failed: { appearanceTheme: 'light' as const }, retrying: false, language: 'en' as const, onRetry }
    const html = renderToStaticMarkup(createElement(UserPreferenceSaveNotice, props))
    expect(html).toContain('Theme')
    expect(html).not.toContain('Language')
    expect(html).toContain('notification-card')
    expect(html).toContain('notification-dismiss')
    expect(html).toContain('aria-label="Close"')
    expect(html).toContain('Retry saving')
    expect(renderToStaticMarkup(createElement(UserPreferenceSaveNotice, { ...props, failed: {} }))).toBe('')
    expect(renderToStaticMarkup(createElement(UserPreferenceSaveNotice, { ...props, retrying: true, language: 'zh' }))).toContain('disabled=""')
  })
  it('uses the same dismissal identity across owners, locale and property order without clearing failed data', () => {
    const failed = { appearanceTheme: 'light' as const, interfaceLanguage: 'en' as const }
    const fingerprint = userPreferenceFailureFingerprint(failed)
    const reordered = { interfaceLanguage: 'en' as const, appearanceTheme: 'light' as const }
    expect(userPreferenceFailureFingerprint(reordered)).toBe(fingerprint)
    const props = { failed, retrying: false, onRetry: async () => {}, onDismiss: () => {}, dismissedFingerprint: fingerprint }
    for (const language of ['zh', 'en'] as const) {
      expect(renderToStaticMarkup(createElement(UserPreferenceSaveNotice, { ...props, language }))).toBe('')
    }
    expect(failed).toEqual({ appearanceTheme: 'light', interfaceLanguage: 'en' })
    expect(renderToStaticMarkup(createElement(UserPreferenceSaveNotice, { ...props, language: 'en', failed: { appearanceTheme: 'dark' } }))).toContain('Retry saving')
    expect(renderToStaticMarkup(createElement(UserPreferenceSaveNotice, { ...props, language: 'en', dismissedFingerprint: undefined }))).toContain('Retry saving')
  })
})
