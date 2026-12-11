import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const workspaceRoot = resolve(appRoot, '../..')

describe('main process ESM packaging', () => {
  it('resolves application files without the CommonJS-only __dirname global', () => {
    const mainSource = readFileSync(resolve(appRoot, 'src/main/index.ts'), 'utf8')

    expect(mainSource).not.toMatch(/\b__dirname\b/)
    expect(mainSource).toContain('fileURLToPath(import.meta.url)')
  })

  it('uses one HoodMagic identity across source and packaging', () => {
    const windowCompositionSource = readFileSync(resolve(appRoot, 'src/main/security/ElectronMainWindow.ts'), 'utf8')
    const rootPackage = JSON.parse(readFileSync(resolve(workspaceRoot, 'package.json'), 'utf8')) as {
      name: string
      scripts: Record<string, string>
    }
    const appPackage = JSON.parse(readFileSync(resolve(appRoot, 'package.json'), 'utf8')) as {
      productName: string
    }
    const builderConfig = readFileSync(resolve(appRoot, 'electron-builder.yml'), 'utf8')

    expect(windowCompositionSource).toContain("const WINDOW_TITLE = 'HoodMagic'")
    expect(rootPackage.name).toBe('hoodmagic')
    expect(rootPackage.scripts).toEqual(
      expect.objectContaining({
        build: expect.any(String),
        dev: expect.any(String),
        package: expect.any(String),
        test: expect.any(String),
        typecheck: expect.any(String),
      }),
    )
    expect(appPackage.productName).toBe('HoodMagic')
    expect(builderConfig).toMatch(/^productName: HoodMagic$/m)
    expect(builderConfig).toContain(
      ['artifactName: HoodMagic-', '$', '{version}-', '$', '{arch}.', '$', '{ext}'].join(''),
    )
  })

  it('packages the sandbox preload as CommonJS with an explicit .cjs entrypoint', () => {
    const viteConfigSource = readFileSync(resolve(appRoot, 'electron.vite.config.ts'), 'utf8')
    const windowCompositionSource = readFileSync(resolve(appRoot, 'src/main/security/ElectronMainWindow.ts'), 'utf8')

    expect(viteConfigSource).toContain("entryFileNames: '[name].cjs'")
    expect(viteConfigSource).toContain("format: 'cjs'")
    expect(windowCompositionSource).toContain("'../preload/index.cjs'")
    expect(windowCompositionSource).toContain('sandbox: true')
  })

  it('preserves the side-effectful Electron main entry during production bundling', () => {
    const mainSource = readFileSync(resolve(appRoot, 'src/main/index.ts'), 'utf8')
    const appPackage = JSON.parse(readFileSync(resolve(appRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }

    const viteConfigSource = readFileSync(resolve(appRoot, 'electron.vite.config.ts'), 'utf8')

    expect(mainSource).toContain('startHoodMagicMainProcess(dirname(fileURLToPath(import.meta.url)))')
    expect(viteConfigSource).toContain('treeshake: false')
    expect(appPackage.scripts.build).toContain('node scripts/verify-main-entry.cjs')
  })
})
