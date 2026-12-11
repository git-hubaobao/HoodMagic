import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const readModule = (name: string): string => readFileSync(join(sourceRoot, name), 'utf8')

describe('App composition structure', () => {
  it('keeps App.tsx as the stable composition and compatibility facade', () => {
    const facade = readModule('../App.tsx')
    expect(facade).toContain('useAppRuntimeState()')
    expect(facade).toContain('useAppActions(runtime)')
    expect(facade).toContain('<AppView actions={actions} runtime={runtime} />')
    expect(facade).not.toContain('useState(')
    expect(facade).not.toContain('ipcRenderer')
  })
})
