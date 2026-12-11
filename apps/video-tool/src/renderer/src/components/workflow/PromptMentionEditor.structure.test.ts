import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readComponent = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')

const lineCount = (source: string): number => source.split(/\r?\n/u).length

const productionModules = [
  'PromptMentionEditor.tsx',
  'promptMentionEditorContracts.ts',
  'promptMentionEditorDom.ts',
  'promptMentionEditorModel.ts',
  'usePromptMentionEditorController.ts',
  'usePromptMentionEditorEditing.ts',
  'usePromptMentionEditorEvents.ts',
  'usePromptMentionEditorState.ts',
] as const

describe('PromptMentionEditor structure', () => {
  it('keeps every production module inside its architecture budget', () => {
    for (const name of productionModules) {
      const allowance = name.startsWith('use') ? 200 : 300
      expect(lineCount(readComponent(name)), name).toBeLessThanOrEqual(allowance)
    }
  })

  it('keeps the public entry focused on presentation and compatible exports', () => {
    const source = readComponent('PromptMentionEditor.tsx')
    expect(source).toContain('export const PromptMentionEditor')
    expect(source).toContain("from './promptMentionEditorContracts'")
    expect(source).toContain("from './promptMentionEditorModel'")
    expect(source).toContain('usePromptMentionEditorController(props)')
    expect(source).not.toContain('findPromptMentionQuery(')
    expect(source).not.toContain('insertPromptMention(')
    expect(source).not.toContain('window.getSelection(')
    expect(source).not.toContain('biome-ignore-all')
  })

  it('reports mention-query recovery failures without logging prompt content', () => {
    const source = readComponent('usePromptMentionEditorState.ts')
    expect(source).not.toContain('catch {')
    expect(source).toContain('[prompt-mention-editor] mention query recovery failed')
    expect(source).toContain("error instanceof Error ? error.name : 'UnknownError'")
  })

  it('isolates DOM selection, model rules, and editing events', () => {
    expect(readComponent('promptMentionEditorDom.ts')).toContain('window.getSelection()')
    expect(readComponent('promptMentionEditorModel.ts')).toContain('parseWorkflowPromptMentions')
    expect(readComponent('usePromptMentionEditorEvents.ts')).toContain('handleCompositionEnd')
    expect(readComponent('usePromptMentionEditorEvents.ts')).toContain('getPromptMarkerDeletionRange')
  })
})
