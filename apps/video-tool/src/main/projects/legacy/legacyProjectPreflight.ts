import { pathToFileURL } from 'node:url'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { generationOwnerForExecution } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow, sanitizeWorkflowArchiveDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'

export type LegacySource = Readonly<{
  profile: string
  databasePath: string
  data: Pick<VideoToolData, 'workspaceItems' | 'tasks' | 'imageTasks' | 'imageArtifacts'> & Partial<Pick<VideoToolData, 'assetCache'>>
}>

type Destination = { kind: 'project'; projectId: string } | { kind: 'independent' } | { kind: 'repair'; reason: string }
const repair = (reason: string): Destination => ({ kind: 'repair', reason })

export function legacyVideoPolicy(mode: unknown) {
  switch (mode) {
    case 'reference': case 'edit': return 'revalidate-binding'
    case 'text_only': return 'draft-only'
    case 'first_frame': case 'last_frame': case 'first_last_frame': return 'preserve-frame-constraints'
    default: return 'read-only'
  }
}

type VideoSummary = { nodeId: string; mode: string | undefined; policy: ReturnType<typeof legacyVideoPolicy> }

function videoNode(node: WorkflowNode): VideoSummary[] {
  if (node.type === 'video_generation') {
    const mode = node.data.generationMode
    return [{ nodeId: node.id, mode, policy: legacyVideoPolicy(mode) }]
  }
  if (node.type !== 'compatibility' || node.data.archive.originalType !== 'video_generation') return []
  const payload = node.data.archive.payload.data
  const mode = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload.generationMode : undefined
  return [{ nodeId: node.id, mode: typeof mode === 'string' ? mode : undefined, policy: 'read-only' as const }]
}

function settlement(status: string, bound: boolean, destination: Destination) {
  if (destination.kind === 'repair') return 'review-owner'
  switch (status) {
    case 'succeeded': case 'failed': case 'cancelled': case 'expired': return 'history'
    case 'accepted': case 'preparing': case 'prepared': case 'queued': return bound ? 'reconcile-original' : 'do-not-submit'
    case 'running': case 'finalizing': return bound ? 'reconcile-original' : 'unknown-no-retry'
    default: return 'unknown-no-retry'
  }
}

// Do not construct a writable repository (startup migrations), or call getWorkflow
// (normalization writes). Read only a quiescent snapshot supplied by Main.
async function readIndex(databasePath: string) {
  // immutable prevents creation of WAL/SHM sidecars. It also ignores journals,
  // so refuse an uncheckpointed source rather than silently losing rows.
  for (const suffix of ['-wal', '-journal']) {
    const file = await stat(databasePath + suffix).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (file?.size) throw new Error('Legacy preflight requires an offline, checkpointed database')
  }
  const uri = pathToFileURL(databasePath)
  uri.search = 'immutable=1&mode=ro'
  const db = new DatabaseSync(uri.href, { readOnly: true })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN')
    return {
      projects: db.prepare('SELECT id FROM creative_project ORDER BY id').all().map(row => String(row.id)),
      tasks: db.prepare(`SELECT project_id, value_json->>'workspaceItemId' AS item, value_json->>'taskKind' AS kind,
        value_json->>'phase' AS phase FROM creative_task ORDER BY id`).all(),
      books: db.prepare('SELECT id FROM storyboard_books WHERE deleted_at IS NULL ORDER BY id').all().map(row => String(row.id)),
      links: db.prepare(`SELECT project_id, value_json->>'objectId' AS book, value_json->>'access' AS access
        FROM creative_link WHERE value_json->>'objectKind' IN ('storyboard','storyboard_book')
        AND value_json->>'unlinkedAt' IS NULL ORDER BY id`).all(),
      chat: db.prepare(`SELECT d.workspace_item_id AS id, length(d.text)>0 AS draft, count(m.id) AS messages
        FROM chat_text_drafts d LEFT JOIN chat_text_messages m ON m.workspace_item_id=d.workspace_item_id AND m.deleted_at IS NULL
        WHERE d.deleted_at IS NULL GROUP BY d.workspace_item_id ORDER BY d.workspace_item_id`).all(),
      runs: db.prepare(`SELECT r.id,r.workflow_id,r.node_id,r.owner_json,r.status,b.run_id IS NOT NULL AS bound,
        s.kind,s.workspace_item_id,s.book_id,s.deleted_at,
        (SELECT json_group_array(artifact_id ORDER BY ordinal) FROM run_artifact_refs WHERE run_id=r.id) AS candidates
        FROM generation_runs r LEFT JOIN provider_bindings b ON b.run_id=r.id
        LEFT JOIN generation_execution_scopes s ON s.id=r.workflow_id ORDER BY r.id`).all(),
    }
  } finally { db.close() }
}

