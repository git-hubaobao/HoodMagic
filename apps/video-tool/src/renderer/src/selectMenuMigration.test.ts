import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sources = [
  './views/PromptTemplateCategorySidebar.tsx',
  './components/templates/PromptTemplateEditor.tsx',
  './components/settings/ProviderInstallationEditor.tsx',
].map((path) => [path, readFileSync(new URL(path, import.meta.url), 'utf8')] as const)

describe('renderer SelectMenu migration', () => {
  for (const [path, source] of sources) {
    it(`${path} uses the shared selector`, () => {
      expect(source).not.toContain('<select')
      expect(source).not.toContain('<option')
      expect(source).toContain('SelectMenu')
    })
  }
})
