import { EDIT_MAX_MS } from '@hoodmagic/video-core'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { ShotAssemblyCommand, ShotOriginal, ShotReceipt } from '../../shared/creative/shotAssembly'
import type { EditProject, EditProjectReceipt } from '../../shared/ipc/editProjects'
import type { EditProjectAssetReference } from '../../shared/ipc/editProjectAssets'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { EditProjectAssets } from '../editProjects/EditProjectAssets'
import type { EditProjectService } from '../editProjects/EditProjectService'
import type { ManagedContentStore } from '../workbench/library/ManagedContentStore'

export type { ShotAssemblyCommand, ShotAssemblyFill, ShotAssemblyRequest, ShotOriginal, ShotReceipt } from '../../shared/creative/shotAssembly'
export type ShotSlot = 0 | 1 | 2 | 3 // 0 = title
export type ShotAssemblyPorts = Readonly<{
  projects: Pick<EditProjectService, 'apply' | 'getOperation' | 'mutateAssets'>
  assets: Pick<EditProjectAssets, 'importFiles'>
  managed: Pick<ManagedContentStore, 'resolve'>
  /** Re-read the authoritative adoption, not the latest candidate or a preview. */
  resolveAdopted(slot: ShotSlot, adoptionId: string): Promise<string | { contentId: string; filePath: string } | undefined>
  /** Main-derived scope; rebinding the project cannot transfer old undo authority. */
  binding?: string
  authorize?(): void
}>
/** Native step receipts stay in Main; only ShotReceipt crosses IPC. */
export type ShotAssemblyResult = ShotReceipt & Readonly<{ receipts: readonly EditProjectReceipt[] }>

type Entry = { slot: ShotSlot; original: ShotOriginal }
const invalid = () => new Error('shot_assembly_invalid')
const conflict = () => new Error('shot_assembly_project_changed')
const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v && !/[\\/\p{Cc}]/u.test(v)
const original = (v: unknown): v is ShotOriginal => isRecord(v) && hasExactKeys(v, ['adoptionId','contentId']) && id(v.adoptionId) &&
  typeof v.contentId === 'string' && /^[a-f0-9]{64}\.(mp4|webm)$/u.test(v.contentId)

function plan(input: ShotAssemblyCommand, binding?: string) {
  if (!isRecord(input) || !id(input.operationId)) throw invalid()
  const fill = 'assembly' in input ? input : undefined
  if (fill && (!hasExactKeys(fill, ['operationId','assembly','second']) || !original(fill.second))) throw invalid()
  const base = 'assembly' in input ? input.assembly : input
  if (!isRecord(base) || !hasExactKeys(base, ['operationId','editProjectId','expectedRevision','title','shots']) ||
      !id(base.operationId) || typeof base.editProjectId !== 'string' || !/^edit-[a-f0-9]{64}$/u.test(base.editProjectId) ||
      !Number.isSafeInteger(base.expectedRevision) || base.expectedRevision < 0 || !Number.isSafeInteger(base.expectedRevision + 14) ||
      !original(base.title) || !Array.isArray(base.shots) || base.shots.length !== 3) throw invalid()
  const [first, middle, last] = base.shots
  if (!original(first) || !original(last) || !isRecord(middle)) throw invalid()
  const entries: Entry[] = [{ slot: 0, original: base.title }, { slot: 1, original: first }]
  let gapMs = 0
  if (original(middle)) entries.push({ slot: 2, original: middle })
  else {
    if (!hasExactKeys(middle, ['gapMs']) || !Number.isSafeInteger(middle.gapMs) || middle.gapMs < 1 || middle.gapMs > EDIT_MAX_MS) throw invalid()
    gapMs = middle.gapMs
  }
  entries.push({ slot: 3, original: last })
  if (fill && (!gapMs || fill.operationId === base.operationId)) throw invalid()
  const placements: Entry[] = fill ? [{ slot: 2, original: fill.second }] : entries
  const expectedRevision = base.expectedRevision + (fill ? 1 + entries.length : 0)
  const key = `shots:${creativeFingerprint(input.operationId)}`
  const batch = { editProjectId: base.editProjectId, expectedRevision, operationId: `${key}:assets` }
  // The asset fingerprint binds the whole plan, including a missing slot, to
  // one operation ID. Keep every command in the existing portable v2 schema.
  const fingerprint = { ...batch, type: 'importAssets', selection: creativeFingerprint(binding ? [binding, input] : input) }
  const commands = placements.map(({ slot }, index) => ({ editProjectId: base.editProjectId,
    operationId: `${key}:place:${slot}`, expectedRevision: expectedRevision + 1 + index }))
  // Native asset deduplication does not push undo history for a no-op batch.
  const added = !fill || !entries.some(e => e.original.contentId === fill.second.contentId)
  return { input, base, fill, entries, gapMs, placements, batch, fingerprint, commands, added, key }
}
type Plan = ReturnType<typeof plan>
export function shotAssemblyTarget(input: ShotAssemblyCommand) { return plan(input).base.editProjectId }

