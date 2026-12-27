import { checkDeliveries, readDeliveries, saveDeliveries } from '../../editProjects/EditDeliveries'
import { editLibraryFingerprint } from '../../editProjects/EditLibraryFingerprint'
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { StoredProject } from '../../editProjects/EditProjectService'
import { atomicPublishFileIfAbsent, atomicWriteJson, serializeJsonPathOperation } from '../../persistence/atomicJson'
import type { WorkflowRepository } from '../../workflows/workflowRepository'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import { check, editBoards, inspectEdits, type EditBoard, type ProjectFileEdits } from './ProjectFileEditsValidation'

export { withProjectFileEditCapture } from '../../editProjects/EditProjectCapture'
export { bindProjectFileEditBoard, remapProjectFileEdits } from './ProjectFileEditsIdentity'
export type { ProjectFileEdits }

const indexPath = (directory: string) => join(directory, 'edit-projects', 'projects.json')
const backupName = (p: StoredProject) => `${p.id}-r${p.revision}.json`
const stat = (path: string) => lstat(path).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e })

// Read the raw store, not list(): pending links must fail a checkpoint, never
// recover, drop a standalone document or mutate the source during inspection.
async function readEdits(path: string) {
  const root = dirname(path), folder = join(root, 'legacy-backups')
  const parent = await stat(root), directory = await stat(folder)
  check((!parent || parent.isDirectory()) && (!directory || directory.isDirectory()))
  let budget = PROJECT_CONTAINER_LIMITS.jsonBytes * 4
  const read = async (file: string) => {
    const info = await stat(file)
    check(info && info.isFile() && info.size <= budget)
    budget -= info.size
    const bytes = await readFile(file)
    check(bytes.length === info.size)
    return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes)) as unknown
  }
  const store = await stat(path) ? await read(path) : { version: 1, projects: [] }
  check(isRecord(store) && hasExactKeys(store, ['version','projects']) && store.version === 1 && Array.isArray(store.projects) && store.projects.length <= 1000)
  const backups: StoredProject[] = []
  if (directory) {
    const names = await readdir(folder)
    check(names.length <= 1000)
    for (const name of names.sort()) {
      check(/^edit-[a-f0-9]{64}-r\d+\.json$/u.test(name))
      const backup = await read(join(folder, name)) as StoredProject
      check(isRecord(backup) && backupName(backup) === name)
      // A purge may have committed before its old sequence backup was unlinked.
      if (store.projects.some(p => p.id === backup.id)) backups.push(backup)
    }
  }
  const deliveries = await readDeliveries(dirname(root))
  return { projects: store.projects as StoredProject[], backups, deliveries }
}

export function projectFileEditsRevision(directory: string): Promise<string> {
  const path = indexPath(directory)
  return serializeJsonPathOperation(path, async () => createHash('sha256').update(JSON.stringify(await readEdits(path))).digest('hex'))
}

function bounded(edits: ProjectFileEdits) {
  check(Buffer.byteLength(JSON.stringify(edits)) + 1 <= PROJECT_CONTAINER_LIMITS.jsonBytes)
  return edits
}

export function collectProjectFileEdits(directory: string, workflows: readonly WorkflowDocument[]): Promise<ProjectFileEdits> {
  const path = indexPath(directory)
  return serializeJsonPathOperation(path, async () => {
    const { projects, backups, deliveries } = await readEdits(path)
    // Pre-digest local references are normalized in this private copy only.
    // The on-disk operation and any immutable backup remain untouched.
    for (const project of [...projects, ...backups]) for (const operation of project.operations) {
      operation.fingerprint = editLibraryFingerprint(operation.fingerprint)
    }
    // Upgrade backups are immutable. Retire their old alias only in the
    // portable copy, and only when the live document records that exact link.
    for (const backup of backups) if (backup.canvas) {
      const current = projects.find(p => p.id === backup.id)
      const previous = current?.formerCanvases
      if (!previous?.some(c => same(c, backup.canvas)) || same(current?.canvas, backup.canvas)) continue
      const { canvas, ...snapshot } = backup
      backups[backups.indexOf(backup)] = { ...snapshot, formerCanvases: [...(snapshot.formerCanvases ?? []), canvas] }
    }
    return withDeliveries(inspectEdits(projects, backups, editBoards(workflows)), deliveries.filter(d=>projects.some(p=>p.id===d.editProjectId)))
  })
}

function withDeliveries(edits: ProjectFileEdits, items: unknown) {
  if (items === undefined) return bounded(edits)
  checkDeliveries(items, edits.projects)
  if (!items.length) return bounded(edits)
  const ids = new Set([...edits.originals, ...items].map(o => o.contentId))
  return bounded({...edits, deliveries: items, originals: [...ids].sort().map(contentId=>({contentId}))})
}

