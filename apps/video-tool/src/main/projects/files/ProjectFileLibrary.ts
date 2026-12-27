import type { VideoToolData } from '@hoodmagic/storage'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { CreativeArchiveLibrary } from '../../creative/CreativeArchiveModel'
import { creativeFingerprint } from '../../creative/CreativeStore'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'

export const unsupported = () => new Error('Unsupported or incomplete project closure. The previous checkpoint was not replaced.')

type Binding = { assetId: string; entryId: string }
type PrivateLibrary = CreativeArchiveLibrary & { views?: Binding[] }
type Projection = AtomicGenerationRuntimeProjection
export type RestoredArtifacts = Map<string, Projection['artifacts'][number]>

// Preserve exact native owners, not just content hashes: two entries may
// deliberately share an original. A Canvas view is not a third library item.
export function bindLibraryViews(library: CreativeArchiveLibrary, boards: PortableProjectBundle[], projections: Projection[], data: VideoToolData): PrivateLibrary {
  const outputs = new Map(boards.flatMap(b => b.results.flatMap(s => s.outputs.map(o => [o.id, { snapshotId: s.id, output: o }] as const))))
  const artifacts = new Map(projections.flatMap(p => p.artifacts.map(a => [a.id, a] as const)))
  const assets = new Map(data.assetCache.items.map(a => [a.id, a.librarySelection?.entryId]))
  const byOutput = new Map<string, string>()
  const entries = library.entries.map(entry => {
    let source = entry.source
    if (source.kind === 'legacy_asset') assets.set(source.assetId, entry.id)
    if (source.kind === 'generation_artifact') {
      const artifact = artifacts.get(source.artifactId)
      // Same output identity convention as CanvasProjectCollector.native().
      const outputId = typeof artifact?.metadata.portableOutputId === 'string' ? artifact.metadata.portableOutputId : `output-${creativeFingerprint([source.artifactId])}`
      const result = outputs.get(outputId)
      if (result) source = { kind: 'imported_result', snapshotId: result.snapshotId, outputId }
    }
    if (source.kind === 'imported_result' && outputs.get(source.outputId)?.snapshotId === source.snapshotId) byOutput.set(source.outputId, entry.id)
    return { ...entry, source }
  })
  const views = new Map<string, string>()
  for (const board of boards) for (const m of board.materials) {
    const id = assets.get(m.id) ?? (m.fromResult && byOutput.get(m.fromResult.outputId))
    if (id) views.set(m.id, id)
  }
  return { ...library, entries, views: Array.from(views, ([assetId, entryId]) => ({ assetId, entryId })) }
}

export function validateLibraryViews(library: PrivateLibrary, boards: PortableProjectBundle[]) {
  const views = library.views ?? []
  const entries = new Map(library.entries.map(e => [e.id, e.contentId]))
  const materials = new Map(boards.flatMap(b => b.materials.map(m => [m.id, m.content] as const)))
  const seen = new Set<string>()
  if (!Array.isArray(views) || views.length > materials.size) throw unsupported()
  for (const { assetId, entryId } of views) {
    const content = materials.get(assetId)
    if (seen.has(assetId) || content?.kind !== 'managed' || content.contentId !== entries.get(entryId)) throw unsupported()
    seen.add(assetId)
  }
  const outputs = new Map(boards.flatMap(b => b.results.flatMap(s => s.outputs.map(o => [o.id, { snapshotId: s.id, content: o.content }] as const))))
  const claimed = new Set<string>()
  for (const entry of library.entries) {
    const source = entry.source
    if (source.kind !== 'imported_result') continue
    const result = outputs.get(source.outputId)
    if (!result) continue
    if (claimed.has(source.outputId) || result.snapshotId !== source.snapshotId || result.content.kind !== 'managed' || result.content.contentId !== entry.contentId) throw unsupported()
    claimed.add(source.outputId)
  }
}

export function restoredArtifacts(library: PrivateLibrary, projections: Projection[]): RestoredArtifacts {
  const artifacts = new Map(projections.flatMap(p => p.artifacts.map(a => [a.metadata.portableOutputId, a] as const)))
  const result: RestoredArtifacts = new Map()
  for (const { id, source, contentId } of library.entries) {
    if (source.kind !== 'imported_result') continue
    const artifact = artifacts.get(source.outputId)
    if (!artifact) continue
    if (artifact.metadata.contentId !== contentId) throw unsupported()
    result.set(id, artifact)
  }
  return result
}

export function restoreLibraryViews(library: PrivateLibrary, ids: Record<string, string>, data: VideoToolData): VideoToolData {
  const views = new Map(library.views?.map(v => [v.assetId, v.entryId]))
  const placements = new Map(library.placements.map(p => [p.entryId, p.id]))
  const items = data.assetCache.items.map(asset => {
    const owner = views.get(asset.id)
    if (!owner) return asset
    return { ...asset, librarySelection: { entryId: ids[owner]!, placementId: ids[placements.get(owner)!]!, origin: 'local' as const } }
  })
  return { ...data, assetCache: { ...data.assetCache, items } }
}
