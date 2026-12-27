import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parseChatAudioDraft } from '../../../shared/workbench/chatAudioValidation'
import { inspectMp4Video } from '../../assets/VideoInputMediaFacts'
import { AudioBinaryValidator } from '../../features/generation/audio/AudioBinaryValidator'
import { validateImageBinary } from '../../images/validateImageBinary'
import type { ImportedChatHistoryEntry } from '../../../shared/creative/archive'
import type { WorkbenchRow } from '../../workbench/SqliteWorkbenchRecords'
import { legacyProse } from './LegacyHistory'
import { collectLegacyChatReferences } from './LegacyHistoryReferences'
import type { LegacySource } from './legacyProjectPreflight'

type Read = (filePath: string, maximum: number) => Promise<{ bytes: Buffer; sha256: string }>
export type LegacyChatOriginal = Readonly<{
  chatId: string; runId: string; id: string; kind: 'audio' | 'video' | 'image'; role: 'output' | 'reference' | 'companion'
  filePath: string; sha256: string; sizeBytes: number; createdAt: string; extension: string; mimeType: string; selected: boolean
}>
type Original = LegacyChatOriginal
type Issue = { id: string; reason: string }
const invalid = () => new Error('Invalid legacy chat artifact or owner.')
const audioLimit = 128 * 1024 ** 2
const validHash = (s: string) => /^[a-f0-9]{64}$/u.test(s)
const validId = (s: string) => /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,255}$/u.test(s)

function audioFacts(bytes: Buffer, format: string, mimeType: string) {
  if (format !== 'mp3' && format !== 'wav' && format !== 'flac' && format !== 'opus' && format !== 'aac') throw invalid()
  const check = new AudioBinaryValidator({ format, contentType: mimeType, correlationId: 'legacy-audio' })
  check.update(bytes)
  if (check.finish().mimeType !== mimeType) throw invalid()
  return format === 'opus' ? 'ogg' : format
}

