import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { addWorkflowHistory, migrateLegacyWorkflow } from './LegacyWorkflowPortable'
import type { CreativeRecord, CreativeSession } from '../../../shared/creative/contracts'
import {
  PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT, PORTABLE_PROJECT_VERSION,
  PORTABLE_STORYBOARD_CANVAS_SCHEMA, PORTABLE_STORYBOARD_DOCUMENT, PORTABLE_STORYBOARD_PROJECT_VERSION,
} from '../../../shared/workbench/portableProject'
import { parseCreativePayload, type CreativeArchiveLibrary, type CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { creativeFingerprint, SqliteCreativeStore } from '../../creative/CreativeStore'
import { assemblePortableProject } from '../../workbench/projects/PortableProjectAssembly'
import type { ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { SqliteStoryboardPortable } from '../../workbench/storyboard/SqliteStoryboardPortable'
import { assembleCheckpoint, type ProjectCapture } from '../files/ProjectFileModel'
import { readLegacyBoards } from './LegacyBoards'
import { legacyReadable } from './LegacyCaptureDetails'
import { legacyProse, readLegacyHistory } from './LegacyHistory'
import { archiveBoard, archiveSession, checkStandaloneBoardOwner, checkStandaloneOwner, standaloneBoard, standaloneChat } from './LegacyStandalone'
import type { captureLegacySource } from './LegacySourceSnapshot'
import type { LegacySource } from './legacyProjectPreflight'

const unsupported = () => new Error('Legacy project contains unresolved history or dependencies. Review the source; no copy published.')

/** The copy has no execution scopes or provider bindings from the old profile. */
export async function assembleLegacyProject(source: LegacySource, projectId: string, frozen: Awaited<ReturnType<typeof captureLegacySource>>) {
  const { sourceIdentity, counts, pending } = frozen
  if (frozen.issues.length) throw unsupported()
  const standalone = standaloneChat(source.data, projectId) ?? standaloneBoard(source.data, projectId)
  // Books need a complete reference census. Without them we can avoid opening
  // unrelated work files, while retaining the full task and identity indexes.
  const localBoards = !standalone && !counts.books ? new Set(frozen.boardIds) : undefined
  const inventory = standalone?.kind === 'chat' ? { boards: [], books: [] } : await readLegacyBoards(source, projectId, localBoards)
  const history = await readLegacyHistory(source, projectId, localBoards)
  const pendingRuns = pending.filter(p => p.kind === 'run')
  if (counts.boards !== inventory.boards.length || counts.books !== inventory.books.length ||
      counts.chats !== history.chats.length || counts.imageTasks !== history.images.length ||
      counts.imageArtifacts !== history.images.reduce((n, image) => n + image.candidates.length, 0) ||
      counts.videoTasks !== frozen.videos.length + frozen.videoRecords.length ||
      counts.generationRuns !== history.runs.length + frozen.workflowMedia.runs.length + frozen.chatOutputs.terminal ||
      pendingRuns.length !== history.runs.length || pendingRuns.some(p => !history.runs.some(r => r.id === p.id && r.status === p.status && r.action === p.action))) throw unsupported()
  for (const chat of history.chats) {
    const item = source.data.workspaceItems.find(row => row.id === chat.id)
    if (item?.kind !== 'chat' || item.taskIds.some(id => ![...frozen.videos, ...frozen.videoRecords].some(v => v.id === id && v.chatId === chat.id))) throw unsupported()
  }
  for (const image of history.images) {
    const task = source.data.imageTasks.find(row => row.id === image.id)
    if (image.chatId && task && task.status !== 'succeeded' && !image.candidates.length && !task.result &&
        (['failed','cancelled'].includes(task.status) || pending.some(p => p.kind === 'image' && p.id === image.id))) continue
    if (task?.status !== 'succeeded' || !image.candidates.length ||
        task.result?.outputCount !== image.candidates.length) throw unsupported()
  }
  const uri = pathToFileURL(source.databasePath)
  uri.search = 'immutable=1&mode=ro'
  const db = new DatabaseSync(uri.href, { readOnly: true })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN')
    const store = new SqliteCreativeStore(db, () => { throw unsupported() })
    if (standalone?.kind === 'canvas') checkStandaloneBoardOwner(db, projectId, standalone)
    if (standalone?.kind === 'chat') checkStandaloneOwner(db, projectId, standalone.id)
    const parent = standalone ? { createdAt: standalone.createdAt, updatedAt: standalone.updatedAt,
      value: { title: legacyProse(standalone.title), brief: '' } } : store.get({ kind: 'project', id: projectId })
    const list = (kind: CreativeRecord['kind']) => standalone ? [] : store.list({ kind, projectId, limit: 1000 })
    const sourceDocuments = list('document')
    const readable = legacyReadable
    if (!parent || sourceDocuments.length === 1000 || sourceDocuments.some(d => {
      const kind = String(d.value.documentKind)
      if (kind === 'imported_chat_history' || kind === 'chat_media_history') return !history.chats.some(c=>c.id===d.value.workspaceItemId)
      return !readable.has(kind) || typeof d.value.text !== 'string' || Object.keys(d.value).some(k=>!['documentKind','text','title'].includes(k))
    }) || history.projectId !== projectId) throw unsupported()
    const idMap: Record<string, string> = Object.create(null)
    const identity = (kind: string, old: string) => idMap[`${kind}:${old}`] ??= creativeFingerprint([sourceIdentity, kind, old])
    const target = identity('project', projectId)
    const sessions: CreativeSession[] = (list('session') as readonly CreativeSession[]).map(s => {
      if (s.value.role !== 'primary' || s.value.messages.some(m =>
          m.status === 'running' || m.status === 'queued' || m.status === 'reconciliation_required')) throw unsupported()
      return { ...s, id: identity('session', s.id), projectId: target, value: {
        title: legacyProse(s.value.title), workspaceId: identity('workspace', s.value.workspaceId), role: 'primary' as const,
        messages: s.value.messages.map(m => ({ id: identity('message', m.id), role: m.role, text: legacyProse(m.text), createdAt: m.createdAt })),
        draft: legacyProse(s.value.draft),
      } }
    })
    if (!sessions.length && (history.chats.length || standalone?.kind === 'canvas')) sessions.push(archiveSession(identity, target, parent.createdAt))
    if (!sessions.length || sessions.length === 1000) throw unsupported()
    const sourceTasks = list('task')
    if (!standalone && (sourceTasks.length === 1000 || sourceTasks.filter(t => t.value.phase !== 'deleted').length !== counts.chats + counts.boards)) throw unsupported()
    const storyboards = new SqliteStoryboardPortable(db, () => { throw unsupported() }).capture({
      bookIds: inventory.books.map(b => b.book.bookId), includeHistory: true,
    })
    if (storyboards.contents.length || storyboards.books.some(b => b.snapshots.length)) throw unsupported()
    for (const book of storyboards.books) idMap[`book:${book.document.book.bookId}`] = book.document.book.bookId
    const boards: ProjectCapture['boards'] = new Map()
    const migrated = inventory.boards.map(({ workflow }) => migrateLegacyWorkflow(workflow, source, frozen, history, identity, idMap))
    const tasks = inventory.boards.map(({ workflow, title, workspaceItemId: original, bookIds }, index) => {
      const task = standalone?.kind === 'canvas' && standalone.id === original
        ? { id: standalone.id, value: { taskKind: 'canvas', sortOrder: 0, sessionId: undefined } }
        : sourceTasks.find(t => t.value.workspaceItemId === original)
      if (!task || task.value.taskKind !== 'canvas') throw unsupported()
      const workspaceItemId = identity('board', original)
      const sourceWorkflowId = createPrimaryWorkflow(workspaceItemId).id
      idMap[`workflow:${workflow.id}`] = sourceWorkflowId
      const nested = bookIds.length ? { ...storyboards, books: storyboards.books.filter(b => bookIds.includes(b.document.book.bookId)) } : undefined
      const schema = nested ? PORTABLE_STORYBOARD_CANVAS_SCHEMA : PORTABLE_CANVAS_SCHEMA
      const { nodes, edges, hints, results, materials, originals } = migrated[index]!
      const board = assemblePortableProject({
        manifest: {
          format: PORTABLE_PROJECT_FORMAT, formatVersion: nested ? PORTABLE_STORYBOARD_PROJECT_VERSION : PORTABLE_PROJECT_VERSION,
          packageId: identity('package', original), title, createdAt: workflow.createdAt, producerVersion: 'hoodmagic-desktop/1',
          canvasSchema: schema, files: [], externalDependencies: [],
          documents: nested ? { ...PORTABLE_PROJECT_DOCUMENTS, storyboards: PORTABLE_STORYBOARD_DOCUMENT } : PORTABLE_PROJECT_DOCUMENTS,
          runtimeBindingHints: hints,
        },
        canvas: { schema, name: workflow.name, viewport: workflow.viewport, nodes, edges, groups: workflow.groups ?? [] },
        ...(nested ? { storyboards: nested } : {}), inputs: [], results, materials,
      }, originals)
      if (creativeFingerprint(nodes) !== creativeFingerprint(board.bundle.canvas.nodes) ||
          creativeFingerprint(edges) !== creativeFingerprint(board.bundle.canvas.edges)) throw unsupported()
      boards.set(workspaceItemId, board)
      return { id: identity('task', task.id), workspaceItemId, sourceWorkflowId, sessionId: task.value.sessionId ? identity('session', String(task.value.sessionId)) : sessions[0]!.id,
        kind: 'canvas' as const, title, sortOrder: Number(task.value.sortOrder), canvasPath: `canvases/canvas-${index}` }
    })
    if (!tasks.length && history.chats.length) tasks.push(archiveBoard(identity, sessions[0]!.id, boards, parent.createdAt))
    const entries: ProjectWriteEntry[] = [], originals: CreativeArchivePayload['originals'][number][] = []
    const media: CreativeArchiveLibrary['entries'][number][] = []
    const documents: CreativeRecord[] = []
    const addHistory = (key: string, title: string, text: string) => {
      // The native document limit is UTF-16 based. Split long drafts and text
      // candidates without truncation or separating a surrogate pair.
      let start = 0, page = 0
      do {
        let end = Math.min(start + 200_000, text.length)
        if (end < text.length && /[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end--
        documents.push({ kind: 'document', id: identity('history', page ? `part:${page}:${key}` : key), projectId: target, revision: 1,
          createdAt: parent.createdAt, updatedAt: parent.updatedAt, value: { documentKind: 'legacy_project_history',
            title: page ? title.slice(0,180) + ' · ' + (page + 1) : title, text: text.slice(start, end) } })
        page++
        start = end
      } while (start < text.length)
    }
    for (const d of sourceDocuments) if (readable.has(String(d.value.documentKind))) {
      addHistory('document:' + d.id, legacyProse(String(d.value.title || '历史正文')).slice(0,200), legacyProse(d.value.text))
    }
    addWorkflowHistory(migrated, entries, originals, media, identity, addHistory)
    for (const note of frozen.details.notes) addHistory('detail:' + note.id, note.title, note.text)
    const links = frozen.details.links.map(link => {
      const workflow = (id: string) => {
        const mapped = idMap['workflow:' + id]
        if (!mapped) throw unsupported()
        return mapped
      }
      return { kind: 'link' as const, id: identity('link', link.id), projectId: target, revision: 1,
        createdAt: link.createdAt, updatedAt: link.updatedAt, value: { objectKind: link.objectKind, relation: link.relation, access: link.access,
          objectId: link.objectKind === 'workflow' ? workflow(link.objectId) : link.objectId,
          ...(link.parentId ? { parentId: workflow(link.parentId) } : {}) } }
    })
    for (const [index, chat] of history.chats.entries()) {
      const lines = chat.messages.flatMap(m => [m.role + ': ' + m.text,
        ...(m.versions ?? []).map(v => '历史版本 ' + v.revision + '：' + v.text)])
      for (const note of chat.audio ?? []) {
        lines.push(['音频草稿：' + note.mode, note.prompt, note.lyrics, note.instruction].filter(Boolean).join('\n'))
      }
      if (chat.draft) lines.push(`草稿：${chat.draft}`)
      const item = source.data.workspaceItems.find(row => row.id === chat.id)
      if (item?.kind !== 'chat') throw unsupported()
      lines.unshift(legacyProse(item.title))
      const draft = item.videoDraft
      if (draft) {
        lines.push(['视频草稿', draft.videoGenerationMode, draft.resolution, draft.ratio, draft.duration + ' s', draft.seed].filter(Boolean).join(' · '))
        if (draft.composer) {
          lines.push('视频提示词：' + legacyProse(draft.composer.videoPrompt), '图片提示词：' + legacyProse(draft.composer.imagePrompt))
          for (const ref of draft.composer.videoReferences) lines.push('视频引用 · ' + legacyProse(ref.role) + ' · ' + legacyProse(ref.assetId))
          for (const ref of draft.composer.image.references) lines.push('图片引用 · ' + legacyProse(ref.name))
        }
      }
      for (const note of frozen.chatOutputs.notes.filter(n => n.chatId === chat.id)) lines.push(note.text)
      for (const file of frozen.chatOutputs.originals.filter(o => o.chatId === chat.id)) {
        const { sha256, sizeBytes, mimeType, filePath, createdAt, extension, kind } = file
        const contentId = sha256 + '.' + extension, path = 'blobs/' + contentId
        const name = (file.role === 'reference' ? '历史参考' : file.role === 'companion' ? '关联视频' : kind === 'audio' ? '历史音频' : kind === 'image' ? '历史图片' : '历史视频') + ' · ' + sha256.slice(0,12) + '.' + extension
        lines.push([file.runId, file.id, file.selected ? '已选' : '', name].filter(Boolean).join(' · '))
        idMap['chat-original:' + file.id] = contentId
        if (originals.some(o => o.contentId === contentId)) continue
        originals.push({ contentId, path, name, sha256, sizeBytes, mimeType })
        entries.push({ path, sha256, sizeBytes, source: { kind: 'file', filePath } })
        media.push({ id: identity('chat-entry', contentId), title: name, contentKind: kind, revision: 1, createdAt,
          source: { kind: 'managed_file', fileId: contentId }, contentId, categories: [] })
      }
      for (const record of frozen.videoRecords.filter(v => v.chatId === chat.id)) {
        const task = source.data.tasks.find(t => t.id === record.id)
        if (!task) throw unsupported()
        lines.push([record.id, record.status, task.mode ?? task.request?.mode, legacyProse(task.prompt ?? task.request?.prompt ?? '')].join(' · '))
      }
      for (const image of history.images.filter(item => item.chatId === chat.id)) {
        const task = source.data.imageTasks.find(t => t.id === image.id)!
        lines.push('图片：' + image.prompt, image.id + ' · ' + task.status)
        for (const candidate of image.candidates) {
          const original = source.data.imageArtifacts.find(a => a.id === candidate.id && a.taskId === image.id)
          if (!original || original.contentHash !== candidate.sha256 || original.sizeBytes !== candidate.sizeBytes) throw unsupported()
          const extension = original.mimeType === 'image/jpeg' ? 'jpg' : original.mimeType === 'image/webp' ? 'webp' : 'png'
          const contentId = candidate.sha256 + '.' + extension, path = 'blobs/' + contentId
          const name = '历史图片 ' + (index + 1) + '-' + (candidate.outputIndex + 1) + ' · ' + candidate.sha256.slice(0, 10) + '.' + extension
          lines.push(name + ' · ' + candidate.id + ' · ' + candidate.outputId)
          idMap[`candidate:${candidate.id}`] = contentId
          if (originals.some(o => o.contentId === contentId)) continue
          originals.push({ contentId, path, mimeType: original.mimeType, name, sha256: candidate.sha256, sizeBytes: candidate.sizeBytes })
          entries.push({ path, sha256: candidate.sha256, sizeBytes: candidate.sizeBytes, source: { kind: 'file', filePath: original.filePath } })
          media.push({ id: identity('entry', candidate.id), title: name, contentKind: 'image', revision: 1, createdAt: original.createdAt,
            source: { kind: 'managed_file', fileId: contentId }, contentId, categories: [] })
        }
      }
      for (const video of frozen.videos.filter(v => v.chatId === chat.id)) {
        const task = source.data.tasks.find(t => t.id === video.id)
        if (!task?.localFilePath || (task.mode && task.request?.mode && task.mode !== task.request.mode)) throw unsupported()
        const { sha256, sizeBytes } = video
        const contentId = sha256 + '.mp4', path = 'blobs/' + contentId
        const name = '历史视频 · ' + sha256.slice(0, 12) + '.mp4'
        const mode = legacyProse(task.mode ?? task.request?.mode ?? 'unknown')
        lines.push('视频：' + mode + ' · ' + legacyProse(task.prompt ?? task.request?.prompt ?? ''), name)
        idMap['video:' + video.id] = contentId
        if (originals.some(o => o.contentId === contentId)) continue
        originals.push({ contentId, path, mimeType: 'video/mp4', name, sha256, sizeBytes })
        entries.push({ path, sha256, sizeBytes, source: { kind: 'file', filePath: task.localFilePath } })
        media.push({ id: identity('video-entry', video.id), title: name, contentKind: 'video', revision: 1,
          createdAt: task.createdAt, source: { kind: 'managed_file', fileId: contentId }, contentId, categories: [] })
      }
      addHistory(`chat:${chat.id}`, `历史对话 ${index + 1}`, lines.join('\n\n'))
    }
    if (history.images.some(i => i.chatId && !history.chats.some(c => c.id === i.chatId))) throw unsupported()
    if (pending.length) addHistory('pending', '旧任务核对记录', ['仅供离线核对，不会重新提交。',
      ...pending.map(r => [r.kind, r.id, r.status, r.action].join(' · '))].join('\n'))
    const payload = parseCreativePayload({ version: 1, project: { sourceId: target, title: legacyProse(parent.value.title), brief: legacyProse(parent.value.brief), creationMode: 'canvas' },
      sessions, tasks, documents, storyboards, originals, library: { folders: [], entries: media, placements: media.map(e => ({
        id: identity('placement', e.id), entryId: e.id, folderId: null, revision: 1, origin: 'local',
      })) }, links, workHistory: [], directors: [], animations: [] })
    return { ...await assembleCheckpoint({ boards, payload, entries }, false, async () => { throw unsupported() }), idMap }
  } finally { db.close() }
}
