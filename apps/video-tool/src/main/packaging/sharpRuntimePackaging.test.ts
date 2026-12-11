import { readFileSync } from 'node:fs'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(import.meta.url)

describe('Windows sharp packaging', () => {
  it('declares the Windows x64 sharp runtime as a direct production dependency', () => {
    const packageJson = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }

    expect(packageJson.dependencies['@img/sharp-win32-x64']).toBe(packageJson.dependencies.sharp)
  })

  it('unpacks the Windows x64 sharp native runtime from app.asar', () => {
    const builderConfig = readFileSync(join(appRoot, 'electron-builder.yml'), 'utf8')

    const unpackSection = builderConfig.split('asarUnpack:')[1]?.split(/\r?\n[^\s]/u)[0]
    expect(unpackSection).toMatch(/-\s*node_modules\/@img\/sharp-win32-x64\/\*\*\/\*/)
  })

  it('verifies the native runtime files in a packaged resources directory', () => {
    const resourcesDir = mkdtempSync(join(tmpdir(), 'hoodmagic-sharp-runtime-'))
    const runtimeDir = join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@img', 'sharp-win32-x64', 'lib')
    mkdirSync(runtimeDir, { recursive: true })
    writeFileSync(join(runtimeDir, 'sharp-win32-x64-0.35.3.node'), '')
    writeFileSync(join(runtimeDir, 'libvips-42.dll'), '')
    writeFileSync(join(runtimeDir, 'libvips-cpp-8.18.3.dll'), '')

    const { verifySharpRuntime } = require(join(appRoot, 'scripts', 'verify-sharp-runtime.cjs')) as {
      verifySharpRuntime: (resourcesDirectory: string) => string[]
    }

    expect(verifySharpRuntime(resourcesDir)).toEqual([
      'sharp-win32-x64-0.35.3.node',
      'libvips-42.dll',
      'libvips-cpp-8.18.3.dll',
    ])
  })

  it('rejects a packaged runtime without libvips-42.dll', () => {
    const resourcesDir = mkdtempSync(join(tmpdir(), 'hoodmagic-sharp-runtime-'))
    const runtimeDir = join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@img', 'sharp-win32-x64', 'lib')
    mkdirSync(runtimeDir, { recursive: true })
    writeFileSync(join(runtimeDir, 'sharp-win32-x64-0.35.3.node'), '')
    writeFileSync(join(runtimeDir, 'libvips-cpp-8.18.3.dll'), '')

    const { verifySharpRuntime } = require(join(appRoot, 'scripts', 'verify-sharp-runtime.cjs')) as {
      verifySharpRuntime: (resourcesDirectory: string) => string[]
    }

    expect(() => verifySharpRuntime(resourcesDir)).toThrow(/runtime is incomplete/)
  })
})
