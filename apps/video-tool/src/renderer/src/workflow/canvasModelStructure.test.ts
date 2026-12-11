import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readWorkflowModule = (name: string): string =>
  readFileSync(new URL(`./${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('canvas model module structure', () => {
  it('keeps the stable canvas model entrypoint as a category facade', () => {
    expect(readWorkflowModule('canvasModel.ts').trim().split('\n')).toEqual([
      "export * from './canvasModelFactories'",
      "export * from './canvasModelMigrations'",
      "export * from './canvasModelOperations'",
      "export * from './canvasModelViewHelpers'",
    ])
  })

  it.each([
    'canvasModel.ts',
    'canvasModelBranchOperations.ts',
    'canvasModelFactories.ts',
    'canvasModelMigrations.ts',
    'canvasModelOperations.ts',
    'canvasModelViewHelpers.ts',
  ])('keeps %s within the production TypeScript file budget', (name) => {
    expect(readWorkflowModule(name).split('\n').length).toBeLessThanOrEqual(500)
  })

  it('keeps factory dependencies one-way from domain operations', () => {
    expect(readWorkflowModule('canvasModelOperations.ts')).toContain("from './canvasModelFactories'")
    expect(readWorkflowModule('canvasModelFactories.ts')).not.toContain("from './canvasModelOperations'")
  })
})
