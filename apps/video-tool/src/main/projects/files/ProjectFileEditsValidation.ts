import { createPrimaryWorkflow, sanitizeEditSequence, sanitizeEditSequenceCommandPatches, sanitizeEditTimelineIntent,
  type EditSequence, type EditSequenceClip, type WorkflowDocument } from '@hoodmagic/video-core'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { EditProjectAssetReference } from '../../../shared/ipc/editProjectAssets'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { sanitizeEditProjectAssetReference } from '../../editProjects/EditProjectAssets'
import { applyChange, HISTORY_LIMIT, type StoredProject } from '../../editProjects/EditProjectService'

export type ProjectFileEdits = {
  version: 2
  projects: StoredProject[]
  deliveries?: import('../../editProjects/EditDeliveries').EditDelivery[]
  backups: StoredProject[]
  originals: { contentId: string }[]
}
export type EditBoard = Pick<PortableProjectBundle['canvas'], 'nodes' | 'edges'> & { materials?: PortableProjectBundle['materials'] }
export const invalid = () => new Error('edit_project_file_invalid_or_unsupported')
export function check(ok: unknown): asserts ok { if (!ok) throw invalid() }
const exact = (value: unknown, keys: string[], optional: string[] = []) => isRecord(value) && hasExactKeys(value, keys, optional)
const id = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 256 && x.trim() === x && !/[\p{Cc}]/u.test(x)
const revision = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const timestamp = (x: unknown) => typeof x === 'string' && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x
const ids = (x: unknown) => Array.isArray(x) && x.length <= 1000 && x.every(id) && new Set(x).size === x.length
const validPatches = (value: unknown, history: boolean) => {
  const edits = sanitizeEditSequenceCommandPatches(value)
  return edits && same(value, edits) && edits.every(e => !('clipChanges' in e) && (history || !('insertClip' in e)))
}

// Receipts are replayable. Never accept arbitrary persisted fingerprints (paths,
// external library selections or opaque command types) as part of the document.
function checkOperations(p: StoredProject, boards: ReadonlyMap<string, EditBoard>) {
  const seen = new Set<string>()
  let trashed = false
  let migrated = false
  const base = p.revision - p.operations.length
  check(base === (p.formerCanvases?.[0]?.legacySequenceRevision ?? p.canvas?.legacySequenceRevision ?? 0))
  for (const [i, operation] of p.operations.entries()) {
    check(exact(operation, ['fingerprint', 'receipt']))
    const { receipt: r, fingerprint: f } = operation
    check(exact(r, ['editProjectId', 'operationId', 'resultingRevision']) && r.editProjectId === p.id && id(r.operationId) &&
      !seen.has(r.operationId) && r.resultingRevision === base + i + 1)
    seen.add(r.operationId)
    check(isRecord(f) && f.editProjectId === p.id && f.operationId === r.operationId && f.expectedRevision === base + i)
    const keys = (required: string[] = [], optional: string[] = []) => exact(f, ['type','operationId','editProjectId','expectedRevision', ...required], optional)
    if (f.type === 'timeline' || (f.type === 'patch' && f.upgradeSequence === true)) migrated = true
    if (trashed) check(f.type === 'restore')
    switch (f.type) {
      case 'trash': case 'restore':
        check(keys() && trashed === (f.type === 'restore'))
        trashed = !trashed
        break
      case 'undo': case 'redo': check(keys()); break
      case 'timeline': {
        const edit = sanitizeEditTimelineIntent(f.edit)
        check(keys(['edit']) && edit && (edit.kind !== 'place' || /^[a-f0-9]{64}\.[a-z0-9]+$/u.test(edit.assetId)))
        break
      }
      case 'patch': check(keys(['edits'], ['upgradeSequence']) && (f.upgradeSequence === undefined || f.upgradeSequence === true) && validPatches(f.edits, false)); break
      case 'reorder': check(keys(['clipIds']) && ids(f.clipIds)); break
      case 'appendCanvasSource': {
        const link = p.canvas?.workflowId === f.workflowId ? p.canvas : p.formerCanvases?.find(c => c.workflowId === f.workflowId)
        const board = link && boards.get(link.workflowOwnerId)
        check(keys(['workflowId','sourceNodeId','expectedGraphRevision']) && link &&
          id(f.sourceNodeId) && revision(f.expectedGraphRevision) && board?.nodes.some(n => n.id === f.sourceNodeId &&
            (n.type === 'image_asset' || n.type === 'video_asset' || n.type === 'audio_asset')))
        break
      }
      case 'referenceAsset':
        check(keys(['selectionHash']) && typeof f.selectionHash === 'string' && /^[a-f0-9]{64}$/u.test(f.selectionHash))
        break
      case 'importAssets': case 'relinkAsset': case 'removeAsset':
        check(keys(f.type === 'importAssets' ? [] : ['assetId'], f.type === 'removeAsset' ? [] : ['selection']) &&
          (f.type === 'importAssets' || typeof f.assetId === 'string' && /^[a-f0-9]{64}\.[a-z0-9]+$/u.test(f.assetId)) &&
          (f.selection === undefined || typeof f.selection === 'string' && /^[a-f0-9]{64}$/u.test(f.selection)))
        break
      default: throw invalid()
    }
  }
  check(trashed === !!p.deletedAt)
  check(migrated === (p.sequence.version === 2))
}