function track(project: EditProject) {
  const [picture] = project.sequence.tracks
  if (project.sequence.tracks.length !== 1 || picture?.kind !== 'video' || picture.locked || picture.hidden || picture.muted) throw conflict()
  return picture
}

function layout(p: Plan, assets: readonly EditProjectAssetReference[]) {
  let cursor = 0
  const starts = new Map<ShotSlot, number>()
  const duration = (item: ShotOriginal) => {
    const asset = assets.find(a => a.id === item.contentId)
    if (asset?.kind !== 'video') throw conflict()
    return asset.source.durationMs
  }
  for (const { slot, original } of p.entries) {
    if (slot === 3 && p.gapMs) {
      starts.set(2, cursor)
      if (p.fill && duration(p.fill.second) > p.gapMs) throw new Error('shot_assembly_gap_too_short')
      cursor += p.gapMs
    }
    starts.set(slot, cursor)
    cursor += duration(original)
  }
  if (cursor > EDIT_MAX_MS) throw new Error('shot_assembly_too_long')
  return starts
}

async function checkAdoptions(p: Plan, ports: ShotAssemblyPorts) {
  const paths = new Map<string, string>()
  for (const { slot, original } of p.placements) {
    ports.authorize?.()
    const proof = await ports.resolveAdopted(slot, original.adoptionId)
    if ((typeof proof === 'string' ? proof : proof?.contentId) !== original.contentId) throw new Error('shot_assembly_adoption_changed')
    if (proof && typeof proof !== 'string') paths.set(original.contentId, proof.filePath)
  }
  return paths
}

async function prepare(p: Plan, ports: ShotAssemblyPorts, project: EditProject) {
  const picture = track(project)
  if (p.fill) {
    const starts = layout(plan(p.base), project.assets ?? [])
    if (picture.clips.length !== p.entries.length || p.entries.some(({ slot, original }) => !picture.clips.some(c =>
      c.startMs === starts.get(slot) && c.source.assetId === original.contentId && c.inMs === 0 && c.outMs === c.source.durationMs))) throw conflict()
  } else if (picture.clips.length || project.assets?.length) throw new Error('shot_assembly_requires_empty_project')
  const native = await checkAdoptions(p, ports)
  const ids = [...new Set(p.placements.map(e => e.original.contentId))]
  const files: string[] = []
  for (const id of ids) {
    const generated = native.get(id)
    if (generated) { files.push(generated); continue }
    const { content, filePath } = await ports.managed.resolve(id)
    if (content.contentKind !== 'video' || content.id !== id || content.sha256 !== id.slice(0, 64)) throw invalid()
    files.push(filePath)
  }
  // Only paths returned by Main managed stores enter native probing/retention.
  // Unlike the split-AV recipe, this also preserves muxed soundtracks.
  const add = await ports.assets.importFiles({ files }, ports.authorize)
  if (!add || add.length !== ids.length || ids.some(id => !add.some(a => a.kind === 'video' && a.id === id))) throw invalid()
  layout(p, [...(project.assets ?? []), ...add])
  await checkAdoptions(p, ports)
  return { add }
}

