import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const directory = dirname(fileURLToPath(import.meta.url))
const modules = [
  'workflowRunPersistence.ts',
  'workflowRunValidationError.ts',
  'workflowRunValueReaders.ts',
  'workflowRunVideoRequest.ts',
] as const

const read = (name: (typeof modules)[number]): string => readFileSync(join(directory, name), 'utf8')

describe('workflow run persistence structure', () => {
  it('keeps every production module within the strict line budget', () => {
    const violations = modules.flatMap((name) => {
      const lines = read(name).trimEnd().split(/\r?\n/u).length
      return lines > 500 ? [{ name, lines }] : []
    })
    expect(violations).toEqual([])
  })

  it('keeps validation leaves independent from the persistence facade', () => {
    for (const name of modules.slice(1)) {
      expect(read(name)).not.toMatch(/from ['"]\.\/workflowRunPersistence['"]/u)
    }
  })
})