function checkProject(p: StoredProject, boards: ReadonlyMap<string, EditBoard>, originals: Set<string>) {
  check(exact(p, ['id','name','revision','sequence','createdAt','updatedAt','undo','redo','operations'], ['canvas','assets','formerCanvases','deletedAt']) &&
    (p.deletedAt === undefined || !p.canvas && timestamp(p.deletedAt)) &&
    typeof p.id === 'string' && /^edit-[a-f0-9]{64}$/u.test(p.id) && typeof p.name === 'string' && p.name.trim() && p.name.length <= 500 &&
    !/[\p{Cc}]/u.test(p.name) && timestamp(p.createdAt) && timestamp(p.updatedAt) && revision(p.revision) &&
    Array.isArray(p.operations) && Array.isArray(p.undo) && Array.isArray(p.redo) && p.undo.length + p.redo.length <= HISTORY_LIMIT &&
    p.undo.length + p.redo.length <= p.operations.length)
  const link = p.canvas
  if (p.formerCanvases !== undefined) check(Array.isArray(p.formerCanvases) && p.formerCanvases.length > 0 && p.formerCanvases.length <= 1000)
  const past = p.formerCanvases ?? []
  for (const c of link === undefined ? past : [...past, link]) {
    check(exact(c, ['workflowId','workflowOwnerId','nodeId','legacySequenceRevision']) && id(c.workflowOwnerId) &&
      c.workflowId === createPrimaryWorkflow(c.workflowOwnerId).id && id(c.nodeId) && revision(c.legacySequenceRevision))
  }
  const priorOwners = new Set(past.map(c => c.workflowOwnerId))
  const board = link ? boards.get(link.workflowOwnerId) : undefined
  const node = board?.nodes.find(n => n.id === link?.nodeId)
  if (link) check(node?.type === 'edit_sequence' && node.data.editProjectId === p.id && node.data.sequence.revision === link.legacySequenceRevision)
  check(sanitizeEditSequence(p.sequence) && p.sequence.id === p.id && p.sequence.revision === p.revision)
  checkOperations(p, boards)

  const assets = new Map<string, EditProjectAssetReference>()
  const inspectAssets = (list: readonly EditProjectAssetReference[]) => {
    check(Array.isArray(list) && list.length <= 1000)
    const seen = new Set<string>()
    for (const asset of list) {
      check(sanitizeEditProjectAssetReference(asset) && !seen.has(asset.id))
      seen.add(asset.id); originals.add(asset.id)
      check(!assets.has(asset.id) || same(assets.get(asset.id)!.source, asset.source))
      assets.set(asset.id, asset)
    }
  }
  if (p.assets !== undefined) inspectAssets(p.assets)
  for (const change of [...p.undo, ...p.redo]) if (change?.type === 'assets') {
    check(exact(change, ['type','assets'])); inspectAssets(change.assets)
  }
  const active = () => new Set(p.assets?.map(a => a.id))
  let available = active()
  const inspectClip = (clip: EditSequenceClip, kind: string, legacy = false) => {
    const s = clip.source
    check(!s.output && !s.archive)
    const asset = assets.get(s.assetId)
    let media: string
    if (asset && !legacy) {
      check(available.has(asset.id) && same(s, asset.source)); media = asset.kind
    } else {
      // A deleted timeline no longer has an input edge. Its frozen clips
      // still require one exact source node, material, hash and duration on a
      // previously bound board. New live connections still require the edge.
      const candidates = new Set(legacy ? [] : priorOwners)
      if (link && board?.edges.some(e => e.targetNodeId === link.nodeId && e.targetHandle === 'sequenceMedia' && e.sourceNodeId === s.nodeId))
        candidates.add(link.workflowOwnerId)
      const matches = [...candidates].flatMap(owner => {
        const origin = boards.get(owner), source = origin?.nodes.find(n => n.id === s.nodeId)
        return origin && source && (source.type === 'image_asset' || source.type === 'audio_asset' || source.type === 'video_asset') &&
          !source.data.placeholder && source.data.assetId === s.assetId ? [{ origin, source }] : []
      })
      check(matches.length === 1)
      const { origin, source } = matches[0]!
      media = source.type.split('_')[0]!
      if (origin.materials) {
        const material = origin.materials.find(m => m.id === s.assetId)
        check(material?.mediaKind === media && material.content.kind === 'managed' && material.content.sha256 === s.contentHash &&
          (media === 'image' || material.content.durationMs === undefined || material.content.durationMs === s.durationMs))
      }
    }
    check(clip.audioOnly ? media === 'video' && kind === 'audio' : kind === (media === 'image' ? 'video' : media))
  }
  const inspectSequence = (seq: EditSequence, legacy = false) => {
    check(sanitizeEditSequence(seq) && (legacy ? !seq.version : seq.id === p.id))
    for (const track of seq.tracks) for (const clip of track.clips) inspectClip(clip, track.kind, legacy)
  }
  if (node?.type === 'edit_sequence') inspectSequence(node.data.sequence, true)
  inspectSequence(p.sequence)
  // Check both reachable stacks, including removed clips. A syntactically valid
  // inverse pointing at a nonexistent track must not become a broken undo.
  for (const stack of [p.undo, p.redo]) {
    let sequence = p.sequence
    available = active()
    for (const change of [...stack].reverse()) {
      check(isRecord(change))
      if (change.type === 'assets') {
        available = new Set(change.assets.map(a => a.id))
        inspectSequence(sequence)
        continue
      }
      if (change.type === 'snapshot') {
        check(exact(change, ['type','sequence']) && change.sequence.revision < p.revision)
        inspectSequence(change.sequence)
      } else if (change.type === 'patch') check(exact(change, ['type','edits']) && validPatches(change.edits, true))
      else check(change.type === 'reorder' && exact(change, ['type','clipIds']) && ids(change.clipIds))
      try { sequence = applyChange(sequence, change).sequence } catch { throw invalid() }
      inspectSequence(sequence)
    }
  }
}

