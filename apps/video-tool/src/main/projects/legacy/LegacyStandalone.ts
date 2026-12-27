import type { DatabaseSync } from 'node:sqlite'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { CreativeSession } from '../../../shared/creative/contracts'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT, PORTABLE_PROJECT_VERSION } from '../../../shared/workbench/portableProject'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { assemblePortableProject } from '../../workbench/projects/PortableProjectAssembly'
import type { ProjectCapture } from '../files/ProjectFileModel'
import type { LegacySource } from './legacyProjectPreflight'

// Selection keys refer to exactly one independent conversation. They convey no
// ownership. Recheck the live read-only index on each capture and publication.
const prefix = 'standalone-chat-'
const boardPrefix = 'standalone-board-'
// A move out of a project leaves one committed task with a NULL project_id.
// A stale session, a tombstone or a second claim still prevents adoption.
export function isIndependentClaim(rows: readonly { [key:string]: unknown }[], kind: 'chat'|'canvas') {
  const row = rows[0]
  return rows.length === 0 || (rows.length === 1 && row?.project_id === null && row.kind === kind &&
    row.phase === 'committed' && row.session === null)
}

export function independentTask(db: DatabaseSync, itemId: string, kind: 'chat'|'canvas') {
  const claims = db.prepare(`SELECT project_id, value_json->>'taskKind' AS kind, value_json->>'phase' AS phase,
    value_json->>'sessionId' AS session FROM creative_task WHERE value_json->>'workspaceItemId'=?`).all(itemId)
  return isIndependentClaim(claims,kind)
}

export function standaloneBoardKey(id: string) {
  return boardPrefix + workbenchFingerprint(['canvas', id])
}

export function standaloneBoard(data: LegacySource['data'], projectId: string) {
  if (!projectId.startsWith(boardPrefix)) return undefined
  const matches = data.workspaceItems.filter(item => item.kind === 'canvas' && standaloneBoardKey(item.id) === projectId)
  const item = matches[0]
  if (matches.length !== 1 || item?.kind !== 'canvas' || !item.id || !item.workflowOwnerId ||
      data.workspaceItems.some(other => other !== item && (other.id === item.id || other.id === item.workflowOwnerId ||
        (other.kind === 'canvas' && (other.workflowOwnerId === item.id || other.workflowOwnerId.toLowerCase() === item.workflowOwnerId.toLowerCase()))))) {
    throw new Error('Conflicting independent board owner.')
  }
  return item
}

export function checkStandaloneBoardOwner(db: DatabaseSync, projectId: string, item: NonNullable<ReturnType<typeof standaloneBoard>>) {
  const workflow = createPrimaryWorkflow(item.workflowOwnerId).id
  if (standaloneBoardKey(item.id) !== projectId || db.prepare('SELECT 1 FROM creative_project WHERE id=?').get(projectId) ||
      !independentTask(db,item.id,'canvas') ||
      (item.workflowOwnerId !== item.id && db.prepare("SELECT 1 FROM creative_task WHERE value_json->>'workspaceItemId'=?").get(item.workflowOwnerId)) ||
      db.prepare("SELECT 1 FROM creative_link WHERE value_json->>'unlinkedAt' IS NULL AND (value_json->>'objectId' IN (?,?,?) OR value_json->>'parentId'=?)")
        .get(item.id, item.workflowOwnerId, workflow, workflow) ||
      db.prepare("SELECT 1 FROM generation_execution_scopes WHERE (workspace_item_id IN (?,?) OR id=?) AND (kind<>'canvas' OR workspace_item_id IS NOT ? OR id<>? OR deleted_at IS NOT NULL)")
        .get(item.id,item.workflowOwnerId,workflow,item.id,workflow)) throw new Error('Conflicting legacy board owner.')
}

export function standaloneChatKey(chatId: string) {
  return prefix + workbenchFingerprint(['chat', chatId])
}

export function standaloneChat(data: LegacySource['data'], projectId: string) {
  if (!projectId.startsWith(prefix)) return undefined
  const matches = data.workspaceItems.filter(item => item.kind === 'chat' && standaloneChatKey(item.id) === projectId)
  const item = matches[0]
  if (matches.length !== 1 || item?.kind !== 'chat' || data.workspaceItems.some(other => other !== item && other.id === item.id))
    throw new Error('Missing or ambiguous independent chat.')
  return item
}

export function checkStandaloneOwner(db: DatabaseSync, projectId: string, chatId: string) {
  if (db.prepare('SELECT 1 FROM creative_project WHERE id=?').get(projectId) ||
      !independentTask(db,chatId,'chat') ||
      db.prepare("SELECT 1 FROM creative_link WHERE value_json->>'unlinkedAt' IS NULL AND (value_json->>'objectId'=? OR value_json->>'parentId'=?)").get(chatId,chatId) ||
      db.prepare("SELECT 1 FROM generation_execution_scopes WHERE workspace_item_id=? AND (kind<>'chat' OR deleted_at IS NOT NULL)").get(chatId))
    throw new Error('Conflicting legacy chat owner.')
}

type Identity = (kind: string, old: string) => string
export function archiveSession(identity: Identity, projectId: string, createdAt: string): CreativeSession {
  return { id: identity('session', projectId), projectId, revision: 1, kind: 'session', createdAt, updatedAt: createdAt,
    value: { title: '主会话', role: 'primary', workspaceId: identity('workspace', projectId), messages: [], draft: '' } }
}

/** No old owner, request, or generated node is installed on this new board. */
export function archiveBoard(identity: Identity, sessionId: string, boards: ProjectCapture['boards'], createdAt: string) {
  const workspaceItemId = identity('board', sessionId), sourceWorkflowId = createPrimaryWorkflow(workspaceItemId).id
  const title = '主画板'
  boards.set(workspaceItemId, assemblePortableProject({
    manifest: { format: PORTABLE_PROJECT_FORMAT, formatVersion: PORTABLE_PROJECT_VERSION, packageId: identity('package', sessionId),
      title, createdAt, producerVersion: 'hoodmagic-desktop/1', canvasSchema: PORTABLE_CANVAS_SCHEMA, files: [],
      externalDependencies: [], documents: PORTABLE_PROJECT_DOCUMENTS, runtimeBindingHints: [] },
    canvas: { schema: PORTABLE_CANVAS_SCHEMA, name: title, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [], groups: [] },
    inputs: [], results: [], materials: [],
  }, []))
  return { id: identity('task', sessionId), workspaceItemId, sourceWorkflowId, sessionId, kind: 'canvas' as const,
    title, sortOrder: 0, canvasPath: 'canvases/canvas-0' }
}
