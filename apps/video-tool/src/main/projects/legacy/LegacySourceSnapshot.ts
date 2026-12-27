import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { generationOwnerForExecution } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, sanitizeWorkflowArchiveDocument } from '@hoodmagic/video-core'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../../images/validateImageBinary'
import { probeLocalVideoFile } from '../../videos/LocalVideoMediaService'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { pathInside, PROJECT_CONTAINER_LIMITS, projectContainerPath } from '../../workbench/projects/ProjectContainerPaths'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import type { LegacySource } from './legacyProjectPreflight'
import { isGrantedLegacyProfile } from './LegacyAccess'
import { checkStandaloneBoardOwner, checkStandaloneOwner, standaloneBoard, standaloneChat } from './LegacyStandalone'
import { collectLegacyWorkflowMedia } from './LegacyWorkflow'
import { collectLegacyChatOutputs } from './LegacyHistoryMedia'
import { legacyCaptureDetails } from './LegacyCaptureDetails'
import { independentBookConflicts } from './LegacyBoards'

// Outside the fixture tree an offline profile needs a Main-owned picker grant.
const tmp = fileURLToPath(new URL('../../../../../../tmp', import.meta.url))
const fixtures = join(tmp, 'project-canvas')
const changed = () => new Error('Legacy source changed during capture. Collect a new snapshot.')
const unsafe = () => new Error('Unsafe legacy source path or link outside the selected profile.')
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const stamp = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
type Issue = Readonly<{ id: string; reason: string }>

async function offline(databasePath: string) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = await lstat(databasePath + suffix).catch(error => {
      if (!missing(error)) throw error
    })
    if (sidecar) throw new Error('Legacy snapshot requires an offline, checkpointed database without WAL or journals.')
  }
}

// Check every component before opening: realpath alone would follow a junction.
async function inspect(profile: string, path: string) {
  if (resolve(path) !== path || !pathInside(profile, path)) throw unsafe()
  const parts = relative(profile, path).split(sep)
  projectContainerPath(parts.join('/'))
  const directories = isGrantedLegacyProfile(profile) ? [profile] : [tmp, fixtures, profile]
  for (const part of parts.slice(0, -1)) directories.push(join(directories.at(-1)!, part))
  for (const dir of directories) {
    const info = await lstat(dir)
    if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe()
  }
  const info = await lstat(path, { bigint: true })
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || relative(path, await realpath(path))) throw unsafe()
  return info
}

/** Keep the raw file proofs private. Recheck bytes as well as inode/timestamps;
 * in particular an offline SQLite connection cannot observe changes via WAL. */
function frozenFiles(profile: string) {
  const proofs = new Map<string, { limit: number; proof: string }>()
  async function read(path: string, limit: number) {
    const info = await inspect(profile, path)
    if (info.size > BigInt(limit)) throw new Error('Legacy source file exceeds the snapshot limit.')
    const file = await open(path, 'r')
    try {
      const before = stamp(info)
      if (stamp(await file.stat({ bigint: true })) !== before) throw changed()
      const bytes = await file.readFile()
      if (BigInt(bytes.length) !== info.size || stamp(await file.stat({ bigint: true })) !== before) throw changed()
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const proof = `${before}:${sha256}`
      const prior = proofs.get(path)
      if (prior && prior.proof !== proof) throw changed()
      proofs.set(path, { limit, proof })
      return { bytes, sha256 }
    } finally { await file.close() }
  }
  return { read, verify: async () => {
    for (const [path, { limit }] of [...proofs].reverse()) await read(path, limit)
  } }
}

function projectIndex(db: DatabaseSync, projectId: string, selection?: LegacySource['data']['workspaceItems'][number]) {
  if (selection) {
    if (selection.kind === 'canvas') checkStandaloneBoardOwner(db, projectId, selection)
    else checkStandaloneOwner(db, projectId, selection.id)
    return { project: { id: projectId }, tasks: [{ item: selection.id, kind: selection.kind, phase: 'committed' }], links: [], records: [] }
  }
  const project = db.prepare('SELECT * FROM creative_project WHERE id=?').get(projectId)
  if (!project) throw new Error('Unknown legacy project.')
  const rows = (table: string) => db.prepare(`SELECT * FROM creative_${table} WHERE project_id=? ORDER BY id`).all(projectId)
  const tasks = db.prepare(`SELECT *, value_json->>'workspaceItemId' AS item, value_json->>'taskKind' AS kind,
    value_json->>'phase' AS phase FROM creative_task WHERE project_id=? ORDER BY id`).all(projectId)
  const links = db.prepare(`SELECT value_json->>'objectId' AS book, value_json->>'access' AS access FROM creative_link
    WHERE project_id=? AND value_json->>'objectKind' IN ('storyboard','storyboard_book') AND value_json->>'unlinkedAt' IS NULL ORDER BY id`).all(projectId)
  const records = ['workspace', 'session', 'link', 'document', 'work', 'operation', 'settings', 'continuation', 'observation'].map(rows)
  return { project, tasks, links, records }
}

