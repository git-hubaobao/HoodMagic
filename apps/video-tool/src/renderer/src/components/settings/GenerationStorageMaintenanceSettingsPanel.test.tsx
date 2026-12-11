import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { VideoToolApi } from '../../../../shared/video'
import { GenerationStorageMaintenanceSettingsPanel } from './GenerationStorageMaintenanceSettingsPanel'

const source = readFileSync(new URL('./GenerationStorageMaintenanceSettingsPanel.tsx', import.meta.url), 'utf8')

const renderPanel = (): string =>
  renderToStaticMarkup(
    createElement(GenerationStorageMaintenanceSettingsPanel, {
      api: {} as VideoToolApi,
      language: 'en',
      onError: () => undefined,
      onToast: () => undefined,
    }),
  )

describe('GenerationStorageMaintenanceSettingsPanel', () => {
  it('renders an unavailable-safe maintenance surface before an active SQLite snapshot is loaded', () => {
    const markup = renderPanel()

    expect(markup).toContain('Generation storage maintenance')
    expect(markup).toContain('Loading maintenance status')
    expect(markup.match(/\sdisabled=""/gu)?.length).toBeGreaterThanOrEqual(5)
  })

  it('uses browser confirmation and the fixed preload API without any path control', () => {
    expect(source).toContain('window.confirm')
    expect(source).toContain('api.createGenerationStorageBackup')
    expect(source).toContain('api.verifyActiveGenerationStorage')
    expect(source).toContain('api.importGenerationStorageBackup')
    expect(source).toContain('api.markGenerationStorageOrphans')
    expect(source).toContain('api.sweepGenerationStorageOrphans')
    expect(source).toContain('GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS')
    expect(source).not.toMatch(/<input\b/u)
    expect(source).not.toMatch(/type=["']file["']/u)
    expect(source).not.toContain('directory')
  })
})
