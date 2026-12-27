import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  createPrimaryWorkflow,
  storyboardShotHandle,
  validateWorkflowDocument,
  type WorkflowDocument,
  workflowFrameInputEdge,
} from '@hoodmagic/video-core'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import {
  parseStoryboardColumn,
  parseStoryboardDefaults,
  parseStoryboardDraft,
  parseStoryboardValue,
  validateStoryboardValue,
} from '../../../shared/workbench/storyboardValidation'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { SqliteStoryboardDocuments } from '../../workbench/storyboard/SqliteStoryboardDocuments'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { type LegacySource, preflightLegacyProjects } from './legacyProjectPreflight'
import { isGrantedLegacyProfile } from './LegacyAccess'
import { checkStandaloneBoardOwner, standaloneBoard } from './LegacyStandalone'

const tmp = fileURLToPath(new URL('../../../../../../tmp', import.meta.url))
const fixtures = join(tmp, 'project-canvas')
const unsafe = () => new Error('Unsafe legacy board source path or link.')
const changed = () => new Error('Legacy board source changed during collection.')
const ownership = () => new Error('Missing or ambiguous legacy board ownership.')
const unsupported = () => new Error('Unsupported or incomplete legacy board or storyboard.')

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

// Preflight reads every canvas to detect shared books, not just the requested project's files.
// Main grants one offline directory. Tests use an independent fixture root.
async function inspect({ profile, databasePath, data }: LegacySource, boardIds?: ReadonlySet<string>) {
  const granted = isGrantedLegacyProfile(profile)
  if (
    resolve(profile) !== profile ||
    (granted ? databasePath !== join(profile, 'generation-storage', 'generation-runtime.sqlite') :
      dirname(profile) !== fixtures || !/^legacy-[a-zA-Z0-9_-]+$/u.test(basename(profile)) ||
      databasePath !== join(profile, 'generation.sqlite'))
  )
    throw unsafe()
  const directory = join(profile, 'workflows')
  const files = new Map<string, string>()
  const canvases = data.workspaceItems.filter((item) => item.kind === 'canvas')
  for (const path of [...(granted ? [] : [tmp, fixtures]), profile, ...(canvases.some(c=>!boardIds || boardIds.has(c.id)) ? [directory] : [])]) {
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink() || relative(path, await realpath(path))) throw unsafe()
  }
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = await lstat(databasePath + suffix).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (sidecar) throw new Error('Legacy boards require an offline, checkpointed database.')
  }
  const check = async (path: string, limit: number) => {
    const file = await lstat(path, { bigint: true })
    if (!file.isFile() || file.nlink !== 1n || file.size > limit || relative(path, await realpath(path))) throw unsafe()
    files.set(path, stamp(file))
  }
  await check(databasePath, 128 * 1024 * 1024)
  const owners = new Set<string>()
  const workspaceIds = new Set(data.workspaceItems.map((item) => item.id))
  for (const { id, workflowOwnerId: owner } of canvases) {
    if (owner !== id && workspaceIds.has(owner)) throw ownership()
    if (!owner || owner.trim() !== owner || /[\\/]/u.test(owner) || owner === '.' || owner === '..') throw unsafe()
    const path = getWorkflowFilePath(directory, createPrimaryWorkflow(owner).id)
    if (dirname(path) !== directory || owners.has(path.toLowerCase())) throw ownership()
    owners.add(path.toLowerCase())
    if (boardIds && !boardIds.has(id)) continue
    await check(path, PROJECT_CONTAINER_LIMITS.jsonBytes)
  }
  return files
}

const stamp = (info: import('node:fs').BigIntStats) =>
  [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')

async function originalGraph(path: string, proof: string | undefined, workflowId: string, owner: string) {
  if (!proof) throw unsafe()
  const file = await open(path, 'r')
  try {
    if (stamp(await file.stat({ bigint: true })) !== proof) throw changed()
    const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.readFile()))
    if (stamp(await file.stat({ bigint: true })) !== proof) throw changed()
    // Archive sanitization can move dangling edges or wrap unknown nodes. Never return that substitute.
    if (!validateWorkflowDocument(raw).ok) throw unsupported()
    const graph = raw as WorkflowDocument
    if (graph.id !== workflowId || graph.projectId !== owner) throw ownership()
    if (graph.archivedEdges?.length) throw unsupported()
    return graph
  } finally {
    await file.close()
  }
}

