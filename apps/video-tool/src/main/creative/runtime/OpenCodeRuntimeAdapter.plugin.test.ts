import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openCodePluginRootCandidates, resolvePinnedOpenCodePluginRoot, openCodeWorkingDirectory, openCodeTemporaryDirectory } from './OpenCodeRuntimeAdapter'

async function fixture() {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime/plugin-resolution'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'run-'))
  const install = async (directory: string, version: string) => {
    await mkdir(path.join(directory, 'dist'), { recursive: true })
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name: '@opencode-ai/plugin', version }))
    await writeFile(path.join(directory, 'dist', 'tool.js'), 'export const tool = value => value;')
  }
  return { root, install }
}

describe('fixed OpenCode helper resolution in Electron ASAR and development', () => {
  it('keeps every usable legacy cwd and only chooses a Main-supplied shorter cwd at the Windows process limit', () => {
    const base = path.resolve('../../tmp/creative-runtime/cwd-selection'), short = path.join(base, 'short'), profile = path.join(base, 'x'.repeat(264-base.length-1)), legacy = path.join(profile,'work')
    expect(legacy).toHaveLength(269)
    expect(openCodeWorkingDirectory(base,short,'win32')).toBe(path.join(base,'work'))
    expect(openCodeWorkingDirectory(profile,short,'win32')).toBe(short)
    expect(openCodeWorkingDirectory(profile,short,'linux')).toBe(legacy)
    expect(openCodeTemporaryDirectory(base,path.join(base,'work'),'win32')).toBe(path.join(base,'tmp'))
    expect(openCodeTemporaryDirectory(profile,short,'win32')).toBe(path.join(short,'tmp'))
    expect(openCodeTemporaryDirectory(profile,short,'linux')).toBe(path.join(profile,'tmp'))
    expect(()=>openCodeTemporaryDirectory(profile,legacy,'win32')).toThrow('opencode_work_directory_too_long')
    expect(()=>openCodeWorkingDirectory(profile,undefined,'win32')).toThrow('opencode_work_directory_too_long')
    expect(()=>openCodeWorkingDirectory(profile,legacy,'win32')).toThrow('opencode_work_directory_too_long')
    const limitProfile=path.join(base,'l'.repeat(253-base.length-1))
    expect(path.join(limitProfile,'work')).toHaveLength(258)
    expect(openCodeWorkingDirectory(limitProfile,short,'win32')).toBe(path.join(limitProfile,'work'))
  })
  it('maps only the exact app.asar path segment, preserving already-unpacked and development paths', () => {
    const roots = openCodePluginRootCandidates([
      path.join('C:', 'HoodMagic', 'resources', 'app.asar', 'node_modules'),
      path.join('C:', 'HoodMagic', 'resources', 'app.asar.unpacked', 'node_modules'),
      path.join('C:', 'repo', 'apps', 'video-tool', 'node_modules'),
      path.join('C:', 'app.asar.backup', 'node_modules'),
    ])
    expect(roots).toEqual([
      path.join('C:', 'HoodMagic', 'resources', 'app.asar.unpacked', 'node_modules', '@opencode-ai', 'plugin'),
      path.join('C:', 'repo', 'apps', 'video-tool', 'node_modules', '@opencode-ai', 'plugin'),
      path.join('C:', 'app.asar.backup', 'node_modules', '@opencode-ai', 'plugin'),
    ])
  })
  it('copies the verified physical unpacked package and never chooses an ASAR virtual package', async () => {
    const { root, install } = await fixture()
    const asarSearch = path.join(root, 'resources', 'app.asar', 'node_modules')
    const virtual = path.join(asarSearch, '@opencode-ai', 'plugin')
    const unpacked = path.join(root, 'resources', 'app.asar.unpacked', 'node_modules', '@opencode-ai', 'plugin')
    await install(virtual, '1.19.5'); await install(unpacked, '1.19.5')
    const resolved = await resolvePinnedOpenCodePluginRoot([asarSearch])
    expect(resolved).toBe(unpacked)
    const destination = path.join(root, 'profile', 'config', 'opencode', 'node_modules', '@opencode-ai', 'plugin')
    await cp(resolved, destination, { recursive: true, dereference: true })
    expect(JSON.parse(await readFile(path.join(destination, 'package.json'), 'utf8')).version).toBe('1.19.5')
    expect(await readFile(path.join(destination, 'dist', 'tool.js'), 'utf8')).toContain('export const tool')
  })
  it('requires the fixed package version, falls back to a valid development path, and refuses a virtual-only install', async () => {
    const { root, install } = await fixture()
    const asarSearch = path.join(root, 'resources', 'app.asar', 'node_modules'), devSearch = path.join(root, 'dev', 'node_modules')
    await install(path.join(asarSearch, '@opencode-ai', 'plugin'), '1.19.5')
    await expect(resolvePinnedOpenCodePluginRoot([asarSearch])).rejects.toThrow('pinned_opencode_plugin_package_missing')
    await install(path.join(root, 'resources', 'app.asar.unpacked', 'node_modules', '@opencode-ai', 'plugin'), '1.20.0')
    await expect(resolvePinnedOpenCodePluginRoot([asarSearch])).rejects.toThrow('pinned_opencode_plugin_package_missing')
    const devRoot = path.join(devSearch, '@opencode-ai', 'plugin'); await install(devRoot, '1.19.5')
    expect(await resolvePinnedOpenCodePluginRoot([asarSearch, devSearch])).toBe(devRoot)
  })
})
