import type { EditSequenceClipPatch } from '@hoodmagic/video-core'
import type { CreativeObjectRef, CreativeToolScope } from '../../../shared/creative/tools'
import type { EditProject, EditProjectCommand } from '../../../shared/ipc/editProjects'
import type { EditAssembly } from '../../editProjects/EditAgentAssembly'
import { editDelivery, type EditDeliveryPorts } from '../../editProjects/EditAgentDelivery'
import type { EditProjectAssets } from '../../editProjects/EditProjectAssets'
import { creativeFingerprint } from '../CreativeStore'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import type { RuntimeToolDefinition } from '../runtime/contracts'
import { validateNativeDomainSchema, type NativeDomainJsonSchema as Schema } from './CreativeDomainToolContract'

const integer = (minimum: number, maximum: number): Schema => ({ type: 'integer', minimum, maximum })
const text = (maxLength: number, pattern?: string): Schema => ({ type: 'string', minLength: 1, maxLength, ...(pattern ? { pattern } : {}) })
const obj = (properties: Record<string, Schema>, required = Object.keys(properties)) => ({ type:'object', properties, required, additionalProperties: false })
const list = (items: Schema, maxItems: number): Schema => ({ type: 'array', items, minItems: 1, maxItems })
const ms = integer(0, 86_400_000)
const dim = { ...integer(2, 8192), multipleOf: 2 }
const id = { editProjectId: text(69, '^edit-[a-f0-9]{64}$') }
const guarded = { ...id, expectedRevision: integer(0, Number.MAX_SAFE_INTEGER) }
const previewId = text(64, '^[a-f0-9]{64}$')
const mix = { gain: { type: 'number', minimum: 0, maximum: 1 }, muted: { type: 'boolean' }, fadeInMs: ms, fadeOutMs: ms }
const times = { startMs: ms, inMs: ms, outMs: ms }
const clip = obj({ contentId: text(69, '^[a-f0-9]{64}[.](mp4|webm|png|jpg|webp|wav|mp3|m4a|ogg)$'), track: integer(0, 31),
  ...times, ...mix }, ['contentId','startMs'])
const def = (name: string, access: 'read' | 'write', description: string, parameters: Record<string, unknown>): RuntimeToolDefinition =>
  ({ name, access, description, parameters })
export const editingAgentDefinitions: readonly RuntimeToolDefinition[] = [
  def('editing_create','write','Create a standalone editable video project. No Canvas, generation or export. Use the returned editProjectId and revision.', obj({ name: text(180) })),
  def('editing_read','read','Read the current authoritative timeline, clip IDs, mix and subtitle cues. Always use this revision, not the Canvas snapshot.', obj(id)),
  def('editing_assemble','write','Atomically add local managed video, image, audio clips and optional subtitles. Use exact library contentId values. Track is zero based per media type. Times are absolute startMs on timeline and half-open inMs/outMs on source. Place into free ranges. Maximum 32 distinct sources. No Canvas needed.',
    obj({ ...guarded, clips: list(clip, 256), subtitles: list(obj({ text: text(1000), startMs: ms, endMs: ms }), 256), width: dim, height: dim, fps: integer(1,120) },
      ['editProjectId','expectedRevision','clips'])),
  def('editing_adjust','write','Adjust a saved clip. Choose one of timing trims/move, splitAtMs, or mute/gain/audio fades. Read the updated project before another edit.',
    obj({ ...guarded, clipId: text(256), ...times, ...mix, splitAtMs: ms }, ['editProjectId','expectedRevision','clipId'])),
  def('editing_preview','write','Render an internal preview at this revision, decode it, inspect technical warnings and hand its library entry to the user for review. This is not a final delivery.',
    obj(guarded)),
  def('editing_render','write','Request mandatory human review of the exact preview. Only after approval, render the same revision to a managed MP4. Changing any edit requires a fresh preview.',
    obj({ ...guarded, previewId })),
  def('editing_status','read','Inspect the original preview or delivery without starting a job. A retained result needs library publication only. Never resubmit unknown work.',
    obj({ ...id, previewId })),
]

function projectRef(project: EditProject): CreativeObjectRef {
  return { kind: 'edit_project', id: project.id, revision: project.revision }
}

const summary = (p: EditProject) => ({ editProjectId: p.id, revision: p.revision, name: p.name,
  linked: Boolean(p.canvas), settings: p.sequence.settings, canUndo: p.canUndo })

