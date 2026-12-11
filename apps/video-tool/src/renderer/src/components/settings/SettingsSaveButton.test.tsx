import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SettingsSaveButton, type SettingsSaveState } from './SettingsSaveButton'

const stateCases = [
  ['idle', 'Save settings', 'save'],
  ['saving', 'Saving settings', 'loader-circle'],
  ['error', 'Save failed', 'circle-alert'],
] as const satisfies ReadonlyArray<readonly [SettingsSaveState, string, string]>

const renderButton = (saveState: SettingsSaveState, label: string): string =>
  renderToStaticMarkup(
    createElement(SettingsSaveButton, {
      label,
      onClick: () => undefined,
      saveState,
    }),
  )

describe('SettingsSaveButton', () => {
  it.each(stateCases)('renders the %s state as one stable icon-and-label button', (saveState, label, iconName) => {
    const markup = renderButton(saveState, label)

    expect(markup).toContain(`save-button-${saveState}`)
    expect(markup).toContain(`lucide-${iconName}`)
    expect(markup.match(/<svg\b/gu)).toHaveLength(1)
    expect(markup.match(/<span\b/gu)).toHaveLength(1)
    expect(markup).toContain(`<span class="action-label">${label}</span>`)
    expect(markup).toContain(`aria-busy="${saveState === 'saving' ? 'true' : 'false'}"`)
    expect(markup.includes('disabled=""')).toBe(saveState === 'saving')
  })

  it('stays disabled for an external busy operation without claiming a save is pending', () => {
    const markup = renderToStaticMarkup(
      createElement(SettingsSaveButton, {
        busy: true,
        label: 'Save settings',
        onClick: () => undefined,
        saveState: 'idle',
      }),
    )

    expect(markup).toContain('disabled=""')
    expect(markup).toContain('aria-busy="false"')
    expect(markup).toContain('lucide-save')
  })

  it('keeps the inline-flex button out of flex-item blockification', () => {
    const markup = renderButton('idle', 'Save settings')

    expect(markup).toMatch(/^<div class="settings-save-button-slot"><button\b[\s\S]*<\/button><\/div>$/u)
  })
})