const deny = async (): Promise<never> => { throw conflict() }
const authorize = (ports: ShotAssemblyPorts) => () => ports.authorize?.()

/** Verify the original native fingerprint and contiguous receipts without
 * replaying any missing write. A partial batch cannot authorize a fill. */
async function committed(p: Plan, ports: ShotAssemblyPorts) {
  const imported = await ports.projects.mutateAssets(p.batch, p.fingerprint, authorize(ports), deny)
  if (!imported?.duplicate) throw conflict()
  const receipts = [imported.receipt]
  for (const cmd of p.commands) {
    const receipt = await ports.projects.getOperation({ editProjectId: cmd.editProjectId, operationId: cmd.operationId })
    if (!receipt || receipt.resultingRevision !== cmd.expectedRevision + 1) throw conflict()
    receipts.push(receipt)
  }
  return receipts
}

function result(p: Plan, project: EditProject, receipts: EditProjectReceipt[], duplicate: boolean): ShotAssemblyResult {
  const resultingRevision = receipts.at(-1)!.resultingRevision
  return { editProjectId: project.id, operationId: p.input.operationId, resultingRevision, duplicate,
    current: project.revision === resultingRevision, receipts }
}

/** One native CAS per command, never a direct file write. A lost reply resumes
 * the same chain; no command rebases onto a newer user revision. */
export async function assembleShots(request: ShotAssemblyCommand, ports: ShotAssemblyPorts): Promise<ShotAssemblyResult> {
  const p = plan(structuredClone(request), ports.binding)
  if (p.fill) await committed(plan(p.base, ports.binding), ports)
  const imported = await ports.projects.mutateAssets(p.batch, p.fingerprint, authorize(ports), project => prepare(p, ports, project))
  if (!imported) throw conflict()
  let { project, duplicate } = imported
  const receipts = [imported.receipt]
  if (project.revision > p.commands.at(-1)!.expectedRevision) return result(p, project, await committed(p, ports), true)
  const starts = layout(p, project.assets ?? [])
  const trackId = track(project).id
  if (duplicate) await checkAdoptions(p, ports)
  for (const [i, command] of p.commands.entries()) {
    const { slot, original } = p.placements[i]!
    ports.authorize?.()
    const placed = await ports.projects.apply({ ...command, type: 'timeline', edit: { kind: 'place', mode: 'move',
      trackId, assetId: original.contentId, startMs: starts.get(slot)! } })
    project = placed.project
    duplicate &&= placed.duplicate
    receipts.push(placed.receipt)
  }
  return result(p, project, receipts, duplicate)
}

/** Only undo this contiguous group at the top of the native stack. A retry
 * replays the same undo IDs, never a fresh pop of the user's preceding edit. */
export async function undoShotAssembly(request: ShotAssemblyCommand, ports: ShotAssemblyPorts): Promise<ShotAssemblyResult> {
  const p = plan(structuredClone(request), ports.binding)
  const prior = await committed(p, ports)
  const receipts: EditProjectReceipt[] = []
  let duplicate = true
  const steps = prior.slice(p.added ? 0 : 1).reverse()
  for (const [i, step] of steps.entries()) {
    ports.authorize?.()
    const undone = await ports.projects.apply({ type: 'undo', editProjectId: p.base.editProjectId,
      operationId: `${p.key}:undo:${step.resultingRevision}`, expectedRevision: prior.at(-1)!.resultingRevision + i })
    receipts.push(undone.receipt)
    duplicate &&= undone.duplicate
    if (i === steps.length - 1) return result(p, undone.project, receipts, duplicate)
  }
  throw conflict()
}
