import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { sanitizeWorkflowArchiveDocument, visitWorkflowNodeReferences } from '@hoodmagic/video-core'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../../images/validateImageBinary'
import { probeLocalVideoFile } from '../../videos/LocalVideoMediaService'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import type { LegacySource } from './legacyProjectPreflight'
import { legacyProse } from './LegacyHistory'

type Read = (path: string, limit: number) => Promise<{ bytes: Buffer; sha256: string }>
const invalid = () => new Error('Legacy project contains unresolved history: missing, conflicting or unsupported workflow original.')
const id = (value: unknown) => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,218}$/u.test(value) || value.includes('..')) throw invalid()
  return value
}
const extensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
async function readMedia(read: Read, filePath: string, kind: string, expected: string, mime?: string, size?: number) {
  if (!/^[a-f0-9]{64}$/u.test(expected) || (kind !== 'image' && kind !== 'video')) throw invalid()
  const { bytes, sha256 } = await read(filePath, kind === 'image' ? MAX_IMAGE_BINARY_BYTES : 128 * 1024 ** 2)
  const sizeBytes = bytes.length
  if (sha256 !== expected || (size !== undefined && sizeBytes !== size)) throw invalid()
  if (kind === 'image') {
    const { width, height, mimeType } = await validateImageBinary(bytes)
    if (mime && mime !== mimeType) throw invalid()
    return { filePath, mediaKind: 'image' as const, sha256, sizeBytes, width, height, mimeType, contentId: sha256 + '.' + extensions[mimeType] }
  }
  if (bytes.toString('ascii', 4, 8) !== 'ftyp' || (mime && mime !== 'video/mp4')) throw invalid()
  const facts = await probeLocalVideoFile(filePath)
  if (facts.kind !== 'video' || !facts.width || !facts.height || !facts.durationMs) throw invalid()
  return { filePath, mediaKind: 'video' as const, sha256, sizeBytes, width: facts.width, height: facts.height,
    durationMs: facts.durationMs, mimeType: 'video/mp4', contentId: sha256 + '.mp4' }
}
export type WorkflowOriginal = Awaited<ReturnType<typeof readMedia>>

