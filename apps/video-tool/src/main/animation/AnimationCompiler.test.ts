import { describe, expect, it } from 'vitest'
import { compileAnimation } from './AnimationCompiler'

describe('isolated animation TypeScript compiler', () => {
  it('compiles TypeScript without executing top-level project code in Main or the compiler worker', async () => {
    const result = await compileAnimation('throw new Error("never execute here"); function render(context: AnimationContext): void { const frame: number = context.frame; }')
    expect(result.ok).toBe(true); expect(result.compiler).toBe('TypeScript 5.8.3')
    expect(result.javascript).not.toContain(': AnimationContext')
    expect(result.sourceHash).toMatch(/^[a-f0-9]{64}$/u)
  })
  it.each(['import fs from "node:fs"; function render(c) {}', 'function render(c) { return import("https://example.com/a.js") }', 'function render(c) { require("electron") }', 'function render(c) { eval("1") }', 'export function render(c) {}', 'function render(c) {}; export default render'])('rejects dependency or dynamic code loading: %s', async (source) => {
    const result = await compileAnimation(source)
    expect(result.ok).toBe(false); expect(result.javascript).toBe(''); expect(result.diagnostics[0]?.line).toBeGreaterThan(0)
  })
  it('preserves syntax diagnostics and never substitutes a previous source revision', async () => {
    expect((await compileAnimation('function render(context) {')).ok).toBe(false)
    expect((await compileAnimation('function somethingElse() {}')).ok).toBe(false)
  })
})
