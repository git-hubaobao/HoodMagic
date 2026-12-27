import { isSceneProject } from '../../../shared/animation/remotionProject'
import { sceneLibraries } from '../../animation/remotion/SceneModules'
import { createHash } from 'node:crypto'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { AnimationContent, AnimationDocument, AnimationEnvironmentSnapshot, AnimationRender, AnimationVersion } from '../../../shared/animation/contracts'
import { isRemotionSource, parseAnimationContent, REMOTION_TITLE } from '../../../shared/animation/model'
import { titleProps } from '../../animation/remotion/TrustedTitle'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'

// No executable cache, operation receipts, leases, native paths or preview locators.
export type ProjectFileAnimations = {
  version: 2
  documents: AnimationDocument[]
  versions: AnimationVersion[]
  renders: Omit<AnimationRender, 'previewUrl'>[]
  tombstones: { animationId: string; purgedAt: string }[]
  originals: { contentId: string; sha256: string; mimeType: string }[]
}
export type AnimationRows = Omit<ProjectFileAnimations, 'version' | 'originals'>
export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('animation_project_file_invalid_or_unsupported')
}
const exact = (v: unknown, keys: string[], optional: string[] = []) => isRecord(v) && hasExactKeys(v, keys, optional)
const id = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,150}$/u.test(v) && !Object.hasOwn(Object.prototype, v)
const timestamp = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v)
const compare = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1
const extensions = new Map(Object.entries({
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg',
}))

// Recheck the frozen facts, never probe this machine or run a compiler/encoder.
function environment(s: AnimationEnvironmentSnapshot, name: string, source:string) {
  const scene=isRemotionSource(source), remotion=scene||source===REMOTION_TITLE
  check(exact(s, ['version','capturedAt','fingerprint','compiler','renderer','encoder','fonts','libraries']))
  const { capturedAt, fingerprint, ...facts } = s
  const { compiler, renderer, encoder, fonts, libraries } = facts
  const token = (v: unknown) => typeof v === 'string' && /^[\w.+-]{1,80}$/u.test(v)
  const engine = scene ? 'remotion-player-scene-4.0.544' : remotion ? 'remotion-player-title-4.0.544' : 'hoodmagic-canvas2d-1'
  check(facts.version === 1 && timestamp(capturedAt) && hash(fingerprint) && name === `${engine}/sha256:${fingerprint}` &&
    exact(compiler, ['name','version']) && compiler.name === (isSceneProject(source) ? 'esbuild' : 'typescript') && token(compiler.version) &&
    exact(renderer, ['engine','version','electron','chromium','platform','arch']) && renderer.engine === (remotion ? 'Remotion Player' : 'HoodMagic Canvas2D') &&
    renderer.version === (remotion ? '4.0.544' : '1') && [renderer.electron,renderer.chromium,renderer.platform,renderer.arch].every(token) &&
    exact(encoder, ['packageName','packageVersion','version','sha256']) && encoder.packageName === '@ffmpeg-installer/win32-x64' &&
    token(encoder.packageVersion) && hash(encoder.sha256) && typeof encoder.version === 'string' && /^[\w .+()=-]{1,256}$/u.test(encoder.version))
  check(Array.isArray(fonts) && fonts.length <= 2 && fonts.every(f => exact(f, ['family','fileName','source','sha256']) &&
    f.source === 'Windows system font' && hash(f.sha256) && (f.family === 'Arial' && f.fileName === 'arial.ttf' || f.family === 'Microsoft YaHei' && f.fileName === 'msyh.ttc')))
  check(new Set(fonts.map(f => f.family)).size === fonts.length)
  check((scene && same(libraries,sceneLibraries)) || (!isSceneProject(source) && same(libraries, remotion
    ? [{ name: '@remotion/player', version: '4.0.544' }, { name: 'remotion', version: '4.0.544' }]
    : [{ name: 'Canvas2D', version: `Chromium ${renderer.chromium}` }, { name: 'AnimationContext', version: '1' }])))
  check(fingerprint === workbenchFingerprint(facts))
}

function renderRecord(r: AnimationRender) {
  check(exact(r, ['id','animationId','sourceRevision','sourceHash','environment','format','snapshot','state','completedFrames','totalFrames','createdAt','updatedAt'],
    ['frame','environmentSnapshot','contentId','entryId','error']))
  check(timestamp(r.createdAt) && timestamp(r.updatedAt) && Number.isSafeInteger(r.sourceRevision) && r.sourceRevision > 0 &&
    typeof r.environment === 'string' && /^[\w.+-]{1,120}(?:\/sha256:[0-9a-f]{64})?$/u.test(r.environment) &&
    Number.isSafeInteger(r.completedFrames) && r.completedFrames >= 0 && r.completedFrames <= r.totalFrames)
  if (r.environmentSnapshot !== undefined) environment(r.environmentSnapshot, r.environment, r.snapshot.source)
  else check(r.snapshot.source !== REMOTION_TITLE && !r.environment.includes('/') && !r.environment.startsWith('remotion-'))
  check(r.format === 'png' ? r.totalFrames === 1 && (r.frame === undefined || Number.isSafeInteger(r.frame)) && (r.frame ?? 0) >= 0 && (r.frame ?? 0) < r.snapshot.frameCount
    : r.format === 'mp4' && r.frame === undefined && r.totalFrames === r.snapshot.frameCount)
  check(typeof r.snapshot.source === 'string' && r.sourceHash === createHash('sha256').update(r.snapshot.source).digest('hex'))
  if (r.state === 'succeeded') {
    check(r.completedFrames === r.totalFrames && r.error === undefined && id(r.entryId) && typeof r.contentId === 'string')
  } else {
    check((r.state === 'failed' || r.state === 'cancelled') && r.contentId === undefined && r.entryId === undefined &&
      (r.error === undefined || typeof r.error === 'string' && /^animation_[a-z0-9_]{1,100}$/u.test(r.error)))
  }
}