/** Read only selected boards' originals. Live stores can initialize directories or load unrelated data. */
export async function collectLegacyWorkflowMedia(db: DatabaseSync, workflows: ReadonlyMap<string, string>, read: Read, source: LegacySource) {
  const { profile, data } = source
  const originals = new Map<string, WorkflowOriginal>()
  const assets = [], runs = []
  for (const [workflowId, workspaceItemId] of workflows) {
    const { bytes } = await read(getWorkflowFilePath(join(profile, 'workflows'), workflowId), PROJECT_CONTAINER_LIMITS.jsonBytes)
    const graph = sanitizeWorkflowArchiveDocument(JSON.parse(bytes.toString('utf8')))
    if (!graph || graph.id !== workflowId) throw invalid()
    const refs = new Set<string>()
    for (const node of graph.nodes) visitWorkflowNodeReferences(node, ref => { if (ref.kind === 'asset') refs.add(ref.id) })
    for (const edge of graph.edges) if (edge.binding?.mode === 'asset') refs.add(edge.binding.assetId)
    for (const assetId of refs) {
      const found = data.assetCache?.items.filter(a => a.id === assetId) ?? [], asset = found[0]
      if (!asset || found.length !== 1 || asset.pendingProjectImportId || asset.directorExportId ||
          (asset.localAssetOwner && asset.localAssetOwner.workspaceItemId !== workspaceItemId) ||
          (asset.assetType !== 'Image' && asset.assetType !== 'Video') || !asset.contentHash || !asset.localFilePath) throw invalid()
      const path = asset.localFilePath, dir = dirname(path)
      if (dir !== join(profile, 'local-assets') && dir !== join(profile, 'workbench', 'blobs')) throw invalid()
      const original = await readMedia(read, path, asset.assetType.toLowerCase(), asset.contentHash, asset.mimeType, asset.sizeBytes)
      if (dir === join(profile, 'workbench', 'blobs') && path !== join(dir, original.contentId)) throw invalid()
      assets.push({ workflowId, assetId: id(assetId), name: legacyProse(asset.name), original })
      originals.set(path, original)
    }
    const rows = db.prepare(
      `SELECT r.id,r.node_id,r.accepted_at,r.status,r.media_kind,r.input_snapshot_json->>'prompt' AS prompt,
         s.artifact_id AS selected,s.policy,s.availability FROM generation_runs r
         LEFT JOIN selections s ON s.run_id=r.id AND s.workflow_id=r.workflow_id AND s.node_id=r.node_id
         WHERE r.workflow_id=? AND r.status IN ('succeeded','failed','expired','cancelled') ORDER BY r.submission_sequence,r.id`
    ).all(workflowId)
    for (const row of rows) {
      const runId = id(row.id), nodeId = id(row.node_id)
      const candidates = db.prepare(`SELECT a.*,f.ordinal FROM artifacts a LEFT JOIN run_artifact_refs f ON f.run_id=a.run_id
        AND f.artifact_id=a.id AND f.node_id=a.node_id AND f.workflow_id=a.workflow_id WHERE a.run_id=? ORDER BY f.ordinal,a.id`).all(runId)
      const outputs = []
      for (const item of candidates) {
        if (item.workflow_id !== workflowId || item.node_id !== nodeId || item.media_kind !== row.media_kind ||
            item.ordinal !== outputs.length || item.availability !== 'available' ||
            (item.associated_artifacts_json && JSON.parse(String(item.associated_artifacts_json)).length !== 0)) throw invalid()
        const artifactId = id(item.id), kind = String(item.media_kind), locator = String(item.locator_value)
        const hash = String(item.content_identity).replace(/^sha256:/u, '')
        if (!/^[a-f0-9]{64}$/u.test(hash)) throw invalid()
        const base = { artifactId, index: Number(item.output_index), role: id(item.role), primary: item.is_primary === 1 }
        if (kind === 'text') {
          let text: string
          if (item.locator_kind === 'inline_text') text = locator
          else if (item.locator_kind === 'controlled_local' && locator === 'hoodmagic-text://content/' + hash) {
            const content = await read(join(profile, 'generation-v2', 'text-content', hash + '.txt'), PROJECT_CONTAINER_LIMITS.jsonBytes)
            text = new TextDecoder('utf-8', { fatal: true }).decode(content.bytes)
          } else throw invalid()
          if (createHash('sha256').update(text).digest('hex') !== hash) throw invalid()
          outputs.push({ ...base, text: legacyProse(text) })
          continue
        }
        if (item.locator_kind !== 'controlled_local') throw invalid()
        const meta = JSON.parse(String(item.metadata_json)), managed = parseManagedContentLocator(locator)
        let path: string
        if (managed && managed.id === meta.contentId && meta.sha256 === hash) path = join(profile, 'workbench', 'blobs', managed.id)
        else if (kind === 'image' && locator === 'hoodmagic-image://generation-content/' + hash && meta.contentHash === hash &&
            Object.hasOwn(extensions, meta.mimeType)) path = join(profile, 'generation-v2', 'image-inputs', hash + '.' + extensions[meta.mimeType])
        else if (kind === 'video' && locator === 'hoodmagic-media://artifact/' + artifactId && /^[a-zA-Z0-9_-]+$/u.test(artifactId))
          path = join(profile, 'generated-results', 'videos', artifactId + '.mp4')
        else throw invalid()
        const original = await readMedia(read, path, kind, hash, meta.mimeType, meta.sizeBytes)
        if ((managed && managed.id !== original.contentId) || (meta.width && meta.width !== original.width) ||
          (meta.height && meta.height !== original.height)) throw invalid()
        originals.set(path, original)
        outputs.push({ ...base, original })
      }
      if ((row.status === 'succeeded' && !outputs.length) || (row.selected && (row.availability !== 'available' ||
        !outputs.some(o => o.artifactId === row.selected)))) throw invalid()
      runs.push({ workflowId, runId, nodeId, createdAt: String(row.accepted_at), status: String(row.status),
        prompt: legacyProse(row.prompt ?? ''), ...(row.selected ? { selected: id(row.selected), pinned: row.policy === 'pinned' } : {}), outputs })
    }
  }
  return { originals: [...originals.values()], assets, runs }
}