export async function preflightLegacyProjects({ profile, databasePath, data }: LegacySource, boardIds?: ReadonlySet<string>) {
  const index = await readIndex(databasePath)
  const issues: Array<{ id: string; reason: string }> = []
  const active = index.tasks.filter(t => t.phase !== 'deleted')
  const tasks = new Map(active.map(task => [task.item, task]))
  const conflicts = new Set(active.filter(t => tasks.get(t.item) !== t).map(t => t.item))
  const roots = data.workspaceItems.map(item => {
    const task = tasks.get(item.id)
    const destination: Destination = conflicts.has(item.id) ? repair('conflicting-owner') : task && (task.phase !== 'committed' || task.kind !== item.kind) ? repair('invalid-task')
      : task?.project_id == null ? { kind: 'independent' }
        : index.projects.includes(String(task.project_id)) ? { kind: 'project', projectId: String(task.project_id) } : repair('missing-project')
    return { id: item.id, kind: item.kind, destination }
  })
  const rootById = new Map(roots.map(root => [root.id, root]))
  if (rootById.size !== roots.length) throw new Error('Duplicate workspace identity')
  for (const task of index.tasks) {
    if (task.phase !== 'deleted' && !rootById.has(String(task.item))) issues.push({ id: String(task.item), reason: 'missing-workspace-item' })
  }
  function chatOwner(id: string | undefined) {
    const root = id && rootById.get(id)
    return root && root.kind === 'chat' ? root.destination : repair('missing-chat')
  }
  const boards: Array<{
    id: string; workflowId: string; ownerId: string; destination: Destination; books: string[]
    videos: VideoSummary[]
  }> = []
  for (const item of data.workspaceItems) {
    if (item.kind !== 'canvas' || (boardIds && !boardIds.has(item.id))) continue
    const workflowId = createPrimaryWorkflow(item.workflowOwnerId).id
    const path = getWorkflowFilePath(join(profile, 'workflows'), workflowId)
    const graph = sanitizeWorkflowArchiveDocument(JSON.parse(await readFile(path, 'utf8')))
    if (!graph || graph.id !== workflowId || graph.projectId !== item.workflowOwnerId) throw new Error('Invalid legacy workflow identity')
    const root = rootById.get(item.id)!
    if (data.workspaceItems.some(other => other.kind === 'canvas' && other.id !== item.id && other.workflowOwnerId === item.workflowOwnerId)) {
      root.destination = repair('ambiguous-workflow')
    }
    boards.push({ id: item.id, workflowId, ownerId: item.workflowOwnerId, destination: root.destination,
      books: graph.nodes.flatMap(node => node.type === 'storyboard_source' ? [node.data.bookId] : []),
      videos: graph.nodes.flatMap(videoNode),
    })
  }
  const byWorkflow = new Map(boards.map(board => [board.workflowId, board]))
  const bookIds = new Set([...index.books, ...boards.flatMap(board => board.books), ...index.links.map(link => String(link.book))])
  const books = [...bookIds].map(id => {
    const references = boards.filter(board => board.books.includes(id))
    const owners = references.map(board => board.destination)
    const links = index.links.filter(link => link.book === id)
    const projectIds = new Set(owners.flatMap(owner => owner.kind === 'project' ? [owner.projectId] : []))
    for (const link of links) {
      if (link.access === 'write' && index.projects.includes(String(link.project_id))) projectIds.add(String(link.project_id))
      else issues.push({ id, reason: 'review-book-access' })
    }
    const exists = index.books.includes(id)
    if (!exists) issues.push({ id, reason: 'missing-book' })
    const unresolved = !exists || owners.some(owner => owner.kind === 'repair') || links.some(link => link.access !== 'write' || !index.projects.includes(String(link.project_id)))
    const policy = unresolved ? 'repair' : projectIds.size === 0 ? 'independent'
      : projectIds.size > 1 || owners.some(owner => owner.kind === 'independent') ? 'copy-per-owner' : 'project'
    return { id, projectIds: [...projectIds], boardIds: references.map(board => board.id), policy }
  })
  const chatText = new Map(index.chat.map(row => [row.id, row]))
  for (const row of index.chat) {
    if (chatOwner(String(row.id)).kind === 'repair') issues.push({ id: String(row.id), reason: 'unresolved-chat-text' })
  }
  const chats = data.workspaceItems.flatMap(item => {
    if (item.kind !== 'chat') return []
    const text = chatText.get(item.id)
    const mode = item.videoDraft?.videoGenerationMode
    return [{ id: item.id, destination: chatOwner(item.id), policy: 'read-only-history', messages: Number(text?.messages ?? 0),
      draft: Boolean(text?.draft), ...(mode ? { videoDraft: { mode, policy: legacyVideoPolicy(mode) } } : {}) }]
  })
  const byTask = new Map<string, VideoToolData['imageArtifacts']>()
  for (const artifact of data.imageArtifacts) {
    const group = byTask.get(artifact.taskId) ?? []
    group.push(artifact)
    byTask.set(artifact.taskId, group)
  }
  const images = data.imageTasks.map(task => {
    const origin = task.request.origin
    const candidates = byTask.get(task.id) ?? []
    byTask.delete(task.id)
    const candidateIds = candidates.sort((a, b) => a.outputIndex - b.outputIndex).map(artifact => artifact.id)
    for (const id of task.result?.artifactIds ?? []) {
      if (!candidateIds.includes(id)) issues.push({ id, reason: 'missing-image-candidate' })
    }
    const destination = origin.kind === 'chat' ? chatOwner(origin.workspaceItemId)
      : byWorkflow.get(origin.workflowId)?.destination ?? repair('missing-workflow')
    return { id: task.id, ...(origin.kind === 'chat' ? { chatId: origin.workspaceItemId } : {}), destination,
      candidateIds, status: task.status, action: settlement(task.status, !!task.remoteTask, destination) }
  })
  for (const group of byTask.values()) for (const artifact of group) issues.push({ id: artifact.id, reason: 'orphan-image-candidate' })
  const videos = data.tasks.map(task => {
    const origin = task.origin, mode = task.mode ?? task.request?.mode
    let destination: Destination
    if (origin?.kind === 'workflow') {
      const board = byWorkflow.get(origin.workflowId)
      destination = board && board.ownerId === origin.projectId && !task.conversationId ? board.destination : repair('workflow-owner-conflict')
    } else if (origin?.conversationId && task.conversationId && origin.conversationId !== task.conversationId) {
      destination = repair('chat-owner-conflict')
    } else destination = chatOwner(task.conversationId ?? origin?.conversationId)
    return { id: task.id, destination, mode, policy: legacyVideoPolicy(mode), status: task.status, action: settlement(task.status, !!task.providerTaskId, destination) }
  })
  function runOwner(row: typeof index.runs[number]): Destination {
    if (!row.owner_json || row.deleted_at) return repair('missing-owner')
    const workflowId = String(row.workflow_id), nodeId = String(row.node_id)
    let owner
    try { owner = generationOwnerForExecution(JSON.parse(String(row.owner_json)), { workflowId, nodeId }) }
    catch { return repair('invalid-owner') }
    if (owner.kind !== row.kind) return repair('scope-conflict')
    if (owner.kind === 'storyboard') {
      const book = books.find(item => item.id === owner.bookId)
      if (book && row.book_id === book.id) {
        if (book.policy === 'independent') return { kind: 'independent' }
        if (book.policy === 'project' && book.projectIds[0]) return { kind: 'project', projectId: book.projectIds[0] }
      }
      return repair('unresolved-book-owner')
    }
    if (row.workspace_item_id !== owner.workspaceItemId) return repair('scope-conflict')
    if (owner.kind === 'chat') return chatOwner(owner.workspaceItemId)
    const board = byWorkflow.get(workflowId)
    return board?.id === owner.workspaceItemId ? board.destination : repair('unresolved-owner')
  }
  const runs = index.runs.map(row => {
    const destination = runOwner(row), status = String(row.status)
    return { id: String(row.id), destination, status, action: settlement(status, !!row.bound, destination),
      candidateIds: JSON.parse(String(row.candidates)) as string[] }
  })
  for (const item of [...boards, ...chats, ...images, ...videos, ...runs]) {
    if (item.destination.kind === 'repair') issues.push({ id: item.id, reason: item.destination.reason })
  }
  // Count each storage family separately. A native task and a generation run
  // can describe the same submission and must not be added up as billable work.
  const counts = { projects: index.projects.length, boards: boards.length, books: books.length, chats: chats.length,
    imageTasks: images.length, imageArtifacts: data.imageArtifacts.length, videoTasks: videos.length,
    generationRuns: runs.length, issues: issues.length }
  return { counts, projects: index.projects, boards, books, chats, images, videos, runs, issues }
}