async function managedReference(db: DatabaseSync, profile: string, chatId: string, runId: string, id: string, contentId: string, read: Read): Promise<Original> {
  const row = db.prepare('SELECT * FROM workbench_managed_content WHERE id=?').get(contentId)
  if (!row || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(contentId) || row.content_hash !== contentId.slice(0, 64) || row.relative_path !== 'blobs/' + contentId) throw invalid()
  const filePath = join(profile, 'workbench', 'blobs', contentId), kind = row.content_kind, extension = contentId.slice(65), mimeType = String(row.mime_type)
  const { bytes, sha256 } = await read(filePath, 200 * 1024 ** 2)
  if (sha256 !== row.content_hash || row.size_bytes !== bytes.length) throw invalid()
  if (kind === 'audio') audioFacts(bytes, extension === 'ogg' ? 'opus' : extension, mimeType)
  else if (kind === 'video' && mimeType === 'video/mp4' && extension === 'mp4') inspectMp4Video(bytes)
  else if (kind === 'image' && (mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp')) await validateImageBinary(bytes, { expectedMimeType: mimeType })
  else throw invalid()
  return { id, chatId, runId, kind, filePath, role: 'reference', sha256, sizeBytes: bytes.length, createdAt: String(row.created_at), extension, mimeType, selected: false }
}

async function audioOriginals(profile: string, chatId: string, row: WorkbenchRow, read: Read): Promise<Original[]> {
  const id = String(row.id), runId = String(row.run_id), root = join(profile, 'generated-results', 'audio')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(id) || row.locator_kind !== 'controlled_local' || row.locator_value !== 'hoodmagic-media://artifact/' + id) throw invalid()
  const stored = JSON.parse((await read(join(root, 'manifests', id + '.json'), 256 * 1024)).bytes.toString('utf8'))
  const metadata = JSON.parse(String(row.metadata_json)), format = stored.metadata?.format
  if (stored.schemaVersion !== 1 || stored.id !== id || stored.runId !== runId || !validHash(stored.contentHash) ||
      !['mp3','opus','wav','flac','aac'].includes(format) || stored.fileName !== stored.contentHash + '.' + format ||
      row.content_identity !== 'sha256:' + stored.contentHash || metadata.sha256 !== stored.contentHash ||
      metadata.sizeBytes !== stored.sizeBytes || metadata.mimeType !== stored.mimeType || metadata.format !== format) throw invalid()
  const filePath = join(root, 'content', stored.fileName), { bytes, sha256 } = await read(filePath, audioLimit)
  if (bytes.length !== stored.sizeBytes || sha256 !== stored.contentHash) throw invalid()
  const extension = audioFacts(bytes, format, stored.mimeType)
  const originals: Original[] = [{ id, chatId, runId, kind: 'audio', role: 'output', filePath, sha256, sizeBytes: bytes.length,
    createdAt: String(row.created_at), extension, mimeType: stored.mimeType, selected: !!row.selected }]
  for (const child of JSON.parse(String(row.associated_artifacts_json ?? '[]'))) {
    if (!/^audio-video-[a-f0-9]{48}$/u.test(child.id) || child.parentArtifactId !== id || child.runId !== runId ||
        child.workflowId !== row.workflow_id || child.nodeId !== row.node_id || child.mediaKind !== 'video' || child.availability !== 'available' ||
        child.locator?.kind !== 'controlled_local' || child.locator.url !== 'hoodmagic-media://artifact/' + child.id) throw invalid()
    const path = join(root, 'associated-videos', child.id + '.mp4'), copy = await read(path, 200 * 1024 ** 2)
    if (child.contentIdentity !== 'sha256:' + copy.sha256 || child.metadata?.sha256 !== copy.sha256 ||
        child.metadata.sizeBytes !== copy.bytes.length || !inspectMp4Video(copy.bytes).durationSeconds) throw invalid()
    originals.push({ id: child.id, chatId, runId, kind: 'video', role: 'companion', filePath: path, sha256: copy.sha256, sizeBytes: copy.bytes.length,
      createdAt: child.createdAt, extension: 'mp4', mimeType: 'video/mp4', selected: false })
  }
  return originals
}

async function textOutput(profile: string, row: WorkbenchRow, read: Read) {
  const hash = String(row.content_identity).slice(7)
  if (row.content_identity !== 'sha256:' + hash || !validHash(hash)) throw invalid()
  const value = row.locator_kind === 'inline_text' ? String(row.locator_value)
    : row.locator_kind === 'controlled_local' && row.locator_value === 'hoodmagic-text://content/' + hash
      ? (await read(join(profile, 'generation-v2', 'text-content', hash + '.txt'), 10 * 1024 ** 2)).bytes.toString('utf8') : undefined
  if (!value || createHash('sha256').update(value).digest('hex') !== hash || (row.adopted != null && row.adopted !== value)) throw invalid()
  return legacyProse(value)
}

/** Resolve only selected native Chat roots. Do not start repositories, invoke
 * providers, follow imported locators, or install a live execution partition. */
export async function collectLegacyChatOutputs(db: DatabaseSync, profile: string, roots: Map<string, string>, read: Read, issues: Issue[], owner: { projectId: string; standalone: boolean }, data: LegacySource['data']) {
  const { projectId, standalone } = owner
  const originals: Original[] = [], notes: { chatId: string; text: string }[] = []
  let terminal = 0
  for (const [chatId, kind] of roots) {
    if (kind !== 'chat') continue
    const archives = db.prepare("SELECT id,project_id,value_json FROM creative_document WHERE value_json->>'workspaceItemId'=? AND value_json->>'documentKind' IN ('imported_chat_history','chat_media_history') ORDER BY id").all(chatId)
    for (const archive of archives) {
      try {
        const value = JSON.parse(String(archive.value_json))
        if (archive.project_id !== (standalone ? null : projectId) || (standalone && value.documentKind === 'imported_chat_history')) {
          issues.push({ id: chatId, reason: 'conflicting-chat-owner' })
          continue
        }
        if (value.workspaceItemId !== chatId || !Array.isArray(value.entries) || !value.entries.length) throw invalid()
        for (const entry of value.entries as ImportedChatHistoryEntry[]) {
          if (entry.workspaceItemId !== chatId || !validId(entry.id) || !Array.isArray(entry.outputs) || !entry.outputs.length) throw invalid()
          const text = [entry.id, legacyProse(entry.state), legacyProse(entry.prompt)]
          if (entry.source?.kind === 'animation') text.push(['动画', legacyProse(entry.source.animationId),
            legacyProse(entry.source.renderId), 'r' + entry.source.sourceRevision].join(' · '))
          notes.push({ chatId, text: text.join('\n') })
          for (const output of entry.outputs) {
            if (!validId(output.id) || !output.contentId || output.availability !== 'available') throw invalid()
            const root = db.prepare("SELECT content_id FROM workbench_content_roots WHERE owner_kind='project' AND owner_id=? AND reference_id=?").get(projectId, output.id)
            if (value.documentKind === 'imported_chat_history' && root?.content_id !== output.contentId) throw invalid()
            if (value.documentKind === 'chat_media_history') {
              if (value.entries.length !== 1 || value.sourceKind !== 'animation' || entry.outputs.length !== 1 || output.id !== entry.id + '-original' ||
                  entry.state !== 'succeeded' || entry.kind !== output.mediaKind || !validHash(output.sha256 ?? '') ||
                  entry.source?.kind !== 'animation' || !Number.isSafeInteger(entry.source.sourceRevision) || !/^animation-history-[a-f0-9]{40}$/u.test(entry.id) || entry.id !== archive.id) throw invalid()
              const adoption = db.prepare("SELECT content_id FROM workbench_content_roots WHERE owner_kind='project' AND owner_id=? AND reference_id='original'")
                .get('animation-adoption:' + entry.id.slice('animation-history-'.length))
              if (adoption?.content_id !== output.contentId) throw invalid()
            }
            const file = await managedReference(db, profile, chatId, entry.id, output.id, output.contentId, read)
            if (file.kind !== output.mediaKind || (output.sha256 && file.sha256 !== output.sha256) ||
              (output.sizeBytes !== undefined && file.sizeBytes !== output.sizeBytes) || (output.mimeType && output.mimeType !== file.mimeType)) throw invalid()
            originals.push({ ...file, role: 'output' })
          }
        }
      } catch { issues.push({id: String(archive.id), reason:'unresolved-archived-media'}) }
    }
    const runs = db.prepare(`SELECT r.id,r.node_id,r.media_kind,r.status,r.workflow_id,r.input_snapshot_json,
      m.mode,m.prompt,m.lyrics,m.deleted_at AS audio_deleted,t.id AS text_id,t.deleted_at AS text_deleted
      FROM generation_runs r JOIN generation_execution_scopes s ON s.id=r.workflow_id
      LEFT JOIN chat_audio_messages m ON m.id=r.node_id AND m.execution_scope_id=r.workflow_id AND m.workspace_item_id=s.workspace_item_id
      LEFT JOIN chat_text_messages t ON t.id=r.node_id AND t.workspace_item_id=s.workspace_item_id
      WHERE s.kind='chat' AND s.workspace_item_id=? ORDER BY r.accepted_at,r.submission_sequence,r.id`).all(chatId)
    const messages = db.prepare('SELECT id,first_run_id FROM chat_audio_messages WHERE workspace_item_id=? AND deleted_at IS NULL').all(chatId)
    const outputs = db.prepare(`SELECT o.* FROM chat_text_generation_outputs o JOIN chat_text_messages m ON m.id=o.message_id
      WHERE m.workspace_item_id=? AND m.deleted_at IS NULL`).all(chatId)
    for (const row of messages) if (!runs.some(r => r.media_kind === 'audio' && r.node_id === row.id && r.id === row.first_run_id))
      issues.push({ id: String(row.id), reason: 'unresolved-audio-message' })
    const draft = db.prepare('SELECT draft_json FROM chat_audio_drafts WHERE workspace_item_id=?').get(chatId)
    if (draft) {
      const parsed = parseChatAudioDraft(JSON.parse(String(draft.draft_json)))
      for (const mode of ['speech','music','video_to_sound','text_to_sound'] as const) for (const ref of parsed[mode].references) {
        const source = db.prepare(`SELECT e.source_json->>'fileId' AS file FROM workbench_library_entries e
          JOIN workbench_library_placements p ON p.entry_id=e.id WHERE e.id=? AND e.revision=? AND p.id=? AND p.deleted_at IS NULL
          AND e.source_json->>'kind'='managed_file'`).get(ref.entryId, ref.expectedRevision, ref.placementId)
        try { originals.push(await managedReference(db, profile, chatId, mode, ref.entryId, String(source?.file), read)) }
        catch { issues.push({ id: ref.entryId, reason: 'unresolved-audio-reference' }) }
      }
    }
    for (const run of runs) {
      const id = String(run.id), audio = run.media_kind === 'audio'
      if (['succeeded','cancelled','failed','expired'].includes(String(run.status))) terminal++
      if (!validId(id) || (audio ? !run.mode : run.media_kind !== 'text' || !run.text_id)) {
        issues.push({ id, reason: 'unresolved-chat-message' }); continue
      }
      if (audio ? run.audio_deleted : run.text_deleted) {
        issues.push({ id, reason: 'deleted-chat-message' }); continue
      }
      const input = JSON.parse(String(run.input_snapshot_json))
      const parts = [audio ? '音频 · ' + legacyProse(run.mode) : '生成文本', id, String(run.status)]
      if (audio) {
        for (const value of [run.prompt, run.lyrics, input.creation?.speechInstruction, input.creation?.bgmPrompt]) if (value) parts.push(legacyProse(value))
        for (const [i, ref] of (input.references ?? []).entries()) {
          const root = db.prepare("SELECT content_id FROM workbench_content_roots WHERE owner_kind='operation' AND owner_id=? AND reference_id=?")
            .get('chat-audio-run:' + id, 'reference:' + i)
          try {
            if (!root || ref.source?.kind !== 'workbench_content' || ref.source.contentId !== root.content_id) throw invalid()
            const file = await managedReference(db, profile, chatId, id, id + '-' + i, ref.source.contentId, read)
            if (ref.contentIdentity !== 'sha256:' + file.sha256 || ref.mediaKind !== file.kind || ref.contentHash !== file.sha256) throw invalid()
            originals.push(file)
          } catch { issues.push({ id, reason: 'unresolved-audio-reference' }) }
        }
      }
      const candidates = db.prepare(`SELECT a.*,x.ordinal,sel.artifact_id IS NOT NULL AS selected,o.text AS adopted,o.outcome
        FROM artifacts a LEFT JOIN run_artifact_refs x ON x.run_id=a.run_id AND x.artifact_id=a.id AND x.workflow_id=a.workflow_id AND x.node_id=a.node_id
        LEFT JOIN selections sel ON sel.workflow_id=a.workflow_id AND sel.node_id=a.node_id AND sel.run_id=a.run_id AND sel.artifact_id=a.id
        LEFT JOIN chat_text_generation_outputs o ON o.run_id=a.run_id AND o.artifact_id=a.id AND o.message_id=a.node_id
        WHERE a.run_id=? ORDER BY x.ordinal,a.id`).all(id)
      if ((!candidates.length && run.status === 'succeeded') || candidates.length !== db.prepare('SELECT COUNT(*) AS n FROM run_artifact_refs WHERE run_id=?').get(id)?.n)
        issues.push({ id, reason: 'missing-chat-candidate' })
      for (const [index,candidate] of candidates.entries()) {
        try {
          if (candidate.node_id !== run.node_id || candidate.workflow_id !== run.workflow_id || candidate.media_kind !== run.media_kind ||
              candidate.ordinal !== index || candidate.availability !== 'available' || !validId(String(candidate.id))) throw invalid()
          if (audio) originals.push(...await audioOriginals(profile, chatId, candidate, read))
          else {
            parts.push([String(candidate.id), candidate.outcome ?? '历史候选', candidate.selected ? '已选' : '', await textOutput(profile, candidate, read)].filter(Boolean).join('\n'))
            const index = outputs.findIndex(o => o.run_id === id && o.message_id === run.node_id && o.artifact_id === candidate.id)
            if (index !== -1) outputs.splice(index, 1)
          }
        } catch { issues.push({ id: String(candidate.id), reason: audio ? 'unresolved-audio-result' : 'unresolved-text-result' }) }
      }
      notes.push({ chatId, text: parts.join('\n') })
    }
    const references = await collectLegacyChatReferences(profile, data, chatId, read, issues)
    for (const file of references.originals) originals.push(file)
    for (const text of references.notes) notes.push({ chatId, text })
    for (const output of outputs) issues.push({ id: String(output.message_id), reason: 'unresolved-text-result' })
  }
  return Object.freeze({ terminal, originals: Object.freeze(originals.map(f => Object.freeze(f))), notes: Object.freeze(notes.map(n => Object.freeze(n))) })
}