function adjust(input: Record<string, unknown>, operationId: string): EditProjectCommand {
  const { editProjectId, expectedRevision, clipId, splitAtMs, ...fields } = input as {
    editProjectId: string; expectedRevision: number; clipId: string; splitAtMs?: number
  } & Record<string, unknown>
  const keys = Object.keys(fields)
  const base = { editProjectId, expectedRevision, operationId }
  if (splitAtMs !== undefined && !keys.length) return { ...base, type:'patch', upgradeSequence:true,
    edits:[{ clipId, splitAtMs, newClipId:'clip-' + creativeFingerprint(base) }] }
  if (splitAtMs === undefined && keys.length) {
    if (keys.every(k => Object.hasOwn(times,k))) return { ...base, type:'patch', upgradeSequence:true,
      edits:[{ clipId, ...fields } as EditSequenceClipPatch] }
    if (keys.every(k => Object.hasOwn(mix,k))) return { ...base, type:'timeline', edit: { kind:'clip', clipId, ...fields } }
  }
  throw new KnownToolRejectionError('editing_invalid_adjustment','Choose one timing, split or audio adjustment.')
}

export function createEditingAgent(d: EditDeliveryPorts & { assets: EditProjectAssets }) {
  return {
    definitions: editingAgentDefinitions,
    async execute(tool: string, args: Record<string, unknown>, scope: CreativeToolScope, signal: AbortSignal,
      admission: { manualApproved: boolean } = { manualApproved: false }): Promise<{ result: unknown; artifacts: readonly CreativeObjectRef[] }> {
      signal.throwIfAborted()
      const definition = editingAgentDefinitions.find(t => t.name === tool)
      if (!definition || d.library.managed.dataDirectory !== d.directory || d.library.managed.store !== d.store)
        throw new KnownToolRejectionError('editing_unavailable','This editing operation is not available in this project.')
      const input = structuredClone(args)
      validateNativeDomainSchema(definition.parameters, input)
      const identity = creativeFingerprint([scope.projectId, scope.sessionId, scope.operationId])
      if (tool === 'editing_create') {
        const project = await d.projects.create({ name: String(input.name), operationId: 'creative-edit-' + identity })
        return { result: summary(project), artifacts: [projectRef(project)] }
      }
      const project = await d.projects.get(String(input.editProjectId))
      if (tool === 'editing_read') return { result: { ...summary(project), tracks: project.sequence.tracks }, artifacts: [] }
      if (tool === 'editing_assemble') {
        const plan = input as EditAssembly
        const ids = new Set(plan.clips.map(item => item.contentId))
        if (ids.size > 32) throw new KnownToolRejectionError('editing_precompose_required','Precompose the inputs before exceeding 32 unique originals.')
        const selected = []
        await d.library.initialize()
        for (const fileId of ids) {
          signal.throwIfAborted()
          const stored = await d.store.workbench({ type: 'findSource', input: { source: {kind:'managed_file',fileId} } })
          const placement = stored?.placements.find(p => !p.deletedAt && p.scope.kind === 'local')
          if (!stored || !placement || stored.entry.source.kind !== 'managed_file' || stored.entry.source.fileId !== fileId)
            throw new KnownToolRejectionError('editing_source_missing','Use a current managed original from this project library.')
          const asset = await d.assets.referenceLibrary({ selection: { entryId: stored.entry.id, placementId: placement.id,
            expectedEntryRevision: stored.entry.revision, expectedPlacementRevision: placement.revision } }, () => signal.throwIfAborted())
          if (asset.id !== fileId) throw new KnownToolRejectionError('editing_source_changed','The managed original changed.')
          selected.push(asset)
        }
        const result = await d.projects.assemble(plan, 'assembly-' + identity, selected, project.canvas, signal)
        return { result: { ...summary(result.project), receipt: result.receipt, duplicate: result.duplicate },
          artifacts: [{ ...projectRef(result.project), revision: result.receipt.resultingRevision }] }
      }
      if (tool === 'editing_adjust') {
        signal.throwIfAborted()
        const result = await d.projects.apply(adjust(input, 'edit-adjust-' + identity))
        return { result: { ...summary(result.project), receipt: result.receipt, duplicate: result.duplicate },
          artifacts: [{ ...projectRef(result.project), revision: result.receipt.resultingRevision }] }
      }
      if (tool !== 'editing_status' && project.revision !== input.expectedRevision)
        throw new KnownToolRejectionError('edit_project_revision_conflict','Refresh the changed timeline and review the current revision.')
      const action = tool === 'editing_preview' ? 'preview' : tool === 'editing_render' ? 'final' : 'status'
      const result = await editDelivery(d, project, scope, action, input.previewId as string | undefined, signal, admission.manualApproved === true)
      const artifacts: CreativeObjectRef[] = []
      if (action !== 'status' && 'entryId' in result) artifacts.push(projectRef(project), {
        kind: 'library_entry', id: result.entryId, revision: result.entryRevision, parentId: result.placementId,
      })
      return { result, artifacts }
    },
  }
}
