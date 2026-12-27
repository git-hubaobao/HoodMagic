import { expect, it } from 'vitest'
import type { AnimationEnvironmentSnapshot } from '../../../shared/animation/contracts'
import { createAnimationContent } from '../../../shared/animation/model'
import { animationSourceHash } from '../../animation/SqliteAnimationStore'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { remapProjectFileAnimations, validateProjectFileAnimations, type ProjectFileAnimations } from './ProjectFileAnimations'

const at = '2026-12-01T00:00:00.000Z'
const animationId = 'animation-one'
function fixture(remotion = true, change: Partial<AnimationEnvironmentSnapshot> = {}): ProjectFileAnimations {
  const content = createAnimationContent(animationId, remotion ? 'remotion-title' : 'title', key => key)
  const facts: Omit<AnimationEnvironmentSnapshot, 'capturedAt' | 'fingerprint'> = {
    version: 1, compiler: { name: 'typescript', version: '5.8.3' },
    renderer: { engine: remotion ? 'Remotion Player' : 'HoodMagic Canvas2D', version: remotion ? '4.0.544' : '1',
      electron: '41.2.1', chromium: '146.0.0', platform: 'win32', arch: 'x64' },
    encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'ffmpeg version fixture', sha256: 'a'.repeat(64) },
    fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) },
      { family: 'Microsoft YaHei', fileName: 'msyh.ttc', source: 'Windows system font', sha256: 'c'.repeat(64) }],
    libraries: remotion ? [{ name: '@remotion/player', version: '4.0.544' }, { name: 'remotion', version: '4.0.544' }]
      : [{ name: 'Canvas2D', version: 'Chromium 146.0.0' }, { name: 'AnimationContext', version: '1' }], ...change,
  }
  const fingerprint = workbenchFingerprint(facts)
  return { version: 2, documents: [{ id: animationId, revision: 1, content, createdAt: at, updatedAt: at }],
    versions: [{ animationId, revision: 1, content, createdAt: at }], originals: [], tombstones: [],
    renders: [{ id: 'render-one', animationId, sourceRevision: 1, sourceHash: animationSourceHash(content.source),
      environment: `${remotion ? 'remotion-player-title-4.0.544' : 'hoodmagic-canvas2d-1'}/sha256:${fingerprint}`,
      environmentSnapshot: { ...facts, capturedAt: at, fingerprint }, format: 'mp4', snapshot: content, state: 'failed',
      completedFrames: 2, totalFrames: content.frameCount, createdAt: at, updatedAt: at, error: 'animation_render_failed' }] }
}

it('supports absent sidecars and both frozen render engines without compiling, probing or reconstructing a job', () => {
  expect(validateProjectFileAnimations(undefined)).toEqual({ version: 2, documents: [], versions: [], renders: [], tombstones: [], originals: [] })
  for (const a of [fixture(), fixture(false)]) {
    expect(validateProjectFileAnimations(JSON.parse(JSON.stringify(a)))).toEqual(a)
    const map = { [animationId]: 'copy' }, copy = remapProjectFileAnimations(a, map)
    expect(copy.documents[0]!.id).toBe('copy')
    expect(copy.documents[0]!.content.title).toBe(animationId)
    expect(copy.versions[0]!.animationId).toBe('copy')
    expect(copy.renders[0]!.environmentSnapshot).toEqual(a.renders[0]!.environmentSnapshot)
    expect(validateProjectFileAnimations(copy)).toEqual(copy)
  }
})

it('rejects unsupported libraries, mixed engines, and paths even with freshly computed environment hashes', () => {
  const env = fixture().renders[0]!.environmentSnapshot!
  for (const change of [
    { libraries: [...env.libraries, { name: 'external', version: '1' }] },
    { libraries: [{ name: '@remotion/player', version: '4.0.545' }, env.libraries[1]!] },
    { renderer: { ...env.renderer, version: '1' as const } },
    { renderer: fixture(false).renders[0]!.environmentSnapshot!.renderer },
    { fonts: [{ ...env.fonts[0]!, fileName: 'C:/file.ttf' }] },
    { encoder: { ...env.encoder, executable: 'file:///other' } },
  ]) expect(() => validateProjectFileAnimations(fixture(true, change))).toThrow()
})

it('fails closed on noncanonical sources, unbound dependencies and tampered revision or render facts', () => {
  const a = fixture(), d = a.documents[0]!, v = a.versions[0]!, r = a.renders[0]!
  for (const patch of [
    { version: 1 }, { receipts: [] }, { originals: [{ contentId: 'extra.png' }] }, { documents: [d,d] },
    { documents: [{ ...d, content: { ...d.content, title: 'changed' } }] }, { versions: [v,v] }, { versions: [] },
    { tombstones: [{ animationId, purgedAt: at }] }, { renders: [r, r] },
  ]) expect(() => validateProjectFileAnimations({ ...a, ...patch })).toThrow()
  for (const patch of [
    { sourceHash: '0'.repeat(64) }, { sourceRevision: 2 }, { snapshot: { ...r.snapshot, width: 64 } },
    { environment: 'wrong' }, { environmentSnapshot: undefined }, { state: 'queued' }, { state: 'succeeded' },
    { frame: 1 }, { completedFrames: 9999 }, { error: 'C:/logs' }, { entryId: 'foreign' }, { previewUrl: 'https://example.org' },
  ]) expect(() => validateProjectFileAnimations({ ...a, renders: [{ ...r, ...patch }] })).toThrow()
  for (const patch of [
    { source: 'hoodmagic:remotion/title@2' }, { source: 'hoodmagic:foreign' }, { externalFiles: ['private'] },
    { layers: [{ ...d.content.layers[0]!, assetId: 'absent' }] }, { layers: [{ ...d.content.layers[0]!, kind: 'code' }] },
    { values: { undeclared: 'not allowed' } }, { assets: [{ id: 'bad', contentId: 'C:/x', name: 'x', mimeType: 'image/png', sha256: 'a'.repeat(64) }] },
  ]) {
    const content = { ...d.content, ...patch }
    expect(() => validateProjectFileAnimations({ ...a, documents: [{ ...d, content }], versions: [{ ...v, content }], renders: [] })).toThrow()
  }
})
