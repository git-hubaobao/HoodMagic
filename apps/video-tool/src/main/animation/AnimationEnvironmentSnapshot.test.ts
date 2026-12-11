import { describe, expect, it } from 'vitest'
import { freezeAnimationEnvironment, type AnimationEnvironmentFacts } from './AnimationEnvironmentSnapshot'

export const animationEnvironmentFixture: AnimationEnvironmentFacts = { version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: '41.2.1', chromium: '146.fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'ffmpeg version fixture', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }, { family: 'Microsoft YaHei', fileName: 'msyh.ttc', source: 'Windows system font', sha256: 'c'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] }
describe('immutable animation environment fingerprint', () => {
  it('is stable across restart/capture time and changes for actual font, binary or renderer changes', () => {
    const first = freezeAnimationEnvironment(animationEnvironmentFixture, '2026-11-07T00:00:00Z'), second = freezeAnimationEnvironment(animationEnvironmentFixture, '2026-11-08T00:00:00Z')
    expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/u); expect(second.fingerprint).toBe(first.fingerprint); expect(second.capturedAt).not.toBe(first.capturedAt)
    for (const changed of [
      { ...animationEnvironmentFixture, fonts: [{ ...animationEnvironmentFixture.fonts[0]!, sha256: 'd'.repeat(64) }] },
      { ...animationEnvironmentFixture, encoder: { ...animationEnvironmentFixture.encoder, sha256: 'd'.repeat(64) } },
      { ...animationEnvironmentFixture, renderer: { ...animationEnvironmentFixture.renderer, chromium: 'changed' } },
      { ...animationEnvironmentFixture, compiler: { ...animationEnvironmentFixture.compiler, version: 'changed' } },
    ]) expect(freezeAnimationEnvironment(changed).fingerprint).not.toBe(first.fingerprint)
  })
  it('contains safe versions and font/binary hashes without machine paths or raw bytes', () => {
    const serialized = JSON.stringify(freezeAnimationEnvironment(animationEnvironmentFixture))
    expect(serialized).not.toMatch(/[a-z]:[\\/]|file:\/\/|executablePath|fontPath|fontBytes/iu)
    expect(serialized).toContain('Windows system font'); expect(serialized).toContain('arial.ttf'); expect(serialized).toContain('msyh.ttc'); expect(serialized).toContain('41.2.1')
  })
})