// Read the original native document, not a portable export (which rewrites model bindings and defaults).
function readBook(store: SqliteStoryboardDocuments, id: string) {
  const document = store.get(id)
  const { book, rows, columns, cells } = document
  if (
    book.bookId !== id ||
    book.deletedAt ||
    cells.length !== rows.length * columns.length ||
    [...rows, ...columns, ...cells].some((item) => item.bookId !== id)
  )
    throw unsupported()
  parseStoryboardDefaults(book.defaults)
  const rowIds = new Set(rows.map((row) => row.rowId))
  const byColumn = new Map(columns.map((column) => [column.columnId, column]))
  const cellIds = new Set(cells.map((cell) => cell.cellId))
  for (const { title, kind, binding, options } of columns) parseStoryboardColumn({ title, kind, binding, options })
  const ownsVersion = store.db.prepare('SELECT 1 FROM storyboard_cell_versions WHERE id=? AND cell_id=?')
  for (const cell of cells) {
    const column = byColumn.get(cell.columnId)
    if (!column || !rowIds.has(cell.rowId)) throw unsupported()
    const value = parseStoryboardValue(cell.value)
    if (column.kind === 'linked_outputs') {
      if (value.kind !== 'empty') throw unsupported()
    } else validateStoryboardValue(column, value)
    if ((value.kind === 'media' || value.kind === 'motion') && value.slots.length) throw unsupported()
    if (cell.currentValueVersionId && !ownsVersion.get(cell.currentValueVersionId, cell.cellId)) throw unsupported()
  }
  for (const raw of [...cells.map((cell) => cell.draft), ...columns.map((column) => column.generationDefaults)]) {
    const draft = parseStoryboardDraft(raw)
    if (
      draft.mediaSelections.length ||
      draft.contextSelections.some((key) => !cellIds.has(key)) ||
      draft.references?.some(({ source }) => source.kind !== 'storyboard_context' || !cellIds.has(source.cellId))
    )
      throw unsupported()
  }
  return document
}

function checkGraph(db: DatabaseSync, graph: WorkflowDocument, books: ReadonlyMap<string, StoryboardDocument>) {
  const pinned = db.prepare(`SELECT 1 FROM artifacts a JOIN generation_runs r ON r.id=a.run_id
    WHERE a.workflow_id=? AND a.node_id=? AND a.run_id=? AND a.id=? AND r.workflow_id=a.workflow_id AND r.node_id=a.node_id`)
  const checkPin = (nodeId: string, binding: { runId: string; artifactId: string }) => {
    if (!pinned.get(graph.id, nodeId, binding.runId, binding.artifactId)) throw ownership()
  }
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const rows = new Map<string, Set<string>>()
  for (const node of graph.nodes) {
    if (
      ('importedSelection' in node && node.importedSelection) ||
      [
        'director_scene',
        'animation_source',
        'edit_sequence',
        'imported_result',
        'local_media_recipe',
      ].includes(node.type)
    )
      throw unsupported()
    if (node.type === 'storyboard_source') {
      const { bookId, rowScope } = node.data
      const book = books.get(bookId)
      if (!book) throw ownership()
      const ids = new Set(book.rows.map((row) => row.rowId))
      if (rowScope.kind === 'selected' && rowScope.rowIds.some((id) => !ids.has(id))) throw unsupported()
      rows.set(node.id, rowScope.kind === 'all' ? ids : new Set(rowScope.rowIds))
    }
    if (node.type !== 'video_generation') continue
    for (const [order, slot] of (node.data.frameInputs?.slots ?? []).entries()) {
      // Check the selected edge but retain the original candidates, orders and exact slot metadata.
      workflowFrameInputEdge(graph, node, slot, order)
      if (slot.source.kind === 'imported') throw unsupported()
      if (slot.source.kind === 'generation_artifact') checkPin(slot.sourceNodeId, slot.source)
    }
    const primary = node.data.primarySource
    if (primary?.kind === 'video_task') throw unsupported()
    if (primary?.kind === 'generation_artifact') {
      if (!node.data.primarySourceNodeId || !nodes.has(node.data.primarySourceNodeId)) throw ownership()
      checkPin(node.data.primarySourceNodeId, primary)
    }
    const input = node.data.storyboardInput
    if (input?.retainedSnapshotId) throw unsupported()
    if (input?.source) {
      const binding = graph.edges.find(
        (edge) => edge.targetNodeId === node.id && edge.targetHandle === 'shotInput',
      )?.binding
      if (
        binding?.mode !== 'storyboard_row' ||
        binding.bookId !== input.source.bookId ||
        binding.rowId !== input.source.rowId
      )
        throw ownership()
    }
  }
  for (const edge of graph.edges) {
    const source = nodes.get(edge.sourceNodeId),
      binding = edge.binding
    if (binding && binding.sourceNodeId !== edge.sourceNodeId) throw ownership()
    if (binding?.mode === 'imported') throw unsupported()
    if (binding?.mode === 'pinned') checkPin(edge.sourceNodeId, binding)
    if (
      binding?.mode === 'storyboard_row' ||
      edge.targetHandle === 'shotInput' ||
      source?.type === 'storyboard_source'
    ) {
      if (
        source?.type !== 'storyboard_source' ||
        binding?.mode !== 'storyboard_row' ||
        binding.bookId !== source.data.bookId ||
        edge.targetHandle !== 'shotInput' ||
        edge.sourceHandle !== storyboardShotHandle(binding.rowId) ||
        !rows.get(source.id)?.has(binding.rowId)
      )
        throw ownership()
    }
  }
}

