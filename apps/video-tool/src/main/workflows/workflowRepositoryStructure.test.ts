import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const directory = dirname(fileURLToPath(import.meta.url))
const read = (name: string): string => readFileSync(join(directory, name), 'utf8')

describe('workflow repository structure', () => {
  // Current AGENTS.md organizes modules by responsibility, not mechanical line budgets.
  it('keeps support utilities independent from the repository composition root', () => {
    expect(read('workflowRepositorySupport.ts')).not.toMatch(/from ['"]\.\/workflowRepository['"]/u)
  })
})