// Keep the source identity and a binding proof in the local ledger. No request,
// endpoint, account or provider task ID travels in the portable document.
function ledgerEntry(kind: 'run' | 'video' | 'image', id: string, status: string, owner: unknown, binding?: unknown) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,255}$/u.test(id)) throw new Error('Invalid legacy task identity.')
  const bound = !!binding
  const action = ['submitting', 'submission_unknown', 'unknown', 'interrupted'].includes(status) ? 'unknown-no-retry'
    : bound ? 'reconcile-original' : ['accepted','preparing','prepared','queued'].includes(status) ? 'do-not-submit' : 'unknown-no-retry'
  return Object.freeze({ kind, id, status, bound, action, identity: workbenchFingerprint([kind, id, owner]),
    ...(binding ? { bindingProof: workbenchFingerprint(binding) } : {}) })
}
const settled = (status: string) => ['succeeded', 'failed', 'cancelled', 'expired'].includes(status)

// Hash only the selected project's rows. A sibling's committed edit between
// captures must not change this project's revision in the shared legacy DB.
function history(db: DatabaseSync, roots: Map<string, string>, workflows: Map<string, string>, books: Set<string>, issues: Issue[]) {
  const ids = JSON.stringify([...roots.keys()]), bookIds = JSON.stringify([...books])
  const byId = (sql: string, keys: string) => db.prepare(`${sql} IN (SELECT value FROM json_each(?)) ORDER BY 1,2`).all(keys)
  const chatIds = JSON.stringify([...roots].filter(([, kind]) => kind === 'chat').map(([id]) => id))
  const chat = ['chat_text_drafts', 'chat_text_messages'].map(table => byId(`SELECT * FROM ${table} WHERE workspace_item_id`, chatIds))
  const texts = byId('SELECT v.* FROM chat_text_versions v JOIN chat_text_messages m ON m.id=v.message_id WHERE m.workspace_item_id', chatIds)
  const audioDrafts = byId('SELECT d.*,s.workspace_item_id AS owner,s.kind,s.deleted_at FROM chat_audio_drafts d LEFT JOIN generation_execution_scopes s ON s.id=d.execution_scope_id WHERE d.workspace_item_id', chatIds)
  for (const draft of audioDrafts) if (draft.owner !== draft.workspace_item_id || draft.kind !== 'chat' || draft.deleted_at) {
    issues.push({ id: String(draft.workspace_item_id), reason: 'unresolved-audio-draft' })
  }
  const audioMessages = byId('SELECT * FROM chat_audio_messages WHERE deleted_at IS NULL AND workspace_item_id', chatIds)
  const textOutputs = byId('SELECT o.* FROM chat_text_generation_outputs o JOIN chat_text_messages m ON m.id=o.message_id WHERE m.deleted_at IS NULL AND m.workspace_item_id', chatIds)
  const boundBooks = byId('SELECT * FROM storyboard_books WHERE deleted_at IS NULL AND id', bookIds)
  for (const id of books) if (!boundBooks.some(row => row.id === id)) issues.push({ id, reason: 'missing-book' })
  const sheets = ['columns', 'rows', 'cells', 'commands', 'checkpoints', 'shot_snapshots', 'generation_requests']
    .map(table => byId(`SELECT * FROM storyboard_${table} WHERE book_id`, bookIds))
  const versions = byId('SELECT v.* FROM storyboard_cell_versions v JOIN storyboard_cells c ON v.cell_id=c.id WHERE c.book_id', bookIds)
  const scopes = db.prepare(`SELECT * FROM generation_execution_scopes WHERE workspace_item_id IN (SELECT value FROM json_each(?))
    OR book_id IN (SELECT value FROM json_each(?)) OR id IN (SELECT value FROM json_each(?)) ORDER BY id`)
    .all(ids, bookIds, JSON.stringify([...workflows.keys()]))
  const scopeIds = JSON.stringify([...new Set([...workflows.keys(), ...scopes.map(s => String(s.id))])])
  const runs = byId('SELECT * FROM generation_runs WHERE workflow_id', scopeIds)
  const bindings = byId('SELECT * FROM provider_bindings WHERE workflow_id', scopeIds)
  const candidates = ['artifacts', 'run_artifact_refs', 'selections', 'command_claims'].map(table => byId(`SELECT * FROM ${table} WHERE workflow_id`, scopeIds))
  const pending = []
  for (const run of runs) {
    const workflowId = String(run.workflow_id), id = String(run.id), scope = scopes.find(s => s.id === workflowId)
    const owner = generationOwnerForExecution(JSON.parse(String(run.owner_json)), { workflowId, nodeId: String(run.node_id) })
    if (!scope || scope.deleted_at || owner.kind !== scope.kind || (owner.kind === 'storyboard'
      ? scope.book_id !== owner.bookId || !books.has(owner.bookId)
      : scope.workspace_item_id !== owner.workspaceItemId || roots.get(owner.workspaceItemId) !== owner.kind ||
        (owner.kind === 'canvas' && workflows.get(workflowId) !== owner.workspaceItemId))) throw new Error('Conflicting legacy run owner.')
    const status = String(run.status)
    if (!settled(status)) pending.push(ledgerEntry('run', id, status, [owner, run.command_id, run.command_fingerprint], bindings.find(b => b.run_id === id)))
  }
  return { pending, generationRuns: runs.length, digest: workbenchFingerprint({ chat, texts, audioDrafts, audioMessages,
    textOutputs, boundBooks, sheets, versions, scopes, runs, bindings, candidates }) }
}