export type LegacyBoards = Readonly<{
  projectId: string
  boards: readonly Readonly<{
    workspaceItemId: string
    title: string
    workflowOwnerId: string
    workflowId: string
    workflow: WorkflowDocument
    bookIds: readonly string[]
    videos: ReadonlyArray<Awaited<ReturnType<typeof preflightLegacyProjects>>['boards'][number]['videos'][number]>
  }>[]
  books: readonly StoryboardDocument[]
  /** Fingerprint of this projection, not the whole migration ledger's source revision. */
  sourceRevision: string
}>

// A standalone storyboard can travel with a board only when that one board
// accounts for every root and no project has a live link to the book.
export async function independentBookConflicts(source: LegacySource, boardId: string, books: ReadonlySet<string>) {
  if (!books.size) return []
  const before = await inspect(source)
  const report = await preflightLegacyProjects(source)
  const after = await inspect(source)
  if (before.size !== after.size || [...before].some(([path, proof]) => after.get(path) !== proof)) throw changed()
  return [...books].filter(id => {
    const book = report.books.find(b => b.id === id)
    return !book || book.policy !== 'independent' || book.projectIds.length !== 0 || book.boardIds.length !== 1 || book.boardIds[0] !== boardId
  })
}

/** Main-only read. No workflow repository, initialization, write-back or execution authority. */
export async function readLegacyBoards(source: LegacySource, projectId: string, boardIds?: ReadonlySet<string>): Promise<LegacyBoards> {
  const { profile, databasePath } = source
  const { workspaceItems, tasks, imageTasks, imageArtifacts } = source.data
  const data = structuredClone({ workspaceItems, tasks, imageTasks, imageArtifacts })
  const independent = standaloneBoard(data,projectId)
  // Reading an unrelated broken sibling is unnecessary unless a shared book
  // needs attribution. Workflow identity collisions are checked before scoping.
  let snapshot = { profile, databasePath, data: independent ? { ...data, workspaceItems: [independent] } : data }
  if (independent && boardIds) throw ownership()
  let files = await inspect(snapshot, boardIds)
  let report = await preflightLegacyProjects(snapshot, boardIds)
  if (independent && report.boards.some(board => board.books.length)) {
    snapshot = { profile, databasePath, data }
    files = await inspect(snapshot)
    report = await preflightLegacyProjects(snapshot)
  }
  if (!independent && !report.projects.includes(projectId)) throw new Error('Unknown legacy project.')
  const uri = pathToFileURL(databasePath)
  uri.search = 'immutable=1&mode=ro'
  const db = new DatabaseSync(uri.href, { readOnly: true })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN')
    if (independent) checkStandaloneBoardOwner(db, projectId, independent)
    else if (!db.prepare(`SELECT 1 FROM creative_project WHERE id=? AND value_json->>'lifecycle'='active'`).get(projectId))
      throw ownership()
    // An omitted sibling could hide a second owner of an otherwise eligible book.
    const canvasTasks = db
      .prepare(`SELECT project_id, value_json->>'workspaceItemId' AS item, value_json->>'phase' AS phase
      FROM creative_task WHERE value_json->>'taskKind'='canvas' ORDER BY id`)
      .all()
    const roots = new Set(snapshot.data.workspaceItems.filter(item=>item.kind==='canvas').map(item=>item.id))
    const selected = report.boards.filter(
      (board) => independent ? board.id === independent.id && board.destination.kind === 'independent'
        : board.destination.kind === 'project' && board.destination.projectId === projectId,
    )
    const ids = new Set(selected.map((board) => board.id))
    if (boardIds && (ids.size!==boardIds.size || [...ids].some(id=>!boardIds.has(id)))) throw ownership()
    if (independent && !ids.delete(independent.id)) throw ownership()
    for (const task of canvasTasks) {
      if (task.phase === 'deleted') continue
      if (independent && !selected.some(board => board.books.length)) continue
      if (typeof task.item !== 'string' || !roots.delete(task.item)) throw ownership()
      if (task.project_id === projectId && (task.phase !== 'committed' || !ids.delete(task.item))) throw ownership()
    }
    if (ids.size) throw ownership()
    const required = new Set(selected.flatMap((board) => board.books))
    for (const link of db
      .prepare(`SELECT value_json->>'objectId' AS id FROM creative_link WHERE project_id=?
      AND value_json->>'objectKind' IN ('storyboard','storyboard_book') AND value_json->>'unlinkedAt' IS NULL`)
      .all(projectId))
      required.add(String(link.id))
    const store = new SqliteStoryboardDocuments(db, () => {
      throw unsupported()
    })
    if (boardIds && required.size) throw ownership()
    const documents = new Map<string, StoryboardDocument>()
    for (const book of report.books) {
      if (!required.delete(book.id)) continue
      if (independent ? book.policy !== 'independent' || book.projectIds.length > 0 || book.boardIds.length !== 1 || book.boardIds[0] !== independent.id
        : book.policy !== 'project' || book.projectIds.length !== 1 || book.projectIds[0] !== projectId)
        throw ownership()
      documents.set(book.id, readBook(store, book.id))
    }
    if (required.size) throw ownership()
    const conflictingScope = db.prepare(`SELECT 1 FROM generation_execution_scopes
      WHERE (id = ? OR workspace_item_id = ?)
        AND (kind <> 'canvas' OR id <> ? OR workspace_item_id IS NOT ? OR deleted_at IS NOT NULL)`)
    const conflictingTask = db.prepare(`SELECT 1 FROM creative_task WHERE value_json->>'workspaceItemId'=?`)
    const boards = []
    for (const board of selected) {
      const item = data.workspaceItems.find((item) => item.id === board.id)
      if (item?.kind !== 'canvas' || item.workflowOwnerId !== board.ownerId) throw ownership()
      if (
        (board.id !== board.ownerId && conflictingTask.get(board.ownerId)) ||
        conflictingScope.get(board.workflowId, board.id, board.workflowId, board.id)
      )
        throw ownership()
      const path = getWorkflowFilePath(join(profile, 'workflows'), board.workflowId)
      const workflow = await originalGraph(path, files.get(path), board.workflowId, board.ownerId)
      const boundBooks = workflow.nodes.flatMap((node) => (node.type === 'storyboard_source' ? [node.data.bookId] : []))
      if (workbenchFingerprint(boundBooks) !== workbenchFingerprint(board.books)) throw changed()
      checkGraph(db, workflow, documents)
      boards.push({
        workspaceItemId: item.id,
        title: item.title,
        workflowOwnerId: board.ownerId,
        workflowId: board.workflowId,
        workflow,
        bookIds: [...new Set(board.books)],
        videos: board.videos,
      })
    }
    const current = await inspect(snapshot, boardIds)
    if (
      [...files].some(([path, proof]) => current.get(path) !== proof) ||
      source.profile !== profile ||
      source.databasePath !== databasePath ||
      workbenchFingerprint(source.data.workspaceItems) !== workbenchFingerprint(data.workspaceItems)
    )
      throw changed()
    const books = [...documents.values()]
    const sourceRevision = workbenchFingerprint({ projectId, boards, books })
    return freeze({ projectId, boards, books, sourceRevision } as const)
  } finally {
    db.close()
  }
}
