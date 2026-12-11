import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { GeneralSettings } from './GeneralSettings'

describe('General settings fields', () => {
  it.each(['zh', 'en'] as const)('has only the two immediate preference selectors in %s', (language) => {
    const markup = renderToStaticMarkup(
      <GeneralSettings settings={createDefaultVideoToolSettings()} language={language} onChange={vi.fn()} />,
    )
    expect(markup.match(/aria-haspopup="listbox"/gu)).toHaveLength(2)
    expect(markup).toContain(language === 'zh' ? '界面模式' : 'Appearance')
    expect(markup).toContain(language === 'zh' ? '语言' : 'Language')
    expect(markup).not.toContain('type="submit"')
    expect(markup).not.toContain('disabled=""')
  })
  it('does not offer a no-op preference action without the owning controller', () => {
    const markup = renderToStaticMarkup(<GeneralSettings settings={createDefaultVideoToolSettings()} language="en" />)
    expect(markup.match(/disabled=""/gu)).toHaveLength(2)
  })
  it('retains explicit saving recovery after a notification is dismissed', () => {
    const markup = renderToStaticMarkup(<GeneralSettings settings={createDefaultVideoToolSettings()}
      language="en" onChange={vi.fn()} failedPreferences={{ appearanceTheme: 'light' }}
      retryingPreferences onRetryPreferences={async () => {}} />)
    expect(markup).toContain('general-settings-save-recovery')
    expect(markup).toContain('Retry saving')
    expect(markup).toContain('disabled=""')
    expect(markup.match(/aria-haspopup="listbox"/gu)).toHaveLength(2)
    expect(markup).not.toContain('notification-card')
  })
})