function dataIndex({ workspaceItems, tasks, imageTasks, imageArtifacts, assetCache }: LegacySource['data']) {
  return { workspaceItems, tasks, imageTasks, imageArtifacts, ...(assetCache ? { assetCache } : {}) }
}

/** Read-only proof for a selected source. This grants no execution authority. */
export async function captureLegacySource(source: LegacySource, projectId: string) {
  const { profile, databasePath } = source
  if (resolve(profile) !== profile || (isGrantedLegacyProfile(profile) ? databasePath !== join(profile, 'generation-storage', 'generation-runtime.sqlite')
    : dirname(profile) !== fixtures || !/^legacy-[a-zA-Z0-9_-]+$/u.test(basename(profile)) || databasePath !== join(profile, 'generation.sqlite'))) throw unsafe()
  const data = structuredClone(dataIndex(source.data)), initialData = workbenchFingerprint(data)
  const files = frozenFiles(profile), issues: Issue[] = []
  await inspect(profile, databasePath)
  await offline(databasePath)
  await files.read(databasePath, 128 * 1024 * 1024)
  await offline(databasePath)
  const uri = pathToFileURL(databasePath)
  uri.search = 'mode=ro&immutable=1'
  const db = new DatabaseSync(uri.href, { readOnly: true })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN')
    const standalone = standaloneChat(data, projectId) ?? standaloneBoard(data, projectId)
    const index = projectIndex(db, projectId, standalone)
    const roots = new Map<string, string>(), workflows = new Map<string, string>(), books = new Set<string>()
    const nodes = new Map<string,Set<string>>()
    const graphs = []
    for (const link of index.links) {
      if (link.access === 'write') books.add(String(link.book))
      else issues.push({ id: String(link.book), reason: 'review-book-access' })
    }
    for (const task of index.tasks) {
      if (task.phase === 'deleted') continue
      const id = String(task.item), matches = data.workspaceItems.filter(item => item.id === id), item = matches[0]
      if (task.phase !== 'committed' || !item || item.kind !== task.kind || matches.length !== 1 || roots.has(id)) {
        issues.push({ id, reason: !item ? 'missing-workspace-item' : 'invalid-task' })
        continue
      }
      roots.set(id, item.kind)
      if (item.kind === 'chat' && !standalone && db.prepare("SELECT COUNT(*) AS n FROM creative_task WHERE value_json->>'workspaceItemId'=?").get(id)?.n !== 1)
        issues.push({ id, reason: 'conflicting-chat-owner' })
      if (item.kind !== 'canvas') continue
      const owner = item.workflowOwnerId, workflowId = createPrimaryWorkflow(owner).id
      if (data.workspaceItems.some(other => other.kind === 'canvas' && other.id !== id && other.workflowOwnerId === owner)) throw new Error('Ambiguous legacy workflow owner.')
      const { bytes, sha256 } = await files.read(getWorkflowFilePath(join(profile, 'workflows'), workflowId), PROJECT_CONTAINER_LIMITS.jsonBytes)
      const graph = sanitizeWorkflowArchiveDocument(JSON.parse(bytes.toString('utf8')))
      if (!graph || graph.id !== workflowId || graph.projectId !== owner) throw new Error('Invalid legacy workflow identity.')
      workflows.set(workflowId, id)
      nodes.set(workflowId, new Set(graph.nodes.map(node => node.id)))
      graphs.push({ workflowId, sha256 })
      for (const node of graph.nodes) {
        if (node.type === 'storyboard_source') books.add(node.data.bookId)
        if (('importedSelection' in node && node.importedSelection) || ['director_stage','director_scene','animation_source','edit_sequence','imported_result','local_media_recipe'].includes(node.type)) {
          issues.push({ id: node.id, reason: 'unresolved-board-node' })
        }
      }
      for (const edge of graph.archivedEdges ?? []) issues.push({ id: edge.id, reason: 'unresolved-board-edge' })
    }
    if (standalone?.kind === 'canvas') {
      for (const id of await independentBookConflicts(source, standalone.id, books)) {
        issues.push({ id, reason: 'conflicting-book-owner' })
        books.delete(id)
      }
    }
    const { pending, generationRuns, digest } = history(db, roots, workflows, books, issues)
    const details = standalone ? { notes: [], links: [] } : legacyCaptureDetails(db, projectId, { roots, workflows, nodes, books }, issues)
    for (const row of db.prepare('SELECT id FROM storyboard_shot_snapshots WHERE book_id IN (SELECT value FROM json_each(?))').all(JSON.stringify([...books]))) {
      issues.push({ id: String(row.id), reason: 'unresolved-storyboard-snapshot' })
    }
    const workspaceItems = data.workspaceItems.filter(item => roots.has(item.id))
    const tasks = data.tasks.filter(task => {
      const origin = task.origin
      if (origin?.kind === 'workflow') {
        if (!workflows.has(origin.workflowId)) return false
        if (task.conversationId || createPrimaryWorkflow(origin.projectId).id !== origin.workflowId) throw new Error('Conflicting legacy video owner.')
        return true
      }
      const chat = task.conversationId ?? origin?.conversationId
      if (origin?.conversationId && origin.conversationId !== chat && (roots.has(origin.conversationId) || !!chat && roots.has(chat))) throw new Error('Conflicting legacy chat owner.')
      if (!chat || roots.get(chat) !== 'chat') return false
      return true
    })
    const imageTasks = data.imageTasks.filter(({ request: { origin } }) => origin.kind === 'chat'
      ? roots.get(origin.workspaceItemId) === 'chat' : workflows.has(origin.workflowId))
    const taskIds = new Set(imageTasks.map(task => task.id))
    if (data.imageTasks.filter(task => taskIds.has(task.id)).length !== taskIds.size) throw new Error('Ambiguous legacy image task.')
    const imageArtifacts = data.imageArtifacts.filter(item => taskIds.has(item.taskId))
    for (const task of imageTasks) if (!settled(task.status)) {
      pending.push(ledgerEntry('image', task.id, task.status, task.request.origin, task.remoteTask))
    }
    for (const task of imageTasks) for (const id of task.result?.artifactIds ?? []) {
      if (!imageArtifacts.some(a => a.taskId === task.id && a.id === id)) issues.push({ id, reason: 'missing-image-candidate' })
    }
    const originals = new Map<string, string>()
    let originalBytes = 0
    for (const image of imageArtifacts) {
      if (data.imageArtifacts.filter(a => a.id === image.id).length !== 1) throw new Error('Ambiguous legacy image candidate.')
      if (image.fileUrl !== pathToFileURL(image.filePath).href || !['image/png','image/jpeg','image/webp'].includes(image.mimeType)) throw unsafe()
      const { bytes, sha256 } = await files.read(image.filePath, MAX_IMAGE_BINARY_BYTES)
      if (image.contentHash !== sha256 || image.contentIdentity !== `sha256:${sha256}` || bytes.length !== image.sizeBytes) throw new Error('Legacy original changed or failed its hash check.')
      await validateImageBinary(bytes, { expectedMimeType: image.mimeType })
      if (!originals.has(image.filePath)) originalBytes += bytes.length
      originals.set(image.filePath, sha256)
    }
    const videos = []
    const videoRecords = []
    for (const task of tasks) {
      const path = task.localFilePath
      const workflowId = task.origin?.kind === 'workflow' ? task.origin.workflowId : undefined
      const chatId = task.conversationId ?? (task.origin?.kind === 'workflow' ? undefined : task.origin?.conversationId)
      if ((!chatId && !workflowId) || !/^[a-zA-Z0-9_-]{1,256}$/u.test(task.id) || data.tasks.some(other => other !== task && other.id === task.id) ||
          data.workspaceItems.some(item => item.kind === 'chat' && item.id !== chatId && item.taskIds.includes(task.id))) throw unsafe()
      if (task.status !== 'succeeded' && !path && !task.videoBase64 && !task.videoUrl && !task.lastFrameUrl && chatId) {
        if (!['unknown','queued','running','failed','cancelled','expired'].includes(task.status)) throw unsafe()
        if (!settled(task.status)) pending.push(ledgerEntry('video', task.id, task.status, chatId,
          task.providerTaskId && { provider: task.provider, connection: task.providerConnectionId, task: task.providerTaskId }))
        videoRecords.push(Object.freeze({ id: task.id, chatId, status: task.status }))
        continue
      }
      if (task.status !== 'succeeded' || !path || task.lastFrameUrl || task.videoBase64) {
        issues.push({ id: task.id, reason: 'unresolved-video-history' })
        continue
      }
      if (!/\.mp4$/iu.test(path) ||
          (task.localFileUrl && task.localFileUrl !== pathToFileURL(path).href) ||
          data.tasks.some(other => other !== task && other.localFilePath?.toLowerCase() === path.toLowerCase())) throw unsafe()
      const { bytes, sha256 } = await files.read(path, 128 * 1024 ** 2)
      if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw unsafe()
      const facts = await probeLocalVideoFile(path)
      if (facts.kind !== 'video' || !facts.width || !facts.height || !facts.durationMs) throw unsafe()
      originalBytes += bytes.length
      originals.set(path, sha256)
      videos.push(Object.freeze({ id: task.id, chatId, ...(workflowId ? { workflowId } : {}), sha256, sizeBytes: bytes.length }))
    }
    const workflowMedia = await collectLegacyWorkflowMedia(db, workflows, files.read, { profile, databasePath, data })
    const chatOutputs = await collectLegacyChatOutputs(db, profile, roots, files.read, issues, { projectId, standalone: !!standalone }, data)
    for (const file of [...workflowMedia.originals, ...chatOutputs.originals]) {
      if (!originals.has(file.filePath)) originalBytes += file.sizeBytes
      else if (originals.get(file.filePath) !== file.sha256) throw changed()
      originals.set(file.filePath, file.sha256)
    }
    const sourceIdentity = workbenchFingerprint({ format: 'legacy-fixture-v1', profile, projectId })
    const sourceRevision = workbenchFingerprint({ sourceIdentity, index, digest, graphs, workspaceItems, tasks, imageTasks, imageArtifacts,
      workflowMedia, chatOutputs, originals: [...originals], issues })
    await files.verify()
    await offline(databasePath)
    if (source.profile !== profile || source.databasePath !== databasePath || workbenchFingerprint(dataIndex(source.data)) !== initialData) throw changed()
    const counts = Object.freeze({ boards: workflows.size, chats: roots.size - workflows.size, books: books.size,
      imageTasks: imageTasks.length, imageArtifacts: imageArtifacts.length, videoTasks: tasks.length, generationRuns,
      audioArtifacts: chatOutputs.originals.filter(o => o.kind === 'audio').length })
    const snapshot = Object.freeze({ sourceIdentity, sourceRevision, originalBytes, originalCount: originals.size, counts, workflowMedia, chatOutputs, details,
      boardIds: Object.freeze([...workflows.values()]),
      videos: Object.freeze(videos), videoRecords: Object.freeze(videoRecords), pending: Object.freeze(pending),
      issues: Object.freeze(issues.map(issue => Object.freeze(issue))) })
    verified.set(snapshot, originals)
    return snapshot
  } finally { db.close() }
}

// File paths never become part of a DTO or a serialized receipt.
const verified = new WeakMap<object, ReadonlyMap<string,string>>()
export function verifiedOriginals(snapshot: Awaited<ReturnType<typeof captureLegacySource>>) {
  const files = verified.get(snapshot)
  if (!files) throw changed()
  return files
}
