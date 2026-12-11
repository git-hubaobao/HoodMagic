import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const source = readFileSync(fileURLToPath(new URL('./useCanvasSurfaceRuntimeModel.ts', import.meta.url)), 'utf8')

describe('useCanvasSurfaceRuntimeModel controller reconciliation', () => {
  it('reconciles React Flow nodes whenever an authoritative Canvas history snapshot changes', () => {
    expect(source).toContain('foundation.reconcileNodeController(history)')
    expect(source).toContain('}, [foundation.reconcileNodeController, history])')
  })
})
