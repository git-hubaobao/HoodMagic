import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const productionFiles = [
  'PromptTemplateLibraryView.tsx',
  'PromptTemplateLibraryContent.tsx',
  'PromptTemplateLibraryModals.tsx',
  'PromptTemplateCategorySidebar.tsx',
  'PromptTemplateList.tsx',
  'promptTemplateLibraryActions.ts',
  'promptTemplateLibraryControllerContracts.ts',
  'promptTemplateLibraryOperations.ts',
  'usePromptTemplateLibraryController.ts',
] as const

const read = (name: (typeof productionFiles)[number]): string =>
  readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')

describe('PromptTemplateLibraryView structure', () => {
  it('keeps every production boundary within the renderer line budget', () => {
    for (const name of productionFiles) {
      expect(read(name).split(/\r?\n/u).length, name).toBeLessThanOrEqual(300)
    }
  })

  it('keeps the public view as a compatibility facade over controller and presentation boundaries', () => {
    const facade = read('PromptTemplateLibraryView.tsx')
    expect(facade).toContain("from './usePromptTemplateLibraryController'")
    expect(facade).toContain("from './PromptTemplateLibraryContent'")
    expect(facade).toContain("from './PromptTemplateLibraryModals'")
    expect(facade).toContain("from './promptTemplateLibraryOperations'")
    expect(facade).not.toContain('useState(')
    expect(facade).not.toContain('filterPromptTemplates')
  })

  it('keeps bridge mutations in the controller instead of presentation modules', () => {
    const presentation = [
      read('PromptTemplateLibraryContent.tsx'),
      read('PromptTemplateLibraryModals.tsx'),
      read('PromptTemplateCategorySidebar.tsx'),
      read('PromptTemplateList.tsx'),
    ].join('\n')
    const actions = read('promptTemplateLibraryActions.ts')
    expect(actions).toContain('api.importPromptTemplateFile()')
    expect(actions).toContain('api.exportPromptTemplatePack({')
    expect(presentation).not.toContain('importPromptTemplateFile()')
    expect(presentation).not.toContain('exportPromptTemplatePack({')
  })
})