export function editBoards(workflows: readonly WorkflowDocument[]): Map<string, EditBoard> {
  const boards = new Map<string, EditBoard>()
  for (const workflow of workflows) {
    check(!boards.has(workflow.projectId) && workflow.id === createPrimaryWorkflow(workflow.projectId).id)
    boards.set(workflow.projectId, workflow)
  }
  return boards
}

export function inspectEdits(projects: StoredProject[], backups: StoredProject[], boards: ReadonlyMap<string, EditBoard>): ProjectFileEdits {
  check(Array.isArray(projects) && Array.isArray(backups) && projects.length <= 1000 && backups.length <= projects.length)
  const originals = new Set<string>(), byId = new Map<string, StoredProject>()
  for (const project of projects) {
    checkProject(project, boards, originals)
    check(!byId.has(project.id)); byId.set(project.id, project)
  }
  const former = new Map<string, StoredProject>()
  for (const p of projects) for (const c of p.formerCanvases ?? []) {
    const key = JSON.stringify([c.workflowOwnerId, c.nodeId])
    check(!former.has(key)); former.set(key, p)
  }
  for (const [owner, board] of boards) for (const node of board.nodes) if (node.type === 'edit_sequence') {
    const prior = former.get(JSON.stringify([owner, node.id]))
    if (prior && !node.data.editProjectId) {
      // Undo revived a recovery shell, not write authority over the document.
      check(prior.formerCanvases!.some(c => c.workflowOwnerId === owner && c.nodeId === node.id && c.legacySequenceRevision === node.data.sequence.revision))
      continue
    }
    check(!prior || node.data.editProjectId === prior.id)
    const link = node.data.editProjectId && byId.get(node.data.editProjectId)?.canvas
    check(link && link.workflowOwnerId === owner && link.nodeId === node.id)
  }
  const migrated = new Set(projects.filter(p => p.sequence.version === 2).map(p => p.id))
  for (const backup of backups) {
    checkProject(backup, boards, originals)
    const current = byId.get(backup.id)
    const firstUpgrade = current?.operations[backup.operations.length]?.fingerprint
    check(isRecord(firstUpgrade) && (firstUpgrade.type === 'timeline' || firstUpgrade.type === 'patch' && firstUpgrade.upgradeSequence === true))
    check(current && migrated.delete(backup.id) && !backup.sequence.version && backup.revision < current.revision &&
      backup.name === current.name && backup.createdAt === current.createdAt && (!backup.canvas || same(backup.canvas, current.canvas)) &&
      same(backup.formerCanvases ?? [], (current.formerCanvases ?? []).slice(0, backup.formerCanvases?.length ?? 0)) &&
      same(backup.operations, current.operations.slice(0, backup.operations.length)))
  }
  check(!migrated.size && originals.size <= 1000)
  return { version: 2, projects, backups, originals: [...originals].sort().map(contentId => ({ contentId })) }
}
