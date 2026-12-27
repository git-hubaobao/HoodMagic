import { describe, expect, it } from 'vitest'
import { compileAnimation } from './AnimationCompiler'

describe('isolated animation TypeScript compiler', () => {
  it('transpiles isolated Remotion components, resolves only bundled imports and requires an entry point',async()=>{
    const scene='function Scene(){const frame:number=useCurrentFrame();return <AbsoluteFill>{frame}</AbsoluteFill>}'
    const compile=(text:string)=>compileAnimation('// @remotion\n'+text)
    expect((await compile(scene)).javascript).toContain('React.createElement')
    for(const text of [
      'import React, {useMemo as memo} from "react"; import {AbsoluteFill,useCurrentFrame as frame} from "remotion"; export const Card: React.FC = () => <AbsoluteFill>{frame()}</AbsoluteFill>',
      'export default '+scene.replace('Scene','Duck'),
      'const Scene = () => <div/>; export default Scene',
    ]){
      const result=await compile(text)
      expect(result.ok).toBe(true)
      expect(result.javascript).not.toMatch(/require\(|^import |^export /m)
      expect(result.javascript).toContain('React.createElement')
    }
    for(const text of [scene+scene,'import {unknown} from "remotion";'+scene,'import "./local";'+scene,'import fs from "node:fs";'+scene,'export * from "react";'+scene,scene.replace('Scene','render'),'function Scene(){return import("fs")}']){
      expect(await compile(text)).toMatchObject({ok:false,javascript:''})
    }
  },12000)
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