/** Canonical inventory for both the private database and untrusted sidecar. */
export function inspectAnimations(rows: AnimationRows): ProjectFileAnimations {
  const { documents, versions, renders, tombstones } = rows
  check(Array.isArray(documents) && documents.length <= 1000 && Array.isArray(versions) && versions.length <= 10000 &&
    Array.isArray(renders) && renders.length <= 10000 && Array.isArray(tombstones) && tombstones.length <= 10000)
  const originals = new Map<string, ProjectFileAnimations['originals'][number]>()
  function original(contentId: string, mimeType: string, sha256 = contentId.slice(0, 64)) {
    check(hash(sha256) && extensions.has(mimeType) && contentId === `${sha256}.${extensions.get(mimeType)}`)
    originals.set(contentId, { contentId, sha256, mimeType })
  }
  function content(value: AnimationContent) {
    const c = parseAnimationContent(value)
    // The old editor's code is opaque text. Only a known built-in may claim the reserved namespace.
    check(same(c, value) && (!c.source.startsWith('hoodmagic:') || c.source === REMOTION_TITLE))
    if (c.source === REMOTION_TITLE) titleProps(c)
    check(c.parameters.every(p => typeof p.type === 'string') && c.layers.every(l => typeof l.kind === 'string' &&
      (!l.assetId || c.assets.some(a => a.id === l.assetId)) && Object.values(l.keyframes).every(keys => keys.every(k => typeof k.easing === 'string'))))
    check(new Set(c.audio.map(a => a.id)).size === c.audio.length)
    for (const asset of c.assets) {
      check(!/[\\/\p{Cc}]/u.test(asset.name))
      original(asset.contentId, asset.mimeType, asset.sha256)
    }
  }
  const claimed = new Set<string>()
  function claim(key: string) { check(id(key) && !claimed.has(key)); claimed.add(key) }
  const history = new Map<string, Map<number, AnimationVersion>>()
  for (const d of documents) {
    check(exact(d, ['id','revision','content','createdAt','updatedAt'], ['deletedAt']) && timestamp(d.createdAt) && timestamp(d.updatedAt) &&
      (d.deletedAt === undefined || d.deletedAt === d.updatedAt) && Number.isSafeInteger(d.revision) && d.revision > 0)
    claim(d.id); history.set(d.id, new Map())
  }
  for (const v of versions) {
    check(exact(v, ['animationId','revision','content','createdAt']) && timestamp(v.createdAt))
    const list = history.get(v.animationId)
    check(list && Number.isSafeInteger(v.revision) && v.revision > 0 && !list.has(v.revision))
    content(v.content); list.set(v.revision, v)
  }
  for (const d of documents) {
    const list = history.get(d.id)!, latest = list.get(d.revision)
    check(list.size === d.revision && list.get(1)?.createdAt === d.createdAt && latest?.createdAt === d.updatedAt && same(latest.content, d.content))
    if (d.deletedAt) check(same(list.get(d.revision - 1)?.content, d.content))
    for (let n = 1; n <= list.size; n++) check(list.has(n))
  }
  const purged = new Set<string>()
  for (const t of tombstones) {
    check(exact(t, ['animationId','purgedAt']) && timestamp(t.purgedAt))
    claim(t.animationId); purged.add(t.animationId)
  }
  const frozen = new Map<string, AnimationContent>()
  const publications = new Map<string, string>()
  for (const r of renders) {
    renderRecord(r); claim(r.id)
    const key = `${r.animationId}:${r.sourceRevision}`
    if (purged.has(r.animationId)) {
      if (!frozen.has(key)) { content(r.snapshot); frozen.set(key, r.snapshot) }
      check(same(frozen.get(key), r.snapshot))
    } else {
      const v = history.get(r.animationId)?.get(r.sourceRevision)
      check(v && same(v.content, r.snapshot))
    }
    if (r.contentId !== undefined && r.entryId) {
      original(r.contentId, r.format === 'png' ? 'image/png' : 'video/mp4')
      check(!publications.has(r.entryId) || publications.get(r.entryId) === r.contentId)
      publications.set(r.entryId, r.contentId)
    }
  }
  for (const key of publications.keys()) check(!claimed.has(key))
  const result: ProjectFileAnimations = {
    version: 2, documents: [...documents].sort((a,b) => compare(a.id,b.id)),
    versions: [...versions].sort((a,b) => compare(a.animationId,b.animationId) || a.revision - b.revision),
    renders: [...renders].sort((a,b) => compare(a.id,b.id)), tombstones: [...tombstones].sort((a,b) => compare(a.animationId,b.animationId)),
    originals: [...originals.values()].sort((a,b) => compare(a.contentId,b.contentId)),
  }
  check(originals.size <= 1000 && Buffer.byteLength(JSON.stringify(result)) + 1 <= PROJECT_CONTAINER_LIMITS.jsonBytes)
  return result
}

export function parseAnimations(value: unknown) {
  check(isRecord(value) && hasExactKeys(value, ['version','documents','versions','renders','tombstones','originals']) && value.version === 2)
  const result = inspectAnimations(value as ProjectFileAnimations)
  check(same(result.originals, value.originals))
  return result
}