function parse(value: unknown, boards: ReadonlyMap<string, EditBoard>): ProjectFileEdits {
  if (value === undefined) return inspectEdits([], [], boards)
  check(isRecord(value) && hasExactKeys(value, ['version','projects','backups','originals'],['deliveries']) && value.version === 2 &&
    Array.isArray(value.projects) && Array.isArray(value.backups))
  const edits = withDeliveries(inspectEdits(value.projects, value.backups, boards), value.deliveries)
  check(same(value.originals, edits.originals))
  return bounded(edits)
}

export function validateProjectFileEdits(value: unknown, boards: ReadonlyMap<string, PortableProjectBundle>,
  originals: readonly { contentId: string; sha256: string; sizeBytes: number }[] = []): ProjectFileEdits {
  const graph = new Map<string, EditBoard>()
  for (const [owner, board] of boards) graph.set(owner, { ...board.canvas, materials: board.materials })
  const edits = parse(value, graph)
  const blobs = new Map(originals.map(o => [o.contentId, o]))
  check(blobs.size === originals.length)
  for (const { contentId } of edits.originals) {
    const original = blobs.get(contentId)
    check(original && original.sha256 === contentId.split('.')[0] && Number.isSafeInteger(original.sizeBytes) && original.sizeBytes > 0)
  }
  return edits
}

type EditGraph = Pick<WorkflowRepository, 'getWorkflow' | 'adoptEditProject'>

/** Call after verified originals and boards have been installed, before publishing
 * the private domain. Graph commands strip aliases; restore those links through
 * the repository, never by replacing a live workflow or adopting its snapshot. */
export async function restoreProjectFileEdits(directory: string, input: ProjectFileEdits, resume: boolean, graph?: EditGraph): Promise<void> {
  const edits = structuredClone(input)
  check(edits?.version === 2 && Array.isArray(edits.projects) && edits.projects.length <= 1000)
  const workflows = new Map<string, WorkflowDocument>()
  for (const p of edits.projects) for (const ref of [...(p?.formerCanvases ?? []), p?.canvas]) {
    if (!ref) continue
    const { workflowId, workflowOwnerId } = ref
    check(graph && typeof workflowOwnerId === 'string' && /^[a-zA-Z0-9_-]{1,150}$/u.test(workflowOwnerId) && workflowId === createPrimaryWorkflow(workflowOwnerId).id)
    if (!workflows.has(workflowId)) workflows.set(workflowId, await graph.getWorkflow(workflowId))
  }
  const boards = editBoards([...workflows.values()])
  for (const [owner, board] of boards) {
    const nodes = board.nodes.map(node => {
      if (node.type !== 'edit_sequence') return node
      const project = edits.projects.find(p => p.canvas?.workflowOwnerId === owner && p.canvas.nodeId === node.id)
      if (!project && !node.data.editProjectId) return node // parse() requires an exact historical shell
      check(project && (!node.data.editProjectId || resume && node.data.editProjectId === project.id))
      return { ...node, data: { ...node.data, editProjectId: project.id } }
    })
    boards.set(owner, { ...board, nodes })
  }
  parse(edits, boards)
  const path = indexPath(directory), folder = join(dirname(path), 'legacy-backups')
  await serializeJsonPathOperation(path, async () => {
    const current = await readEdits(path)
    if (current.projects.length || current.backups.length) {
      check(resume && (!current.projects.length || same(current.projects, edits.projects)) &&
        current.backups.every(b => edits.backups.some(item => same(b, item))))
    }
    check(!current.deliveries.length || resume && same(current.deliveries, edits.deliveries))
    if (!edits.projects.length) return
    await mkdir(dirname(path), { recursive: true })
    if (edits.backups.length) await mkdir(folder, { recursive: true })
    for (const backup of edits.backups) {
      if (current.backups.some(b => b.id === backup.id)) continue
      check(await atomicPublishFileIfAbsent(join(folder, backupName(backup)), Buffer.from(JSON.stringify(backup, null, 2))) === 'published')
    }
    if (!current.projects.length) await atomicWriteJson(path, { version: 1, projects: edits.projects })
    if (edits.deliveries) await saveDeliveries(directory, edits.deliveries, true)
  })
  // Do not hold the project lock across graph writes: normal adoption takes
  // those locks in the opposite order. More than one node may share a board.
  for (const p of edits.projects) if (p.canvas) {
    const { workflowId, workflowOwnerId, nodeId } = p.canvas
    const expected = workflows.get(workflowId)!
    const previous = expected.nodes.find(n => n.id === nodeId)
    const linked = await graph!.adoptEditProject({ workflowId, nodeId, expectedGraphRevision: expected.revision }, async (workflow, node) => {
      check(workflow.projectId === workflowOwnerId && same(previous, node))
      return p.id
    })
    check(linked === p.id)
    if (previous?.type === 'edit_sequence' && !previous.data.editProjectId)
      workflows.set(workflowId, { ...expected, revision: expected.revision + 1 })
  }
}
