import { createHash } from 'node:crypto'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { parseChatAudioDraft } from '../../../shared/workbench/chatAudioValidation'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../../images/validateImageBinary'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { workerProse } from '../files/ProjectFileWorkerHistoryCapture'
import { preflightLegacyProjects, type LegacySource } from './legacyProjectPreflight'
import { checkStandaloneBoardOwner, checkStandaloneOwner, standaloneBoard, standaloneChat } from './LegacyStandalone'
import { isGrantedLegacyProfile } from './LegacyAccess'

type Message = Readonly<{ id: string; role: 'user' | 'assistant'; text: string; versions?: readonly { revision: number; text: string }[] }>
type AudioNote = Readonly<{ mode: string; prompt: string; lyrics: string; instruction: string }>
type Candidate = Readonly<{ id: string; outputId: string; outputIndex: number; sha256: string; sizeBytes: number }>
type PendingRun = Readonly<{
  id: string
  status: string
  action: 'reconcile-original' | 'do-not-submit' | 'unknown-no-retry'
}>

export type LegacyHistory = Readonly<{
  projectId: string
  chats: readonly Readonly<{ id: string; draft: string; messages: readonly Message[]; audio?: readonly AudioNote[] }>[]
  images: readonly Readonly<{ id: string; chatId?: string; prompt: string; candidates: readonly Candidate[] }>[]
  runs: readonly PendingRun[]
}>

type Report = Awaited<ReturnType<typeof preflightLegacyProjects>>
type Artifact = LegacySource['data']['imageArtifacts'][number]
const tmp = fileURLToPath(new URL('../../../../../../tmp', import.meta.url))
const fixtures = join(tmp, 'project-canvas')
class InvalidHistory extends Error {}
const conflict = () => new InvalidHistory('Missing or ambiguous legacy history identity.')
const unsafe = () => new InvalidHistory('Unsafe legacy history source or link.')
const changed = () => new InvalidHistory('Legacy history source changed or failed original verification.')

function identity(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,255}$/u.test(value) || workerProse(value) !== value) throw conflict()
  return value
}

