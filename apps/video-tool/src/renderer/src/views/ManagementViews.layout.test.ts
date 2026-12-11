import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readRendererFile = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

const styles = readRendererFile('styles.css')
const polish = readRendererFile('polish.css')
const management = readRendererFile('management.css')
const designSystem = readRendererFile('app-design-system.css')
const app = ['App.tsx', 'app/AppWorkspace.tsx', 'app/AppOverlays.tsx'].map((path) => readRendererFile(path)).join('\n')
const assets = readFileSync(new URL('./AssetLibraryView.tsx', import.meta.url), 'utf8')
const libraryView = readRendererFile('features/library/WorkbenchLibraryView.tsx')
const libraryStyles = readRendererFile('features/library/library.css')
const templates = [
  './PromptTemplateLibraryView.tsx',
  './PromptTemplateLibraryContent.tsx',
  './PromptTemplateCategorySidebar.tsx',
  './PromptTemplateList.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const workbenchTemplates = readRendererFile('features/templates/WorkbenchTemplatesView.tsx')
const workbenchTemplatePreview = readRendererFile('features/templates/TemplatePreviewDialog.tsx')
const workbenchTemplateController = readRendererFile('features/templates/TemplateQueryController.ts')
const workbenchTemplateProtocol = readFileSync(
  new URL('../../../shared/workbench/templates.ts', import.meta.url),
  'utf8',
)
const workbenchTemplateStyles = readRendererFile('features/templates/templates.css')
const history = readFileSync(new URL('./TaskHistoryView.tsx', import.meta.url), 'utf8')

describe('management view minimal layout contract', () => {
  it('keeps the legacy management rails and a bounded dedicated library layout without nested parent cards', () => {
    expect(styles).toContain('grid-template-columns: minmax(220px, 3fr) minmax(0, 9fr)')
    expect(polish).not.toMatch(/border-block-start:\s*1px solid/u)
    expect(assets).toContain('<WorkbenchLibraryView')
    expect(libraryView).toContain('className="library-layout"')
    expect(libraryStyles).toMatch(
      /\.library-layout\s*\{[^}]*grid-template-columns:190px minmax\(0,1fr\);[^}]*min-height:0;[^}]*min-width:0;/u,
    )
    expect(libraryStyles).toContain('container-type:inline-size')
    expect(templates).toContain('className="prompt-template-library-layout"')
    expect(polish).toMatch(
      /\.compact-group-sidebar,\s*\.compact-asset-main\s*\{[^}]*border-radius:\s*0;[^}]*background:\s*transparent;/u,
    )
    expect(styles).toMatch(
      /\.prompt-template-library-categories,\s*\.prompt-template-library-main\s*\{[^}]*padding:\s*0;[^}]*border:\s*0;[^}]*border-radius:\s*0;[^}]*background:\s*transparent;/u,
    )
  })

  it('keeps task history as a compact four-column semantic table with floating row actions', () => {
    expect(history).toContain('className="page-panel task-history-page"')
    expect(history).toContain('<table')
    expect(history).toContain('<th scope="col">')
    expect(history).toContain('<tr')
    expect(history).toContain('<td')
    expect(polish).toContain(
      'grid-template-columns: 86px minmax(160px, 1fr) minmax(160px, 0.85fr) minmax(220px, 1.2fr)',
    )
    expect(history).toContain('className="row-actions task-row-actions"')
    expect(history).not.toContain('<th scope="col">{t.actions}</th>')
    expect(polish).toMatch(
      /\.task-table-row\s*\{[^}]*min-height:\s*68px;[^}]*border:\s*0;[^}]*background:\s*transparent;/u,
    )
  })

  it('keeps task history status stacks aligned and all variable text clipped inside its cell', () => {
    expect(designSystem).toMatch(
      /\.task-history-page \.task-status-cell\s*\{[^}]*display:\s*grid;[^}]*justify-items:\s*start;[^}]*gap:\s*4px;/u,
    )
    expect(designSystem).toMatch(
      /\.task-history-page \.task-status-cell \.status-badge\s*\{[^}]*display:\s*inline-flex;[^}]*width:\s*auto;[^}]*min-width:\s*64px;/u,
    )
    expect(designSystem).toMatch(
      /\.task-history-page :where\(\.task-model-cell, \.task-time-cell, \.result-cell\) > \*\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/u,
    )
    expect(designSystem).toMatch(
      /\.task-history-page \.task-table-row > \.task-row-actions\s*\{[^}]*position:\s*absolute;[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/u,
    )
  })

  it('keeps page scrolling in view-stage while the library dialog owns its scroll', () => {
    expect(styles).toMatch(/\.prompt-template-library--page\s*\{[^}]*min-height:\s*100%;[^}]*align-content:\s*start;/u)
    expect(styles).not.toMatch(/\.prompt-template-library--page\s*\{[^}]*(?<!-)height:\s*100%;/u)
    expect(styles).not.toMatch(/\.prompt-template-library--page\s*\{[^}]*overflow:\s*auto;/u)
    expect(styles).toMatch(/\.prompt-template-library-dialog-scroll\s*\{[^}]*height:\s*100%;[^}]*overflow-y:\s*auto;/u)
  })

  it('wires literal prompt and immutable Canvas previews to Main while retaining responsive category compatibility', () => {
    const templateLibraryCalls = app.match(/<WorkbenchTemplatesView[\s\S]*?\/>/gu) ?? []

    expect(templateLibraryCalls).toHaveLength(2)
    expect(templateLibraryCalls.every((call) => call.includes('api={api}'))).toBe(true)
    expect(app).not.toContain('<PromptTemplateLibraryView')
    expect(
      templateLibraryCalls.some(
        (call) => call.includes('mode="picker"') && call.includes('target={promptTemplateRequest.target}'),
      ),
    ).toBe(true)
    expect(workbenchTemplates).toContain('<TemplatePreviewDialog')
    expect(workbenchTemplates).toContain('state={detailState}')
    expect(workbenchTemplatePreview).toMatch(/<ModalSurface\s+open\s+portal/u)
    expect(workbenchTemplatePreview).toContain('surfaceClassName="template-preview-dialog"')
    expect(workbenchTemplatePreview).toContain('<pre className="template-prompt-preview">{detail.prompt}</pre>')
    expect(workbenchTemplatePreview).toContain('value={detail.canvas.version}')
    expect(workbenchTemplatePreview).toContain('detail.versions.map(')
    expect(workbenchTemplatePreview).toContain('detail.canvas.requiredSlots.map(')
    expect(workbenchTemplatePreview).toContain('detail.canvas.includesExamples')
    expect(workbenchTemplatePreview).toContain("detail.template.kind === 'prompt'")
    expect(workbenchTemplatePreview).toContain("onApply(detail, 'insert')")
    expect(workbenchTemplatePreview).toContain("onApply(detail, 'replace')")
    expect(workbenchTemplatePreview).toContain('onInstance(detail)')
    expect(workbenchTemplates).toContain('details.open(chosen.id, version)')
    expect(workbenchTemplates).toContain('version: detail.canvas.version')
    expect(workbenchTemplates).toContain('target.apply(detail.prompt, how)')
    expect(workbenchTemplateController).toContain('this.api.getWorkbenchTemplate(id, version)')
    expect(workbenchTemplateProtocol).toContain("export type WorkbenchTemplateKind = 'prompt' | 'canvas'")
    expect(workbenchTemplateProtocol).toContain('export type WorkbenchTemplateDetail = Readonly<')
    expect(workbenchTemplateProtocol).toContain('runtimeBindingHints: readonly PortableRuntimeBindingHint[]')
    expect(workbenchTemplates).toContain('<TemplateFolderSidebar')
    expect(workbenchTemplates).not.toContain('dangerouslySetInnerHTML')
    expect(workbenchTemplatePreview).not.toContain('dangerouslySetInnerHTML')
    expect(workbenchTemplateStyles).toMatch(
      /\.template-prompt-preview\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;/u,
    )
    // The independent dialog now owns scrolling and viewport bounds, not a nested pre.
    expect(workbenchTemplateStyles).toMatch(
      /\.templates-detail\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto;[^}]*overflow-x:\s*hidden;/u,
    )
    expect(workbenchTemplateStyles).toMatch(
      /\.template-preview-dialog\s*\{[^}]*display:\s*flex;[^}]*max-height:\s*calc\(100dvh - 40px\);[^}]*overflow:\s*hidden;/u,
    )
    expect(workbenchTemplates).not.toContain('className="templates-detail"')
    expect(workbenchTemplateStyles).toMatch(
      /\.template-list\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(240px,\s*100%\),\s*1fr\)\);/u,
    )
    expect(workbenchTemplateStyles).toMatch(
      /@container template-main \(max-width:\s*600px\)\s*\{\s*\.template-list\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/u,
    )
    expect(workbenchTemplateStyles).toMatch(
      /@container \(max-width:\s*720px\)\s*\{\s*\.templates-body\s*\{[^}]*grid-template-columns:\s*120px minmax\(0,\s*1fr\);/u,
    )
    expect(workbenchTemplateStyles).toMatch(
      /\.template-folder-row\s*>\s*button\s*>\s*span\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/u,
    )
    expect(styles).toMatch(/\.prompt-template-preview(?:,|\s*\{)/u)
    expect(templates).toContain('className="prompt-template-library-category-button"')
    expect(styles).toMatch(/\.prompt-template-library \.prompt-template-library-category-button\s*\{/u)
    expect(styles).toMatch(
      /\.prompt-template-library \.prompt-template-library-category-button\[aria-pressed="true"\]\s*\{/u,
    )
    expect(styles).toMatch(
      /\.prompt-template-library \.prompt-template-library-category-button:focus-visible\s*\{[^}]*outline:/u,
    )
    expect(styles).toMatch(
      /@media \(max-width: 720px\)\s*\{[\s\S]*?\.prompt-template-row-preview\s*\{[^}]*grid-column:\s*1;/u,
    )
  })

  it('clips long category names on the real category button selector', () => {
    expect(styles).toMatch(
      /\.prompt-template-library \.prompt-template-library-category-button\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/u,
    )
    expect(styles).not.toMatch(/\.prompt-template-library-categories li span\s*\{[^}]*text-overflow:\s*ellipsis;/u)
  })

  it('uses a fixed category rail, top-aligned content, row list, and reachable modal actions', () => {
    expect(styles).toMatch(
      /\.prompt-template-library-layout\s*\{[^}]*grid-template-columns:\s*240px minmax\(0, 1fr\);[^}]*align-items:\s*start;/u,
    )
    expect(styles).toMatch(
      /@media \(max-width: 1180px\)\s*\{\s*\.prompt-template-library-layout[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/u,
    )
    expect(styles).toMatch(
      /\.prompt-template-library-categories ul\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit, minmax\(220px, 1fr\)\);/u,
    )
    expect(styles).toMatch(
      /\.prompt-template-library-category-row-actions button\s*\{[^}]*min-inline-size:\s*max-content;[^}]*white-space:\s*nowrap;[^}]*word-break:\s*keep-all;/u,
    )
    expect(styles).toMatch(
      /\.prompt-template-row-prompt\s*\{[^}]*display:\s*-webkit-box;[^}]*overflow:\s*hidden;[^}]*-webkit-box-orient:\s*vertical;[^}]*-webkit-line-clamp:\s*2;/u,
    )
    expect(styles).toMatch(
      /@media \(max-width: 1180px\)\s*\{\s*\.prompt-template-library-layout[\s\S]*?\.prompt-template-row-actions[^}]*grid-column:\s*2;/u,
    )
    expect(styles).toContain('.prompt-template-list')
    expect(styles).toContain('.prompt-template-row')
    expect(styles).not.toContain('.prompt-template-library-grid')
    expect(styles).not.toContain('.prompt-template-card')
    expect(styles).toMatch(
      /\.prompt-template-editor-dialog\s*\{[^}]*grid-template-rows:\s*minmax\(0, 1fr\);[^}]*overflow:\s*hidden;/u,
    )
    expect(styles).toMatch(/\.prompt-template-editor-body\s*\{[^}]*overflow-y:\s*auto;/u)
  })

  it('renders management cards and filters with tonal fills instead of perimeter outlines', () => {
    expect(designSystem).toMatch(
      /:where\(\s*\.compact-asset-card,[^}]+\)\s*\{[^}]*border:\s*0;[^}]*background:\s*var\(--surface-1\);/u,
    )
    expect(designSystem).toMatch(/\.task-history-page \.task-table-row\s*\{[^}]*border:\s*0;[^}]*background:/u)
  })

  it('uses one borderless settings and prompt-template dialog language', () => {
    expect(designSystem).toMatch(
      /:where\(\s*\.settings-modal,\s*\.asset-upload-modal,\s*\.prompt-template-library-dialog,\s*\.prompt-template-editor-dialog,\s*\.prompt-template-apply-dialog\s*\)\s*\{[^}]*border:\s*0;[^}]*box-shadow:\s*var\(--shadow-modal\);/u,
    )
    expect(designSystem).toMatch(/\.settings-nav button\s*\{[^}]*border:\s*0;[^}]*border-radius:\s*var\(--radius-md\);/u)
    expect(designSystem).toMatch(
      /:where\(\s*\.media-defaults-card,[^}]+\)\s*\{[^}]*border:\s*0;[^}]*background:\s*var\(--surface-control\);/u,
    )
    expect(designSystem).toMatch(
      /:where\(\.prompt-template-library, \.prompt-template-editor\) :where\(input, textarea\)\s*\{[^}]*border:\s*0;[^}]*background:\s*var\(--surface-control\);/u,
    )
  })
})
