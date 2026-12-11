import type { InterfaceLanguage, UserPreferencePatch, VideoToolSettings } from '@hoodmagic/storage'
import { useId } from 'react'
import { getCopy } from '../../i18n'
import { SelectMenu } from '../SelectMenu'

export function GeneralSettings({
  settings,
  language,
  onChange,
  failedPreferences = {},
  retryingPreferences = false,
  onRetryPreferences,
}: Readonly<{
  settings: VideoToolSettings
  language: InterfaceLanguage
  onChange?: ((patch: UserPreferencePatch) => void) | undefined
  failedPreferences?: UserPreferencePatch | undefined
  retryingPreferences?: boolean | undefined
  onRetryPreferences?: (() => Promise<void>) | undefined
}>) {
  const copy = getCopy(language)
  const themeId = useId()
  const languageId = useId()
  return (
    <section className="settings-panel general-settings-panel" aria-label={copy.settings.general.title}>
      <header className="settings-panel-heading">
        <h3>{copy.settings.general.title}</h3>
      </header>
      <div className="general-settings-fields">
        <div className="general-settings-field">
          <label htmlFor={themeId}>{copy.settings.general.appearance}</label>
          <SelectMenu
            id={themeId}
            ariaLabel={copy.app.selectTheme}
            className="general-settings-select"
            menuSize="compact"
            disabled={!onChange}
            value={settings.appearanceTheme}
            options={[
              { value: 'dark', label: copy.app.dark },
              { value: 'light', label: copy.app.light },
            ]}
            onChange={(value) => {
              if (value === 'dark' || value === 'light') onChange?.({ appearanceTheme: value })
            }}
          />
        </div>
        <div className="general-settings-field">
          <label htmlFor={languageId}>{copy.settings.general.language}</label>
          <SelectMenu
            id={languageId}
            ariaLabel={copy.app.selectLanguage}
            className="general-settings-select"
            menuSize="compact"
            disabled={!onChange}
            value={language}
            options={[
              { value: 'zh', label: copy.language.chinese },
              { value: 'en', label: copy.language.english },
            ]}
            onChange={(value) => {
              if (value === 'zh' || value === 'en') onChange?.({ interfaceLanguage: value })
            }}
          />
        </div>
      </div>
      {Object.keys(failedPreferences).length && onRetryPreferences ? (
        <div className="general-settings-save-recovery">
          <span>{copy.settings.general.unsaved}</span>
          <button type="button" className="secondary-button" disabled={retryingPreferences}
            onClick={() => void onRetryPreferences()}>
            {copy.settings.general.retrySave}
          </button>
        </div>
      ) : null}
    </section>
  )
}