export function legacyProse(value: unknown) {
  if (typeof value !== 'string') throw conflict()
  return workerProse(value)
    .replace(/\b(?:token|refresh[_-]?token|credential|private[_-]?key)\b["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/giu, '[redacted]')
    .replace(/https?:\/\/[^\s"']+|(?<![\w:])\/(?:[^/\s]+\/)+[^\s"']*/giu, '[link omitted]')
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

const stamp = (s: import('node:fs').BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')

// Preflight opens boards to establish ownership, so guard paths before invoking it.
async function guard({ profile, databasePath, data }: LegacySource, boardIds?: ReadonlySet<string>) {
  const granted = isGrantedLegacyProfile(profile)
  if (resolve(profile) !== profile || (granted ? databasePath !== join(profile, 'generation-storage', 'generation-runtime.sqlite')
    : dirname(profile) !== fixtures || !/^legacy-[\w-]+$/u.test(basename(profile)) || databasePath !== join(profile, 'generation.sqlite'))) throw unsafe()
  const directories = new Set<string>()
  async function directory(path: string) {
    if (directories.has(path)) return
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink() || relative(path, await realpath(path))) throw unsafe()
    directories.add(path)
  }
  for (const dir of granted ? [profile, dirname(databasePath)] : [tmp, fixtures, profile]) await directory(dir)
  const files = new Map<string, string>()
  async function check(path: string, limit: number) {
    const info = await lstat(path, { bigint: true })
    if (!info.isFile() || info.nlink !== 1n || info.size > limit || relative(path, await realpath(path))) throw unsafe()
    files.set(path, stamp(info))
  }
  async function offline() {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      const sidecar = await lstat(databasePath + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw unsafe()
      })
      if (sidecar) throw new InvalidHistory('Legacy history requires an offline, checkpointed database.')
    }
  }
  await offline()
  await check(databasePath, 128 * 1024 ** 2)
  const workflows = join(profile, 'workflows')
  for (const item of data.workspaceItems) {
    if (item.kind !== 'canvas') continue
    if (boardIds && !boardIds.has(item.id)) continue
    await directory(workflows)
    const path = getWorkflowFilePath(workflows, createPrimaryWorkflow(identity(item.workflowOwnerId)).id)
    if (dirname(path) !== workflows) throw unsafe()
    await check(path, PROJECT_CONTAINER_LIMITS.jsonBytes)
  }
  return {
    async original(image: Artifact): Promise<Candidate> {
      const { filePath, outputIndex } = image
      const id = identity(image.id), outputId = identity(image.outputId)
      if (!Number.isSafeInteger(outputIndex) || outputIndex < 0) throw conflict()
      const name = basename(filePath)
      if (![`${id}.png`, `${id}.webp`, `${id}.jpg`, `${id}.jpeg`].includes(name) || image.fileUrl !== pathToFileURL(filePath).href) throw unsafe()
      if (filePath === join(profile, 'generated-results', 'images', name)) {
        await directory(join(profile, 'generated-results'))
        await directory(dirname(filePath))
      } else if (filePath === join(profile, 'image-artifacts', name)) await directory(dirname(filePath))
      else if (filePath !== join(profile, name)) throw unsafe()
      await check(filePath, MAX_IMAGE_BINARY_BYTES)
      const file = await open(filePath, 'r')
      try {
        if (stamp(await file.stat({ bigint: true })) !== files.get(filePath)) throw changed()
        const bytes = await file.readFile()
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        if (bytes.length !== image.sizeBytes || sha256 !== image.contentHash || `sha256:${sha256}` !== image.contentIdentity) throw changed()
        await validateImageBinary(bytes, { expectedMimeType: image.mimeType })
        return { id, outputId, outputIndex, sha256, sizeBytes: bytes.length }
      } finally { await file.close() }
    },
    async verify() {
      for (const dir of directories) {
        if (!(await lstat(dir)).isDirectory() || relative(dir, await realpath(dir))) throw changed()
      }
      for (const [path, proof] of files) if (stamp(await lstat(path, { bigint: true })) !== proof) throw changed()
      await offline()
    },
  }
}

function readChats(db: DatabaseSync, projectId: string, selected: readonly Pick<Report['chats'][number],'id'|'messages'|'draft'>[], standaloneId?: string) {
  if (standaloneId) checkStandaloneOwner(db, projectId, standaloneId)
  else if (!db.prepare(`SELECT 1 FROM creative_project WHERE id=? AND value_json->>'lifecycle'='active'`).get(projectId))
    throw new InvalidHistory('Unknown or inactive legacy project.')
  const owner = db.prepare(`SELECT project_id, value_json->>'taskKind' AS kind, value_json->>'phase' AS phase
    FROM creative_task WHERE value_json->>'workspaceItemId'=?`)
  const draft = db.prepare('SELECT text FROM chat_text_drafts WHERE workspace_item_id=? AND deleted_at IS NULL')
  const versions = db.prepare('SELECT revision,text FROM chat_text_versions WHERE message_id=? AND revision<? ORDER BY revision')
  const audioDraft = db.prepare(`SELECT d.draft_json, s.kind, s.workspace_item_id, s.deleted_at FROM chat_audio_drafts d
    LEFT JOIN generation_execution_scopes s ON s.id=d.execution_scope_id WHERE d.workspace_item_id=?`)
  const messages = db.prepare(`SELECT id,role,text,revision FROM chat_text_messages
    WHERE workspace_item_id=? AND deleted_at IS NULL ORDER BY created_at,id`)
  return selected.map(chat => {
    const id = identity(chat.id), rows = owner.all(id)
    if (standaloneId ? id !== standaloneId
      : rows.length !== 1 || rows[0]?.project_id !== projectId || rows[0].kind !== 'chat' || rows[0].phase !== 'committed') throw conflict()
    const current = draft.get(id)
    const body = current ? messages.all(id).map((row): Message => {
      if (row.role !== 'user' && row.role !== 'assistant') throw conflict()
      const saved = versions.all(String(row.id), Number(row.revision)).map(v => ({ revision: Number(v.revision), text: legacyProse(v.text) }))
      return { id: identity(row.id), role: row.role, text: legacyProse(row.text), ...(saved.length ? { versions: saved } : {}) }
    }) : []
    if (body.length !== chat.messages || Boolean(current?.text) !== chat.draft) throw changed()
    const stored = audioDraft.get(id), audio: AudioNote[] = []
    if (stored) {
      if (stored.kind !== 'chat' || stored.workspace_item_id !== id || stored.deleted_at) throw conflict()
      const parsed = parseChatAudioDraft(JSON.parse(String(stored.draft_json)))
      for (const mode of ['speech', 'music', 'video_to_sound', 'text_to_sound'] as const) {
        const note = parsed[mode]
        // Managed references are independently verified by collectLegacyChatOutputs.
        // Never project the live library selection into a history document.
        if (note.prompt || note.lyrics || note.speechInstruction) audio.push({ mode, prompt: legacyProse(note.prompt),
          lyrics: legacyProse(note.lyrics), instruction: legacyProse(note.speechInstruction) })
      }
    }
    return { id, draft: current ? legacyProse(current.text) : '', messages: body, ...(audio.length ? { audio } : {}) }
  })
}

/** A broken plugin or board must not erase readable conversation text. Do not
 * borrow any attachment or model bindings from the unconverted dependencies. */
export function partialChatDocuments(db: DatabaseSync, source: LegacySource, projectId: string) {
  if (standaloneBoard(source.data,projectId)) return []
  const independent = standaloneChat(source.data,projectId)
  const ids = independent ? [independent.id] : db.prepare(
    "SELECT value_json->>'workspaceItemId' AS id FROM creative_task WHERE project_id=? AND value_json->>'phase'='committed' AND value_json->>'taskKind'='chat' ORDER BY id"
  ).all(projectId).map(row => identity(row.id))
  const count = db.prepare('SELECT COUNT(*) AS n FROM chat_text_messages WHERE workspace_item_id=? AND deleted_at IS NULL')
  const draft = db.prepare('SELECT text FROM chat_text_drafts WHERE workspace_item_id=? AND deleted_at IS NULL')
  const selected = ids.map(id => {
    const current = draft.get(id)
    return { id, messages: current ? Number(count.get(id)?.n) : 0, draft: Boolean(current?.text) }
  })
  return readChats(db, projectId, selected, independent?.id).map(chat => {
    const items = source.data.workspaceItems.filter(item => item.id === chat.id)
    const item = items[0]
    if (items.length !== 1 || item?.kind !== 'chat') throw conflict()
    const lines = chat.messages.flatMap(m => [m.role + ': ' + m.text,
      ...(m.versions ?? []).map(v => '历史版本 ' + v.revision + '：' + v.text)])
    if (chat.draft) lines.push('草稿：' + chat.draft)
    for (const note of chat.audio ?? []) lines.push(['音频草稿：' + note.mode, note.prompt, note.lyrics, note.instruction].filter(Boolean).join('\n'))
    const composer = item.videoDraft?.composer
    if (composer) lines.push('视频提示词：' + legacyProse(composer.videoPrompt),'图片提示词：' + legacyProse(composer.imagePrompt))
    return { title: legacyProse(item.title), text: lines.join('\n') }
  }).filter(doc => doc.text.length)
}

/** Project only selected history, never the original request, provider binding or run snapshot. */
export async function readLegacyHistory(source: LegacySource, projectId: string, boardIds?: ReadonlySet<string>): Promise<LegacyHistory> {
  try {
    identity(projectId)
    const { profile, databasePath } = source
    const sourceData = () => {
      const { workspaceItems, tasks, imageTasks, imageArtifacts } = source.data
      return { workspaceItems, tasks, imageTasks, imageArtifacts }
    }
    const data = structuredClone(sourceData())
    const standalone = standaloneChat(data, projectId) ?? standaloneBoard(data, projectId)
    const snapshot = { profile, databasePath, data: standalone ? { ...data, workspaceItems: [standalone] } : data }
    const files = await guard(snapshot,boardIds)
    const report = await preflightLegacyProjects(snapshot,boardIds)
    const owned = ({ destination }: Pick<Report['chats'][number], 'destination'>) => standalone
      ? destination.kind === 'independent' : destination.kind === 'project' && destination.projectId === projectId
    const uri = pathToFileURL(databasePath)
    uri.search = 'immutable=1&mode=ro'
    const db = new DatabaseSync(uri.href, { readOnly: true })
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN')
      if (standalone?.kind === 'canvas') checkStandaloneBoardOwner(db, projectId, standalone)
      const chats = standalone?.kind === 'canvas' ? [] : readChats(db, projectId, report.chats.filter(owned), standalone?.id)
      if (standalone?.kind === 'chat' && chats.length !== 1) throw conflict()
      const images = []
      for (const image of report.images.filter(owned)) {
        const matches = data.imageTasks.filter(task => task.id === image.id), task = matches[0]
        if (matches.length !== 1 || !task) throw conflict()
        const origin = task.request.origin
        if (origin.kind === 'workflow') {
          const run = db.prepare('SELECT workflow_id,node_id FROM generation_runs WHERE id=?').get(origin.runId)
          if (run && (run.workflow_id !== origin.workflowId || run.node_id !== origin.nodeId ||
              !report.runs.some(row => row.id === origin.runId && owned(row)))) throw conflict()
        } else if (origin.kind !== 'chat' || !chats.some(chat => chat.id === origin.workspaceItemId)) throw conflict()
        const ids = new Set(image.candidateIds)
        if (task.result?.artifactIds.some(id => !ids.has(id)) || data.imageTasks.some(other =>
          other !== task && other.result?.artifactIds.some(id => ids.has(id)))) throw conflict()
        const indexes = new Set<number>(), candidates = []
        for (const id of image.candidateIds) {
          const found = data.imageArtifacts.filter(a => a.id === id), artifact = found[0]
          if (found.length !== 1 || !artifact || artifact.taskId !== task.id || indexes.has(artifact.outputIndex) ||
              data.imageArtifacts.some(a => a !== artifact && (a.filePath === artifact.filePath || a.outputId === artifact.outputId))) throw conflict()
          indexes.add(artifact.outputIndex)
          candidates.push(await files.original(artifact))
        }
        images.push({ id: identity(task.id), ...(image.chatId ? { chatId: image.chatId } : {}), prompt: legacyProse(task.request.prompt), candidates })
      }
      const runs: PendingRun[] = []
      for (const { id, status, action } of report.runs.filter(owned)) {
        if (action === 'history') continue
        if (standalone && !db.prepare('SELECT 1 FROM generation_runs r JOIN generation_execution_scopes s ON s.id=r.workflow_id WHERE r.id=? AND s.kind=? AND s.workspace_item_id=?').get(id, standalone.kind, standalone.id)) continue
        if (!['accepted','preparing','prepared','submitting','submission_unknown','queued','running','finalizing','interrupted'].includes(status) ||
            (action !== 'do-not-submit' && action !== 'reconcile-original' && action !== 'unknown-no-retry')) throw conflict()
        runs.push({ id: identity(id), status, action })
      }
      await files.verify()
      if (source.profile !== profile || source.databasePath !== databasePath ||
          workbenchFingerprint(sourceData()) !== workbenchFingerprint(data)) throw changed()
      return freeze({ projectId, chats, images, runs })
    } finally { db.close() }
  } catch (error) {
    if (error instanceof InvalidHistory) throw error
    // Filesystem, SQLite and image decoder diagnostics may contain private source details.
    throw new InvalidHistory('Could not verify offline legacy history.')
  }
}
