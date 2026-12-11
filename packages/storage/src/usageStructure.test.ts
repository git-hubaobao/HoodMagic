import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'usage.ts',
  'usageTypes.ts',
  'videoTokenUsage.ts',
  'usageRecords.ts',
  'usageTaskProjection.ts',
  'usageQueries.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

describe('usage module structure', () => {
  it('keeps every production module within the strict architecture line budget', () => {
    const lineCounts = Object.fromEntries(
      productionModules.map((name) => [name, readModule(name).trimEnd().split(/\r?\n/u).length]),
    )

    expect(Object.values(lineCounts).every((lines) => lines <= 500)).toBe(true)
  })

  it('keeps the public usage entry as a compatibility facade', () => {
    const facade = readModule('usage.ts')
    const executableStatements = facade
      .split(/\r?\n/u)
      .filter((line) => line.trim().length > 0)
      .filter((line) => !/^\s*export(?:\s+type)?\s/u.test(line))
      .filter((line) => !/^\s*[A-Za-z][A-Za-z0-9]*,?\s*$/u.test(line))
      .filter((line) => !/^\s*[}]\s+from\s/u.test(line))

    expect(executableStatements).toEqual([])
  })

  it('keeps usage leaf modules off the package root and public usage barrels', () => {
    const leafModules = productionModules.filter((name) => name !== 'usage.ts')
    const violations = leafModules.filter((name) =>
      /from\s+['"](?:@hoodmagic\/storage(?:['"]|\/usage['"])|\.\/usage['"])/u.test(readModule(name)),
    )

    expect(violations).toEqual([])
  })
})
