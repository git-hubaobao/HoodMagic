import { createDefaultVideoToolSettings, desktopDefaults } from '@hoodmagic/storage'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { GeneralSettings } from './GeneralSettings'

describe('General settings fields', () => {
  it.each(['zh', 'en'] as const)('previews the new blank image independently from video settings in %s', (language) => {
    const settings = createDefaultVideoToolSettings()
    settings.desktopPreferences = { ...desktopDefaults, imageAspect: '3:4', imageResolution: '4k' }
    const markup = renderToStaticMarkup(<GeneralSettings group="creation" settings={settings} language={language} onChange={vi.fn()} />)
    expect(markup).toContain(language === 'zh' ? '图片画幅' : 'Image aspect ratio')
    expect(markup).toContain('3072 × 4096 px')
    expect(markup).toContain('16:9')
    expect(markup).toContain('1080 px')
  })
  it.each(['zh', 'en'] as const)('has theme, language, zoom and startup selectors in %s', (language) => {
    const markup = renderToStaticMarkup(
      <GeneralSettings settings={createDefaultVideoToolSettings()} language={language} onChange={vi.fn()} />,
    )
    expect(markup.match(/aria-haspopup="listbox"/gu)).toHaveLength(4)
    expect(markup).toContain(language === 'zh' ? '界面模式' : 'Appearance')
    expect(markup).toContain(language === 'zh' ? '语言' : 'Language')
    expect(markup).not.toContain('type="submit"')
    expect(markup).not.toContain('disabled=""')
  })
  it.each(['general', 'creation', 'shortcuts'] as const)('disables preference changes without the owning controller for %s', (group) => {
    const markup = renderToStaticMarkup(<GeneralSettings group={group} settings={createDefaultVideoToolSettings()} language="en" />)
    const controls = markup.match(/<(?:input|button)\b[^>]*>/gu) ?? []
    const fields = controls.filter(control => control.includes('aria-haspopup="listbox"') || control.includes('role="switch"'))
    expect(fields.length).toBeGreaterThan(0)
    for (const field of fields) expect(field).toContain('disabled=""')
  })
  it('retains explicit saving recovery after a notification is dismissed', () => {
    const markup = renderToStaticMarkup(<GeneralSettings settings={createDefaultVideoToolSettings()}
      language="en" onChange={vi.fn()} failedPreferences={{ appearanceTheme: 'light' }}
      retryingPreferences onRetryPreferences={async () => {}} />)
    expect(markup).toContain('general-settings-save-recovery')
    expect(markup).toContain('Retry saving')
    expect(markup).toContain('disabled=""')
    expect(markup.match(/aria-haspopup="listbox"/gu)).toHaveLength(4)
    expect(markup).not.toContain('notification-card')
  })
})
