import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { filterPromptTemplates } from '@hoodmagic/storage/prompt-templates'
import { projectProviderOrder } from '@hoodmagic/storage/provider-order'

import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { VideoToolData } from '@hoodmagic/storage/schema'
import { summarizeUsage } from '@hoodmagic/storage/usage'
import { createVideoFolder } from '@hoodmagic/storage/workspace'
import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const packageRoot = dirname(sourceRoot)

const productionTypeScriptFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = join(directory, entry.name)
    if (entry.isDirectory()) {
      return productionTypeScriptFiles(target)
    }
    return entry.isFile() && /\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name) ? [target] : []
  })

describe('storage public boundary', () => {
  it('keeps the package root as a side-effect-free stable barrel', () => {
    const rootSource = readFileSync(join(sourceRoot, 'index.ts'), 'utf8')
    expect(rootSource).toContain("export * from './repository'")
    expect(rootSource).toContain('migrateProviderConfigurationV4ToV5')
    expect(rootSource).toContain('toRuntimeCatalogSafeProjection')
    expect(rootSource).toContain('createDefaultProviderConfigurationV5')
    const rootExecutableStatements = rootSource
      .split(/\r?\n/u)
      .filter((line) => line.trim().length > 0)
      .filter((line) => !/^\s*(?:export|type\s)/u.test(line))
      .filter((line) => !/^\s*[A-Za-z_][A-Za-z0-9_]*,?\s*$/u.test(line))
      .filter((line) => !/^\s*\}\s*from\s/u.test(line))
    expect(rootExecutableStatements).toEqual([])

    const repositorySource = readFileSync(join(sourceRoot, 'repository', 'index.ts'), 'utf8')
    const executableStatements = repositorySource
      .split(/\r?\n/u)
      .filter((line) => line.trim().length > 0)
      .filter((line) => !/^\s*(?:export|type\s)/u.test(line))
      .filter((line) => !/^\s*[A-Za-z_][A-Za-z0-9_]*,?\s*$/u.test(line))
      .filter((line) => !/^\s*\}\s*from\s/u.test(line))

    expect(executableStatements).toEqual([])
  })

  it('prevents package leaves from importing their own root barrel', () => {
    const violations = productionTypeScriptFiles(sourceRoot).flatMap((file) => {
      if (file === join(sourceRoot, 'index.ts')) {
        return []
      }
      const source = readFileSync(file, 'utf8')
      return /(?:from\s+|import\s*\()['"](?:\.\.\/)*index(?:\.ts)?['"]/u.test(source)
        ? [relative(packageRoot, file).replaceAll('\\', '/')]
        : []
    })

    expect(violations).toEqual([])
  })

  it('publishes only reviewed stable subpaths and resolves each boundary', () => {
    const packageJson = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      exports: Record<string, string>
    }

    expect(packageJson.exports).toEqual({
      '.': './src/index.ts',
      './repository': './src/repository/index.ts',
      './schema': './src/schema/index.ts',
      './usage': './src/usage.ts',
      './workspace': './src/workspace.ts',
      './prompt-templates': './src/promptTemplates.ts',
      './provider-order': './src/providerOrderPreferences.ts',
    })

    const data: VideoToolData = createDefaultVideoToolData()
    expect(createVideoFolder(data, 'Examples').data.folders).toHaveLength(1)
    expect(summarizeUsage([]).totalTasks).toBe(0)
    expect(filterPromptTemplates([], [], {})).toEqual([])
    expect(projectProviderOrder(undefined, ['official-example'], [
      { id: 'official-connection', providerDefinitionId: 'official-example', connectionKind: 'official' },
      { id: 'custom-connection', providerDefinitionId: 'openai-compatible', connectionKind: 'custom' },
    ])).toEqual({
      version: 1,
      officialDefinitionIds: ['official-example'],
      officialInstallationIds: { 'official-example': ['official-connection'] },
      customInstallationIds: ['custom-connection'],
    })
  })
})
