import { existsSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const mainSource = readFileSync(new URL('./main.tsx', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const rendererStyles = readFileSync(new URL('./styles/renderer.css', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const assetStyles = readFileSync(new URL('./styles/features/assets.css', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const managementStyleUrl = new URL('./management.css', import.meta.url)
const managementStyles = existsSync(managementStyleUrl) ? readFileSync(managementStyleUrl, 'utf8').replace(/\r\n/gu, '\n') : ''
const designSystemStyles = readFileSync(new URL('./app-design-system.css', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const mediaCatalogSource = [
  './components/settings/MediaCatalogSettings.tsx',
  './components/settings/MediaCatalogSettingsModelManagement.tsx',
  './components/settings/MediaCatalogSettingsModelManagementActions.tsx',
  './components/settings/MediaCatalogSettingsModelManagementFilters.tsx',
  './components/settings/ProviderInstallationEditor.tsx',
  './components/settings/ProviderModelDialogs.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/gu, '\n'))
  .join('\n')
const taskHistorySource = readFileSync(new URL('./views/TaskHistoryView.tsx', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')

describe('management surface visual contract', () => {
  it('loads a scoped management layer after polish and before canvas', () => {
    expect(mainSource).toContain("import './styles/renderer.css'")
    const managementImport = rendererStyles.indexOf('"../management.css"')
    expect(managementImport).toBeGreaterThanOrEqual(0)
    expect(managementImport).toBeGreaterThan(rendererStyles.indexOf('"../polish.css"'))
    expect(managementImport).toBeLessThan(rendererStyles.indexOf('"../canvas.css"'))
  })

  it('removes outlined-card framing from every requested surface', () => {
    for (const ruleStart of [
      '.task-history-page {\n  border: 0;',
      '.compact-asset-card {\n  border: 0;',
      '.settings-modal {\n  border: 0;',
      '.media-defaults-card {\n  border: 0;',
      '.prompt-template-editor-dialog {\n  border: 0;',
    ]) {
      expect(managementStyles).toContain(ruleStart)
    }
  })

  it('uses elevation and tonal surfaces instead of card outlines', () => {
    expect(managementStyles).toContain('box-shadow: var(--shadow-2);')
    expect(managementStyles).toContain('background: var(--surface-2);')
    expect(managementStyles).toContain('border-radius: var(--radius-md);')
  })

  it('presents assets as elevated media tiles and history as continuous rows', () => {
    expect(managementStyles).toContain('.compact-asset-card:hover {\n  background: var(--surface-raised);')
    expect(managementStyles).not.toContain('transform: translateY(-2px);')
    expect(managementStyles).toContain('.asset-preview-frame {\n  border: 0;')
    expect(managementStyles).toContain(
      '.task-history-page {\n  border: 0;\n  border-radius: 0;\n  background: transparent;',
    )
    expect(managementStyles).toContain('.task-history-page .task-table-row {\n  border: 0;')
    expect(managementStyles).toMatch(/\.task-history-page \.task-table-row\s*\{[^}]*box-shadow:\s*none;/u)
    expect(managementStyles).toContain('.task-history-page .empty-card {\n  border: 0;')
  })

  it('keeps asset upload actions on the shared control geometry', () => {
    expect(assetStyles).not.toContain('.asset-page-header span {')
    expect(assetStyles).toContain('.asset-page-header > div:first-child > span {')
    expect(designSystemStyles).toContain(
      '.asset-upload-actions .primary-button,\n.asset-upload-actions .secondary-button {\n  display: inline-flex;\n  grid-column: auto;\n  align-items: center;\n  justify-content: center;\n  gap: 8px;\n  padding-inline: 16px;',
    )
  })

  it('keeps four compact history columns while actions float outside the grid', () => {
    expect(taskHistorySource).toContain('className="task-model-cell"')
    expect(taskHistorySource).toContain('className="task-time-cell"')
    expect(taskHistorySource).toContain('className="row-actions task-row-actions"')
    expect(taskHistorySource).not.toContain('<span role="columnheader">{t.actions}</span>')
    expect(taskHistorySource).not.toMatch(/task-result-prompt|task-history-image-preview/u)
    expect(designSystemStyles).toMatch(
      /\.task-history-page \.task-table-head,\r?\n\.task-history-page \.task-table-row \{\r?\n\s*display: grid;\r?\n\s*grid-template-columns: 86px minmax\(160px, 1fr\) minmax\(160px, 0\.85fr\) minmax\(220px, 1\.2fr\);/u,
    )
    expect(designSystemStyles).toMatch(
      /\.task-history-page \.task-table-row > \.task-row-actions \{[^}]*position:\s*absolute;[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/u,
    )
  })

  it('makes the prompt library continuous and the editor shadow-elevated', () => {
    expect(managementStyles).toMatch(/\.prompt-template-library \.prompt-template-library-category-button\[aria-pressed="true"\]\s*\{[^}]*background: var\(--selection-bg\);/u)
    expect(managementStyles).toContain('.prompt-template-row {\n  border: 0;')
    expect(managementStyles).toContain('.prompt-template-row-preview {\n  border: 0;')
    expect(managementStyles).toContain(
      '.prompt-template-editor-dialog {\n  border: 0;\n  background: var(--surface-overlay);\n  box-shadow: var(--shadow-2);',
    )
    expect(managementStyles).toContain(
      '.prompt-template-editor label.prompt-template-editor-check,\n.prompt-template-editor .prompt-template-preview {\n  border: 0;',
    )
    expect(managementStyles).toContain(
      '.prompt-template-editor-header,\n.prompt-template-editor-footer {\n  border: 0;',
    )
    expect(managementStyles).toMatch(/\.prompt-template-editor-header\s*\{[^}]*box-shadow:\s*none;/u)
    expect(managementStyles).toContain('width: min(820px, calc(100% - 32px));')
    expect(managementStyles).toContain(
      '.prompt-template-preview > span,\n.prompt-template-row-preview > span {\n  border: 0;',
    )
  })

  it('retires usage-only surfaces while canonical task history retains its own output presentation', () => {
    expect(managementStyles).not.toMatch(/\.usage-(?:media-tab|filter-card|summary|detail-card)/u)
    const canonical = readFileSync(new URL('./features/usage/canonicalUsage.css', import.meta.url), 'utf8')
    expect(canonical).toContain('.canonical-usage')
    expect(canonical).toContain('.canonical-task-output-summary')
  })

  it('uses one elevated settings window with borderless tonal navigation and rows', () => {
    expect(managementStyles).toContain(
      '.settings-modal {\n  border: 0;\n  border-radius: 12px;\n  background: var(--surface-1);\n  box-shadow: var(--shadow-2);',
    )
    expect(managementStyles).toMatch(/\.settings-nav button\[aria-pressed="true"\]\s*\{[^}]*background: var\(--selection-bg\);/u)
    expect(managementStyles).toContain(
      '.media-catalog-settings .provider-tabs {\n  border: 0;\n  border-radius: var(--radius-md);\n  background: var(--surface-2);',
    )
    expect(managementStyles).toMatch(/\.media-catalog-settings \.provider-tabs button\[aria-pressed="true"\]\s*\{[^}]*background: var\(--selection-bg\);/u)
    expect(managementStyles).toContain('.media-model-row {\n  border: 0;\n  background: transparent;')
    expect(managementStyles).toContain('.media-model-select {\n  border: 0;')
    expect(managementStyles).toContain(
      '.media-defaults-card,\n.media-credential-card,\n.object-storage-panel .toggle-card,\n.settings-panel .notice {\n  border: 0;',
    )
    expect(managementStyles).toContain('.media-endpoint-hint {\n  border: 0;')
    expect(managementStyles).toContain('.settings-content {\n  overflow: auto;')
    expect(managementStyles).toContain('.settings-content > .settings-panel {\n  overflow: visible;')
  })

  it('renders an empty model catalog as a compact status instead of a generic card', () => {
    expect(mediaCatalogSource).toMatch(
      /<section\s+aria-label=\{copy\.modelList\}\s+aria-live="polite"\s+className="media-model-list">[\s\S]*?<output\s+className="media-model-empty">[\s\S]*?copy\.noModels/u,
    )
    expect(mediaCatalogSource).not.toContain('<p className="empty-card">{copy.noModels}</p>')
    expect(designSystemStyles).toContain(
      '.media-model-list > .media-model-empty {\n  min-height: 72px;\n  margin: 0;\n  padding: 16px;\n  background: transparent;',
    )
  })

  it('groups every model action at the right edge of its row', () => {
    expect(mediaCatalogSource).toContain('className="media-model-actions"')
    expect(mediaCatalogSource).toContain('publicApi.setManagedModelEnabled')
    expect(mediaCatalogSource).toContain('publicApi.setDefaultManagedModel')
    expect(mediaCatalogSource).toContain('publicApi.renameManagedModel')
    expect(mediaCatalogSource).toContain('publicApi.previewProviderModels')
    expect(mediaCatalogSource).toContain('publicApi.addSelectedProviderModels')
    expect(managementStyles).toMatch(
      /\.media-catalog-settings \.media-model-row \{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;/u,
    )
    expect(managementStyles).toMatch(
      /\.media-catalog-settings \.media-model-row:has\(\.media-model-checkbox\) \{[^}]*grid-template-columns:\s*18px minmax\(0, 1fr\) auto;/u,
    )
    expect(managementStyles).toContain(
      '.media-catalog-settings .media-model-actions {\n  justify-self: end;\n  display: flex;\n  align-items: center;',
    )
  })

  it('keeps sticky settings headings opaque above scrolling content', () => {
    expect(designSystemStyles).toContain(
      '.settings-content .settings-panel-heading {\n  z-index: 4;\n  background: var(--surface-1);\n  isolation: isolate;',
    )
  })

  it('does not target the message or generation composer', () => {
    expect(managementStyles).not.toMatch(/dream-composer|task-message-card|chat-composer|generate-view/u)
  })
})
